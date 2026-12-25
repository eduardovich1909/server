'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition,prepareOwnership}=require('../packages/rp/vehicles/ownership');
const {applyCash,prepareCash,readCash}=require('../packages/rp/economy/cash');
const {createCustomsCatalog,customsDigest,createCustomsSession}=require('../packages/rp/vehicles/customs');
const raw=()=>({version:'fixture-v1',locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],models:[{model:'sultan',slots:[
  {key:'engine',category:'performance',label:'Двигатель',nativeSlot:700,kind:'index',options:[
    {key:'stock',label:'Сток',nativeValue:71,price:'0'},{key:'level1',label:'Уровень 1',nativeValue:72,price:'25'},{key:'level2',label:'Уровень 2',nativeValue:73,price:'75'}]},
  {key:'turbo',category:'performance',label:'Турбо',nativeSlot:701,kind:'toggle',options:[{key:'off',label:'Выкл.',nativeValue:false,price:null},{key:'on',label:'Вкл.',nativeValue:true,price:'101'}]},
  {key:'bumper',category:'body',label:'Бампер',nativeSlot:702,kind:'index',options:[{key:'fixture-part',label:'Пример детали',nativeValue:81,price:'16'}]}
]}]});
function approval(r){return {version:r.version,digest:customsDigest(r),registeredModels:['sultan']};}
test('exact independent digest, explicit compatible native options, canonical whole-dollar prices, immutable profile',()=>{
  const r=raw(),a=approval(r),policy=createCustomsCatalog(r,a);assert.ok(policy);assert.equal(policy.version,'fixture-v1');
  assert.equal(policy.read('sultan').slots[0].options[1].price,'25');assert.equal(policy.read('unknown'),null);
  r.models[0].slots[0].options[1].price='99';assert.equal(policy.read('sultan').slots[0].options[1].price,'25');assert.equal(createCustomsCatalog(r,a),null);
  for(const change of [
    r=>r.models[0].slots[0].options[1].price='025',
    r=>r.models[0].slots[0].options[1].price='25.5',
    r=>r.models[0].slots[0].options[1].nativeValue=71,
    r=>r.models[0].slots[1].nativeSlot=700,
    r=>r.models[0].slots[0].options[0].key='level4',
    r=>r.models[0].slots[1].kind='index',
    r=>r.models[0].slots[2].category='performance',
    r=>r.models[0].slots[0].options[1].nativeValue=null,
    r=>r.locations[0].point.x=Infinity
  ]){const x=raw();change(x);assert.equal(customsDigest(x),null);assert.equal(createCustomsCatalog(x,approval(x)),null);}
  assert.equal(createCustomsCatalog(raw(),{...approval(raw()),registeredModels:['blista']}),null);
});
async function fixture(t){
  const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};await migrate(c);await prepareOwnership(c);await prepareCash(c);
  const store=new Store(c),a=await store.create('alice','fixture-a','Анна','Зорина'),b=await store.create('bob','fixture-b','Борис','Денисов');
  const {vehicle}=await recordAcquisition(c,{owner:'alice',characterId:a.id,acquisitionKey:'fixture:a',model:'sultan'});
  const other=(await recordAcquisition(c,{owner:'bob',characterId:b.id,acquisitionKey:'fixture:b',model:'sultan'})).vehicle;
  await applyCash(c,{owner:'alice',characterId:a.id,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  const p={},identity=Object.freeze({owner:'alice',characterId:a.id}),generation={};
  const original={identity,generation,vehicleId:vehicle.id,position:{x:1,y:2,z:3},dimension:0};
  let selected=identity,d=original,allowed=true,time=100,installed={revision:'r1',values:[{slot:'engine',nativeValue:71},{slot:'turbo',nativeValue:false}]};
  const db={...c},r=raw(),config={catalog:r,approved:approval(r),nativeReadAccepted:true,garage:{observeDriver:()=>d},getIdentity:()=>selected,canTune:()=>allowed,readInstalled:()=>installed,db,now:()=>time};
  const session=createCustomsSession(config);
  return {c,db,p,session,config,identity,original,other,driver:v=>d=v,selected:v=>selected=v,allowed:v=>allowed=v,time:v=>time=v,installed:v=>installed=v};
}
test('actual garage ownership/cash snapshot and exact nonredeemable quote; no defaults or mutation',async t=>{
  const f=await fixture(t);const s=await f.session.open(f.p);assert.equal(s.code,'opened');assert.equal(s.snapshot.vehicle.model,'sultan');assert.equal(s.snapshot.balance,'100');
  assert.deepEqual(s.snapshot.categories.map(c=>c.key),['performance','body','appearance','lightsSound']);
  const engine=s.snapshot.categories[0].slots[0];assert.equal(engine.installed,'stock');assert.deepEqual(engine.options.map(o=>o.key),['stock','level1','level2','level3']);assert.equal(engine.options[3].available,false);
  assert.equal(engine.options[1].price,'25');assert.equal(engine.options[1].nativeValue,undefined);assert.equal(engine.nativeSlot,undefined);assert.equal(s.snapshot.installEnabled,false);
  const id=s.sessionId;
  assert.equal((await f.session.quote(f.p,id,'engine','level3')).code,'ineligible');
  assert.equal((await f.session.quote(f.p,id,'engine','stock')).code,'alreadyInstalled');
  assert.equal((await f.session.quote(f.p,id,'turbo','on')).code,'insufficient');
  assert.equal((await f.session.quote(f.p,id,'bumper','fixture-part')).code,'unknownInstalled');
  assert.equal((await f.session.quote(f.p,id,'engine','level1','1')).code,'invalid');
  const q=await f.session.quote(f.p,id,'engine','level1');assert.equal(q.code,'quoted');assert.equal(q.price,'25');assert.equal(q.catalogVersion,'fixture-v1');assert.equal(q.installEnabled,false);assert.equal(q.previewEnabled,false);
  assert.equal((await f.session.validate(f.p,id,q.quoteId)).code,'quoted');assert.equal(f.session.pay,undefined);assert.equal(f.session.install,undefined);
  assert.equal(await readCash(f.c,'alice',f.identity.characterId),'100');
});
test('native acceptance, foreign ownership, station dimension, identity and actual installed revision fail closed',async t=>{
  const f=await fixture(t);assert.throws(()=>createCustomsSession({...f.config,nativeReadAccepted:false}));
  f.allowed(false);assert.equal((await f.session.open(f.p)).code,'denied');f.allowed(true);
  f.driver({...f.original,vehicleId:f.other.id});assert.equal((await f.session.open(f.p)).code,'denied');
  f.driver({...f.original,dimension:1});assert.equal((await f.session.open(f.p)).code,'denied');f.driver(f.original);
  const o=await f.session.open(f.p),q=await f.session.quote(f.p,o.sessionId,'engine','level1');assert.equal(q.code,'quoted');
  f.installed({revision:'r2',values:[{slot:'engine',nativeValue:71}]});assert.equal((await f.session.validate(f.p,o.sessionId,q.quoteId)).code,'stale');
  assert.equal((await f.session.validate(f.p,o.sessionId,q.quoteId)).code,'denied');
  f.selected({...f.identity});assert.equal((await f.session.refresh(f.p,o.sessionId)).code,'denied');
});
test('revokes during SQL and expiry; concurrent reads blocked; native unknown values never guessed',async t=>{
  const f=await fixture(t);const o=await f.session.open(f.p),id=o.sessionId;
  const query=f.db.query;let release;f.db.query=(...a)=>new Promise(resolve=>{release=()=>resolve(query(...a));});
  const p=f.session.quote(f.p,id,'engine','level1');assert.equal((await f.session.quote(f.p,id,'engine','level2')).code,'busy');
  f.driver({...f.original,generation:{}});f.db.query=query;release();assert.equal((await p).code,'denied');
  f.driver(f.original);f.installed({revision:'r2',values:[{slot:'engine',nativeValue:123}]});const next=await f.session.open(f.p);assert.equal(next.snapshot.categories[0].slots[0].installed,null);
  assert.equal((await f.session.quote(f.p,next.sessionId,'engine','level1')).code,'unknownInstalled');
  f.time(30100);assert.equal((await f.session.refresh(f.p,next.sessionId)).code,'denied');
});
test('exact current balance, replacement and refresh revoke estimate; unknown price is never zero',async t=>{
  const f=await fixture(t),s=await f.session.open(f.p),id=s.sessionId;
  const a=await f.session.quote(f.p,id,'engine','level1'),b=await f.session.quote(f.p,id,'engine','level2');
  assert.equal(a.code,'quoted');assert.equal(b.code,'quoted');assert.notEqual(a.quoteId,b.quoteId);
  assert.equal((await f.session.validate(f.p,id,a.quoteId)).code,'denied');
  await applyCash(f.c,{owner:'alice',characterId:f.identity.characterId,operationKey:'fixture:change',source:'fixture:debit',delta:'-1'});
  assert.equal((await f.session.validate(f.p,id,b.quoteId)).code,'stale');
  const c=await f.session.quote(f.p,id,'engine','level1');assert.equal(c.code,'quoted');
  assert.equal((await f.session.refresh(f.p,id)).balance,'99');assert.equal((await f.session.validate(f.p,id,c.quoteId)).code,'denied');
  f.installed({revision:'r3',values:[{slot:'engine',nativeValue:71},{slot:'turbo',nativeValue:true}]});
  assert.equal((await f.session.quote(f.p,id,'turbo','off')).code,'unknownPrice');
  assert.equal(await readCash(f.c,'alice',f.identity.characterId),'99');
});
test('installed observation changing during the cash read cannot produce a quote; close while SQL pending denies response',async t=>{
  const f=await fixture(t),s=await f.session.open(f.p),id=s.sessionId,query=f.db.query;
  f.db.query=async(...args)=>{const r=await query(...args);if(args[0].includes('regal_cash_balances'))f.installed({revision:'r4',values:[{slot:'engine',nativeValue:72}]});return r;};
  assert.equal((await f.session.quote(f.p,id,'engine','level2')).code,'stale');
  f.db.query=query;
  let release;f.db.query=(...a)=>new Promise(resolve=>{release=()=>resolve(query(...a));});
  const work=f.session.refresh(f.p,id);assert.equal(f.session.close(f.p,id),true);f.db.query=query;release();
  assert.equal((await work).code,'denied');
});
test('private A2 bridge consumes actual Customs session snapshot/quote, refresh after cancel, no native/payment capability',async t=>{
  const f=await fixture(t),{createCustomsBridge}=require('../client_packages/regal/customs/bridge'),out=[];
  const b=createCustomsBridge({session:f.session,player:f.p,identity:()=>f.identity,now:()=>100,emit:d=>out.push(d)});
  assert.equal(await b.open(),true);assert.equal(out.at(-1).snapshot.categories[0].slots[0].installed,'stock');
  assert.equal(await b.command('1','estimate','engine','level1'),true);
  const q=out.at(-1);assert.equal(q.kind,'estimated');assert.equal(q.quote.price,'25');assert.equal(q.quote.installEnabled,false);assert.equal(q.quote.quoteId,undefined);
  assert.equal(await b.command('2','install','engine','level1'),false);
  assert.equal(await b.command('3','cancel'),true);assert.equal(out.at(-1).kind,'ready');
  assert.equal(await readCash(f.c,'alice',f.identity.characterId),'100');
});
