'use strict';
// Actual server entry and actual stage lifecycle; native doubles and isolated
// PGlite only. No GTA or proof of native isolation.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto'),{PGlite}=require('@electric-sql/pglite');
const {customsDigest}=require('../packages/rp/vehicles/customs'),{raw,fixtureStore,observation}=require('./vehicle-customs-observed-fixture.cjs');
const root=path.join(__dirname,'../packages/rp'),config={bind:'127.0.0.1',announce:false,port:22205};
const bay={dimension:0,kiosk:{x:2500,y:1000,z:30},slot:{x:2510,y:1000,z:30},heading:90};
const stage={dimension:101,point:{x:1100,y:1000,z:30},heading:90};
const hash=s=>createHash('sha256').update(s).digest('hex');
function profile(owner='account:1',characterId='1',vehicleId='1'){
 const catalog=raw();catalog.models[0].slots[0].nativeSlot=11;catalog.models[0].slots[0].options[0].nativeValue=255;catalog.models[0].slots[0].options[1].nativeValue=0;
 catalog.models[0].slots[1].nativeSlot=18;
 return {bay,stage,catalog,approved:{version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']},target:{owner,characterId,vehicleId,model:'sultan'}};
}
function env(p=profile()){
 const text=JSON.stringify(p);
 return {REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_AUTH_ENABLED:'1',REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify(bay),REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'1',REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_ISOLATION_ACCEPTED:'1',REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_RESTORATION_ACCEPTED:'1',REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_JSON:text,REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_SHA256:hash(text)};
}
function boot(e,conf=config,store=null){
 const events=new Map(),outputs=[],warnings=[],vehicles=[],creates=[],writes=[],neighbourCalls=[];
 let serial=0,identity=null,spawn,access=0,capability,stageCalls=0;
 const p={id:1,health:100,armour:0,position:bay.kiosk,dimension:0,vehicle:null,call(n,a){outputs.push([n,...a]);},spawn(v){this.position=v;},outputChatBox(){}};
 const pool=arr=>({toArray:()=>arr.slice(),get length(){return arr.length;},at:id=>arr.find(x=>x.id===id),exists:x=>arr.includes(x),forEachInRange(){}});
 const vp=pool(vehicles);
 vp.new=(model,position,opts)=>{creates.push(opts);const mods=new Map([[11,255]]),v={id:++serial,model,position,dimension:opts.dimension,locked:opts.locked,engine:opts.engine,velocity:{x:0,y:0,z:0},getOccupants:()=>[],isStreamedFor:()=>false,getMod:k=>mods.get(k),setMod(k,n){writes.push([k,n]);mods.set(k,n);},destroy(){vehicles.splice(vehicles.indexOf(v),1);}};vehicles.push(v);return v;};
 const mp={events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(n){throw Error('unexpected command '+n);}},players:pool([p]),vehicles:vp,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:()=>1234};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/session')return {install:(_m,_s,fn)=>{spawn=fn;return {ready(){},selectedContext:q=>q===p&&identity?{...identity}:null,selectedIdentity:q=>q===p?identity:null};}};
  if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({owner:()=>identity?.owner,ready(){}})};
  if(k==='./characters/database')return {connect:()=>{access++;assert.ok(store);return {store:async()=>store};}};
  if(k==='./vehicles/customs-stage-private-boot'){
   const real=require(path.join(root,k));return {...real,install(...args){stageCalls++;return capability=real.install(...args);}};
  }
  if(['./vehicles/private-modal-pilot','./vehicles/refuel-private-boot','./economy/fleeca-private-boot'].includes(k))neighbourCalls.push(k);
  return require(path.join(root,k));
 },setInterval(){return 1;},clearInterval(){}});
 return {events,outputs,warnings,p,mp,vehicles,creates,writes,neighbourCalls,access:()=>access,capability:()=>capability,calls:()=>stageCalls,identity:()=>identity,
  async select(owner,id){spawn(p,{id,firstName:'Анна',lastName:'Север'},{owner});identity=Object.freeze({owner,characterId:id});await Promise.resolve();p.position=bay.kiosk;},
  async fire(n,...a){let r;for(const fn of events.get(n)||[])r=await fn(p,...a);return r;}};
}
test('ordinary entry enables only exact pinned private Customs stage without public garage events, native creation or DB at boot',()=>{
 const f=boot(env());assert.equal(f.calls(),1);assert.equal(typeof f.capability()?.stageOwnedForCustoms,'function');
 assert.equal(typeof f.capability()?.discardOwnedCustomsStage,'function');assert.equal(f.access(),0);assert.equal(f.creates.length,0);
 assert.ok([...f.events.keys()].every(k=>!k.startsWith('regal:garage:')&&!k.startsWith('regal:customs:')));
 const p=profile();
 const bad=[
  [{REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_SHA256:'0'.repeat(64)},config],
  [{REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_ISOLATION_ACCEPTED:'0'},config],
  [{REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_RESTORATION_ACCEPTED:'0'},config],
  [{REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/postgres'},config],
  [{REGAL_GARAGE_BAY:JSON.stringify({...bay,heading:91})},config],
  [{REGAL_PRIVATE_REFUEL_ENABLED:'1'},config],
  [{REGAL_PRIVATE_SHARED_MODAL_ENABLED:'1',REGAL_PRIVATE_REFUEL_ENABLED:'1',REGAL_FLEECA_READ_ENABLED:'1'},config],
  [{REGAL_PHONE_PREVIEW_ENABLED:'1'},config],
  [{REGAL_INVENTORY_ENABLED:'1'},config],
  [{}, {...config,port:22005}],
  [{}, {...config,announce:true}],
  [{}, {...config,bind:'0.0.0.0'}]
 ];
 for(const [patch,conf] of bad){
  const n=boot({...env(),...patch},conf);
  assert.equal(n.capability(),null,JSON.stringify(patch));assert.equal(n.access(),0);assert.equal(n.creates.length,0);assert.deepEqual(n.neighbourCalls,[]);
  assert.ok([...n.events.keys()].every(k=>!k.startsWith('regal:garage:')&&!k.startsWith('regal:customs:')));
 }
 for(const change of [{stage:{...stage,dimension:0}},{target:{...p.target,owner:'fixture'}},{target:{...p.target,model:'wrong'}},{approved:{...p.approved,digest:'0'.repeat(64)}},{extra:true},{bay:{...bay,heading:91}}]){
  const n=boot(env({...p,...change}));assert.equal(n.capability(),null);assert.equal(n.access(),0);assert.equal(n.creates.length,0);
  assert.ok([...n.events.keys()].every(k=>!k.startsWith('regal:garage:')));
 }
 const normal=boot({...env(),REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'0'});assert.equal(normal.calls(),0);assert.equal(normal.events.has('regal:garage:spawn'),true);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED,false);
});
async function paidFixture(t){
 const pg=new PGlite();t.after(()=>pg.close());
 const c={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async x=>{const out=await fn(x);if(guard)guard();return out;})};
 const {Store,migrate}=require('../packages/rp/characters/store'),{recordAcquisition}=require('../packages/rp/vehicles/ownership'),{applyCash,readCash}=require('../packages/rp/economy/cash'),{prepareCustomsSettlement,createCustomsSettlement}=require('../packages/rp/vehicles/customs-settlement');
 await migrate(c);await prepareCustomsSettlement(c);const store=new Store(c),owner='account:1',id=(await store.create(owner,'qa-a','Анна','Зорина')).id;
 const car=(await recordAcquisition(c,{owner,characterId:id,acquisitionKey:'fixture:car',model:'sultan'})).vehicle,spare=(await recordAcquisition(c,{owner,characterId:id,acquisitionKey:'fixture:spare',model:'sultan'})).vehicle;
 await applyCash(c,{owner,characterId:id,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const p=profile(owner,id,car.id),f=fixtureStore(c,owner,id,car.id,{catalog:p.catalog,approved:p.approved}),service=createCustomsSettlement({...f.config,db:c,installationAccepted:true,verifyInstalled:()=>true});
 f.obs(observation('native-a',255,false));assert.equal((await f.store.capture(f.p,'0','1'.repeat(32))).code,'recorded');
 assert.equal((await service.begin(f.p,{orderKey:'a'.repeat(32),expectedRevision:'1',slot:'engine',option:'level1',expectedPrice:'25'})).code,'prepared');
 f.obs(observation('native-b',0,false));assert.equal((await f.store.capture(f.p,'1','2'.repeat(32))).code,'recorded');assert.equal((await service.settle(f.p,'a'.repeat(32),'2'.repeat(32))).code,'paid');
 return {c,store,p,owner,id,car,spare,balance:()=>readCash(c,owner,id)};
}
test('actual entry private capability pins exact selected disposable actor and vehicle, stages paid indexed state without debit or public release',async t=>{
 const db=await paidFixture(t),f=boot(env(db.p),config,db.store);await f.select(db.owner,db.id);
 const g=f.capability();assert.equal(f.access(),0);
 assert.equal((await g.stageOwnedForCustoms(f.p,{...f.identity()},db.car.id)).code,'denied');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.spare.id)).code,'denied');
 await f.select('account:2',db.id);assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.car.id)).code,'denied');await f.select(db.owner,db.id);assert.equal(f.access(),0);
 await f.fire('regal:garage:spawn','public',db.car.id);await f.fire('regal:customs:stage',db.car.id);assert.equal(f.creates.length,0);
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.car.id)).code,'sampled');
 assert.deepEqual(f.creates,[{heading:90,dimension:101,locked:true,engine:false}]);assert.deepEqual(f.writes,[[11,0]]);assert.equal(await db.balance(),'75');
 assert.equal(f.outputs.some(x=>x[0].startsWith('regal:garage:')),false);
 assert.equal(g.observeDriver(f.p),null);assert.equal(g.observeRefuelDriver(f.p),null);
 assert.equal((await g.discardOwnedCustomsStage(f.p,f.identity(),db.car.id)).code,'discarded');assert.equal(f.vehicles.length,0);
 assert.equal(await db.balance(),'75');
});
test('private boot does not silently migrate missing paid restoration schema or allocate a vehicle',async t=>{
 const {Store,migrate}=require('../packages/rp/characters/store'),pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
 await migrate(c);const store=new Store(c),owner='account:1',id=(await store.create(owner,'qa-a','Анна','Зорина')).id;
 const f=boot(env(profile(owner,id,'1')),config,store);await f.select(owner,id);
 assert.equal((await f.capability().stageOwnedForCustoms(f.p,f.identity(),'1')).code,'unavailable');
 assert.equal(f.creates.length,0);assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=124')).rows.length,0);
});
test('private stage retires an exact in-flight claim across native death/spawn and seat ABA before allocation',async t=>{
 const db=await paidFixture(t),f=boot(env(db.p),config,db.store);await f.select(db.owner,db.id);
 const g=f.capability(),tx=db.c.tx;
 let tripped=false;
 db.c.tx=(fn,guard)=>tx(async x=>{
  if(!tripped){tripped=true;f.p.health=0;await f.fire('playerDeath');f.p.health=100;await f.fire('playerSpawn');}
  return fn(x);
 },guard);
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.car.id)).code,'denied');db.c.tx=tx;
 assert.equal(tripped,true);assert.equal(f.creates.length,0);assert.deepEqual(f.writes,[]);
 await f.fire('playerStartEnterVehicle');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.car.id)).code,'denied');
 await f.fire('playerEnterVehicle');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),db.car.id)).code,'sampled');
 assert.equal(f.creates.length,1);assert.deepEqual(f.writes,[[11,0]]);assert.equal(await db.balance(),'75');
});
