'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');const {prepareContacts}=require('../packages/rp/phone/contacts');
const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');const {createPhoneLifecycle}=require('../packages/rp/phone/lifecycle');
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t,{ownership=true}={}){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await prepareContacts(c);if(ownership)await prepareOwnership(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  for(const [p,n] of [[a,1],[b,2],[alt,3]])await issueIdentity(c,{...p,phoneId:id(n)});
  const pa={identity:a,generation:{},allowed:true},pb={identity:b,generation:{},allowed:true};let now=100;
  const config={db:c,getSelectedIdentity:p=>p.identity,getPlayerGeneration:p=>p.generation,isPhoneAllowed:p=>p.allowed,hasPresented:()=>false,now:()=>now};
  const acquire=(p,k,model='blista')=>recordAcquisition(c,{...p,acquisitionKey:'fixture:'+k,model});
  return {c,a,b,alt,pa,pb,config,acquire,tick:ms=>now+=ms};
}
test('only actual personal ownership, no raw ID or invented state, exact row inspection',async t=>{
  const {a,b,alt,pa,pb,config,acquire}=await fixture(t);const mine=(await acquire(a,1,'sultan')).vehicle;
  await acquire(b,2,'futo');await acquire(alt,3,'blista');
  const l=createPhoneLifecycle(config),p=await l.open(pa),other=await l.open(pb);
  const page=await l.openGarage(pa,p.handle);assert.equal(page.code,'garage');assert.equal(page.vehicles.length,1);
  const row=page.vehicles[0];assert.deepEqual({...row,row:undefined},{row:undefined,model:'sultan',label:'Sultan',registryState:'unknown',routeEnabled:false,deliveryEnabled:false});
  assert.equal('id' in row,false);assert.equal('nextCursor' in page,false);
  assert.deepEqual(await l.inspectGarageRow(pa,page.garage,page.snapshot,mine.id),{code:'invalid'});
  assert.deepEqual(await l.inspectGarageRow(pb,page.garage,page.snapshot,row.row),{code:'denied'});
  assert.deepEqual(await l.inspectGarageRow(pa,page.garage,page.snapshot,{}),{code:'denied'});
  row.model='fake';const detail=await l.inspectGarageRow(pa,page.garage,page.snapshot,row.row);
  assert.deepEqual(detail,{code:'vehicle',vehicle:{model:'sultan',label:'Sultan',registryState:'unknown',routeEnabled:false,deliveryEnabled:false}});
  const otherPage=await l.openGarage(pb,other.handle);assert.deepEqual(otherPage.vehicles.map(r=>r.model),['futo']);
});
test('actual vehicle lifecycle registry projection only, never parked or routed claim',async t=>{
  const {c,a,pa,config,acquire,tick}=await fixture(t);const mine=(await acquire(a,1)).vehicle;
  const lifecycle=createLifecycle(c,{isCurrent:()=>true,spawn:async()=>({}),destroy:async()=>true});
  const l=createPhoneLifecycle({...config,readGarageRegistryState:lifecycle.stateForOwned});const p=await l.open(pa);
  let page=await l.openGarage(pa,p.handle);assert.equal(page.vehicles[0].registryState,'stored');
  await lifecycle.spawn({...a,id:mine.id,session:{}});tick(1000);
  page=await l.refreshGarage(pa,page.garage);assert.equal(page.vehicles[0].registryState,'active');
  const detail=await l.inspectGarageRow(pa,page.garage,page.snapshot,page.vehicles[0].row);
  assert.equal(detail.vehicle.registryState,'active');assert.equal(detail.vehicle.routeEnabled,false);assert.equal(detail.vehicle.deliveryEnabled,false);
  assert.equal('position' in detail.vehicle,false);
});
test('bounded keyset, actual empty versus unknown, exclusive mode and stale handles',async t=>{
  const {a,b,pa,pb,config,acquire,tick}=await fixture(t);for(let i=1;i<=26;i++)await acquire(a,i);
  const l=createPhoneLifecycle(config),p=await l.open(pa),other=await l.open(pb);
  const first=await l.openGarage(pa,p.handle);assert.equal(first.vehicles.length,25);assert.equal(first.hasMore,true);
  assert.deepEqual(await l.nextGaragePage(pa,first.garage,first.snapshot,'25'),{code:'invalid'});
  tick(1000);const second=await l.nextGaragePage(pa,first.garage,first.snapshot);assert.equal(second.vehicles.length,1);assert.equal(second.hasMore,false);
  assert.deepEqual(await l.inspectGarageRow(pa,first.garage,first.snapshot,first.vehicles[0].row),{code:'denied'});
  assert.deepEqual(await l.nextGaragePage(pa,second.garage,second.snapshot),{code:'end'});
  const empty=await l.openGarage(pb,other.handle);assert.equal(empty.code,'garage');assert.deepEqual(empty.vehicles,[]);
  const book=await l.openContacts(pa,p.handle);assert.equal(book.code,'book');
  assert.equal(l.leaveGarage(pa,second.garage),false);assert.deepEqual(await l.refreshGarage(pa,second.garage),{code:'denied'});
});
test('unprepared ownership is unknown, never empty or auto migration; stale read revoked',async t=>{
  const {c,pa,config}=await fixture(t,{ownership:false});const l=createPhoneLifecycle(config),p=await l.open(pa);
  assert.deepEqual(await l.openGarage(pa,p.handle),{code:'unknown'});
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=46')).rows.length,0);
  await prepareOwnership(c);let block=false;const wrapped={tx:c.tx,query:async(...a)=>{const out=await c.query(...a);if(block)pa.generation={};return out;}};
  const next=createPhoneLifecycle({...config,db:wrapped}),opened=await next.open(pa);block=true;
  assert.deepEqual(await next.openGarage(pa,opened.handle),{code:'denied'});
});

test('invalid registry state is unknown; expiry and post-read native scope loss fail closed',async t=>{
  const {c,a,pa,config,acquire,tick}=await fixture(t);await acquire(a,1);
  let phase=0;const state=()=>{if(phase===0)return 'parked';if(phase===1)throw Error('unavailable native registry');pa.generation={};return 'active';};
  const l=createPhoneLifecycle({...config,readGarageRegistryState:state});const p=await l.open(pa);
  const page=await l.openGarage(pa,p.handle);assert.equal(page.vehicles[0].registryState,'unknown');
  phase=1;const detail=await l.inspectGarageRow(pa,page.garage,page.snapshot,page.vehicles[0].row);assert.equal(detail.vehicle.registryState,'unknown');
  tick(30000);assert.deepEqual(await l.inspectGarageRow(pa,page.garage,page.snapshot,page.vehicles[0].row),{code:'denied'});
  phase=2;assert.deepEqual(await l.refreshGarage(pa,page.garage),{code:'denied'});
  assert.equal((await c.query('SELECT count(*)::int n FROM regal_owned_vehicles')).rows[0].n,1);
});
