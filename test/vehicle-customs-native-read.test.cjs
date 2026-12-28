'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {createNativeAdapter}=require('../packages/rp/vehicles/native');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {raw}=require('./vehicle-customs-observed-fixture.cjs');
let createCustomsNativeReadProbe;
try{({createCustomsNativeReadProbe}=require('../packages/rp/vehicles/customs-native-read'));}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('customs-native-read'))throw e;}
function factory(config){assert.equal(typeof createCustomsNativeReadProbe,'function','missing private native indexed mod sampler');return createCustomsNativeReadProbe(config);}
async function fixture(t){
  const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
  await prepareOwnership(c);const store=new Store(c),a=await store.create('alice','native-a','Алиса','Зорина'),b=await store.create('bob','native-b','Борис','Денисов');
  const own=(await recordAcquisition(c,{owner:'alice',characterId:a.id,acquisitionKey:'native:a',model:'sultan'})).vehicle;
  const other=(await recordAcquisition(c,{owner:'bob',characterId:b.id,acquisitionKey:'native:b',model:'sultan'})).vehicle;
  const p={id:7,health:100,vehicle:null,dimension:0,position:{x:10,y:10,z:3},seat:0},people=new Map([[7,p]]),vehicles=new Map(),session={};
  const identity=Object.freeze({owner:'alice',characterId:a.id}),foreign=Object.freeze({owner:'bob',characterId:b.id});
  let selected=identity,now=100,modValue=0;const calls=[],queries=[];
  const mp={Vector3:class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:model=>model==='sultan'?123:0,
    players:{at:id=>people.get(id),exists:e=>people.get(e.id)===e,forEachInRange:()=>{}},
    vehicles:{at:id=>vehicles.get(id),exists:e=>vehicles.get(e.id)===e,forEachInRange:()=>{},new:(model,position,{dimension})=>{
      const entity={id:10,model,position,dimension,engine:false,velocity:{x:0,y:0,z:0},getOccupant:i=>i===0?p:null,
        getMod(slot){calls.push(slot);return modValue;},getOccupants:()=>[p],destroy(){throw Error('read must never remove vehicles');},setMod(){throw Error('read must never install mods');}};
      vehicles.set(entity.id,entity);return entity;}}};
  const bay={dimension:0,kiosk:{x:10,y:10,z:3},slot:{x:20,y:10,z:3},heading:90},adapter=createNativeAdapter(mp,{bay,resolvePlayer:()=>p});
  const lifecycle=createLifecycle(c,{...adapter,isCurrent:claim=>claim.session===session,isSelected:(_p,i)=>selected===i});
  assert.equal((await lifecycle.spawn({owner:'alice',characterId:a.id,id:own.id,session})).code,'spawned');
  const entity=vehicles.get(10);p.vehicle=entity;p.position={x:1,y:2,z:3};entity.position={...p.position};
  const catalog=raw();catalog.models[0].slots[0].nativeSlot=11;catalog.models[0].slots[0].options[0].nativeValue=-1;catalog.models[0].slots[0].options[1].nativeValue=0;catalog.models[0].slots[1].nativeSlot=18;const approved={version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']};
  const db={query:(...args)=>{queries.push(args[0]);return c.query(...args);}};
  const config={mp,garage:{observeDriver:actor=>lifecycle.observeDriver(actor,selected)},getIdentity:()=>selected,db,catalog,approved,nativeGetterAccepted:true,now:()=>now};
  return {c,db,p,entity,people,vehicles,mp,config,calls,queries,identity,foreign,own,other,selected:v=>selected=v,time:v=>now=v,value:v=>modValue=v};
}
test('closed probe requires accepted server getter and exact operator catalog; no toggles, quote, revision, or mutations',async t=>{
  const f=await fixture(t);assert.throws(()=>factory({...f.config,nativeGetterAccepted:false}),/accepted/);
  assert.throws(()=>factory({...f.config,approved:{...f.config.approved,digest:'wrong'}}),/accepted/);
  const probe=factory(f.config),result=await probe.read(f.p);
  assert.deepEqual(result,{code:'sampled',sample:{kind:'indexed-sample',model:'sultan',catalogVersion:f.config.catalog.version,catalogDigest:f.config.approved.digest,values:[{slot:'engine',nativeValue:0,option:'level1'}],unread:['turbo']}});
  assert.deepEqual(f.calls,[11,11]);assert.equal(f.queries.length,1);assert.match(f.queries[0],/^SELECT /);
  assert.deepEqual(Object.keys(probe).sort(),['invalidate','read']);assert.equal(result.sample.revision,undefined);assert.equal(result.sample.price,undefined);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_owned_vehicles')).rows[0].n,2);
  assert.equal((await f.c.query('SELECT version FROM regal_migrations WHERE version=102')).rows.length,0);
  assert.equal((await probe.read(f.p,'engine',11,0)).code,'invalid');assert.deepEqual(f.calls,[11,11]);
});
test('unknown indexed values are not mapped to stock, changing or malformed values fail closed',async t=>{
  const f=await fixture(t),probe=factory(f.config);f.value(123);
  assert.deepEqual((await probe.read(f.p)).sample.values,[{slot:'engine',nativeValue:123,option:null}]);
  for(const bad of [true,'-1',NaN,999999,-2,undefined]){f.value(bad);assert.equal((await probe.read(f.p)).code,'unavailable');}
  let n=0;f.entity.getMod=()=>++n===1?-1:0;assert.equal((await probe.read(f.p)).code,'unavailable');
  f.entity.getMod=()=>{throw Error('native unsupported');};assert.equal((await probe.read(f.p)).code,'unavailable');
  delete f.entity.getMod;assert.equal((await probe.read(f.p)).code,'unavailable');
});
test('requires same living native driver, actual owned garage generation, stationary same-world station and exact native model',async t=>{
  const f=await fixture(t),probe=factory(f.config);const cases=[
    [()=>f.p.health=0,()=>f.p.health=100], [()=>f.p.seat=1,()=>f.p.seat=0],
    [()=>f.people.set(7,{...f.p}),()=>f.people.set(7,f.p)], [()=>f.vehicles.set(10,{...f.entity}),()=>f.vehicles.set(10,f.entity)],
    [()=>f.p.vehicle=null,()=>f.p.vehicle=f.entity], [()=>f.entity.model=777,()=>f.entity.model=123],
    [()=>f.p.dimension=1,()=>f.p.dimension=0], [()=>f.entity.engine=true,()=>f.entity.engine=false],
    [()=>f.entity.velocity.x=0.1,()=>f.entity.velocity.x=0], [()=>{f.entity.position={x:99,y:2,z:3};f.p.position={...f.entity.position};},()=>{f.entity.position={x:1,y:2,z:3};f.p.position={...f.entity.position};}],
    [()=>f.selected(f.foreign),()=>f.selected(f.identity)]
  ];
  for(const [breakScope,restore] of cases){breakScope();assert.equal((await probe.read(f.p)).code,'denied');restore();}
  assert.deepEqual(f.calls,[]);assert.equal((await probe.read(f.p)).code,'sampled');
});
test('current DB ownership is mandatory even if garage registry still contains old owned generation',async t=>{
  const f=await fixture(t),probe=factory(f.config);
  await f.c.query('UPDATE regal_owned_vehicles SET character_id=$1 WHERE id=$2::bigint',[f.foreign.characterId,f.own.id]);
  assert.equal((await probe.read(f.p)).code,'denied');assert.deepEqual(f.calls,[]);
});
test('stale or invalidated DB wait and concurrent reads cannot leak a native sample',async t=>{
  const f=await fixture(t),probe=factory(f.config),query=f.db.query;
  for(const invalidate of [()=>probe.invalidate(f.p),()=>f.selected({...f.identity}),()=>f.time(8100),()=>f.vehicles.set(10,{...f.entity})]){
    let release;f.db.query=(...args)=>new Promise(resolve=>{release=()=>resolve(query(...args));});
    const pending=probe.read(f.p);assert.equal(typeof release,'function');assert.equal((await probe.read(f.p)).code,'busy');invalidate();release();
    assert.equal((await pending).code,'denied');f.db.query=query;f.selected(f.identity);f.time(100);f.vehicles.set(10,f.entity);
  }
  assert.deepEqual(f.calls,[]);assert.equal((await probe.read(f.p)).code,'sampled');
});
test('revokes evidence when native getter changes selected identity, entity, stopped state or explicit lifecycle lease',async t=>{
  const f=await fixture(t),probe=factory(f.config);for(const mutate of [()=>f.selected({...f.identity}),()=>f.vehicles.set(10,{...f.entity}),()=>f.entity.velocity.x=1,()=>probe.invalidate(f.p)]){
    f.entity.getMod=()=>{mutate();return 0;};assert.equal((await probe.read(f.p)).code,'denied');f.selected(f.identity);f.vehicles.set(10,f.entity);f.entity.velocity.x=0;
  }
});

test('structural catalog bounds are not native API acceptance: skip undocumented or toggle mod types even in an approved policy',async t=>{
  const f=await fixture(t),s=f.config.catalog.models[0].slots;
  const fixtureSlot=(key,nativeSlot)=>({key,category:'body',label:'Fixture '+key,nativeSlot,kind:'index',options:[{key:'part',label:'Fixture',nativeValue:0,price:null}]});
  s.push(fixtureSlot('unknown-wide',700),fixtureSlot('unknown-enum',47),fixtureSlot('normal-bumper',1));
  // Even a malformed type declaration in a separately approved policy cannot
  // make the probe call an undocumented server toggle operation.
  s[1].kind='index';s[1].options=[{key:'off',label:'Fixture',nativeValue:0,price:null}];
  f.config.approved.digest=customsDigest(f.config.catalog);
  const result=await factory(f.config).read(f.p);
  assert.equal(result.code,'sampled');assert.deepEqual(f.calls,[11,1,11,1]);
  assert.deepEqual(result.sample.unread,['turbo','unknown-wide','unknown-enum']);
  assert.deepEqual(result.sample.values.map(v=>v.slot),['engine','normal-bumper']);
  s.splice(0,s.length,fixtureSlot('unknown-wide',700));f.config.approved.digest=customsDigest(f.config.catalog);f.calls.length=0;
  assert.equal((await factory(f.config).read(f.p)).code,'unavailable');assert.deepEqual(f.calls,[]);
});
