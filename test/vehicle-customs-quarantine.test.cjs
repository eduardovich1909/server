'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash}=require('../packages/rp/economy/cash');
const {prepareCustomsSettlement,createCustomsSettlement}=require('../packages/rp/vehicles/customs-settlement');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');
const {fixtureStore,observation}=require('./vehicle-customs-observed-fixture.cjs');
let createGate;try{({createCustomsLifecycleGate:createGate}=require('../packages/rp/vehicles/customs-quarantine'));}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('customs-quarantine'))throw e;}
async function fixture(t){
 assert.equal(typeof createGate,'function','missing durable lifecycle quarantine gate');
 const pg=new PGlite();t.after(()=>pg.close());
 const db={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async x=>{const out=await fn(x);if(guard)guard();return out;})};
 await migrate(db);await prepareCustomsSettlement(db);
 const a=await new Store(db).create('alice','fixture-a','Анна','Зорина');
 const b=await new Store(db).create('bob','fixture-b','Борис','Денисов');
 const acquire=async(owner,id,key)=>(await recordAcquisition(db,{owner,characterId:id,acquisitionKey:key,model:'sultan'})).vehicle;
 const car=await acquire('alice',a.id,'test:car'),spare=await acquire('alice',a.id,'test:spare'),foreign=await acquire('bob',b.id,'test:foreign');
 await applyCash(db,{owner:'alice',characterId:a.id,operationKey:'test:cash',source:'fixture:seed',delta:'100'});
 const f=fixtureStore(db,'alice',a.id,car.id),service=createCustomsSettlement({...f.config,db,installationAccepted:true,verifyInstalled:()=>true});
 f.obs(observation('native-a'));assert.equal((await f.store.capture(f.p,'0','1'.repeat(32))).code,'recorded');
 const begin=()=>service.begin(f.p,{orderKey:'a'.repeat(32),expectedRevision:'1',slot:'engine',option:'level1',expectedPrice:'25'});
 let selected=true,spawned=0,removed=0;
 const cfg={isCurrent:p=>selected&&p.session===session,spawn:()=>({number:++spawned}),destroy:()=>{removed++;return true;},withVehicleAccess:createGate(db)};
 const session={},claim={owner:'alice',characterId:a.id,id:car.id,session};
 return {db,service,f,car,spare,foreign,claim,begin,newRegistry:()=>createLifecycle(db,cfg),calls:()=>({spawned,removed}),select:v=>selected=v};
}
test('closed lifecycle blocks durable pending vehicle across registry recreation, does not block unrelated owned vehicle, releases after proved cancel',async t=>{
 const f=await fixture(t),r=f.newRegistry();
 assert.equal((await r.spawn(f.claim)).code,'spawned');assert.equal((await f.begin()).code,'prepared');
 assert.equal((await r.returnVehicle(f.claim)).code,'unavailable');
 assert.equal((await r.spawn(f.claim)).code,'unavailable');
 const restarted=f.newRegistry();assert.equal((await restarted.spawn(f.claim)).code,'unavailable');
 assert.equal((await restarted.returnVehicle(f.claim)).code,'unavailable');
 assert.equal((await restarted.spawn({...f.claim,id:f.spare.id})).code,'spawned');
 assert.equal((await restarted.spawn({...f.claim,id:f.foreign.id})).code,'denied');
 assert.deepEqual(f.calls(),{spawned:2,removed:0});
 assert.equal((await f.service.cancel(f.f.p,'a'.repeat(32),'1'.repeat(32))).code,'cancelled');
 assert.equal((await r.returnVehicle(f.claim)).code,'returned');
 assert.equal((await restarted.spawn(f.claim)).code,'spawned');
 assert.deepEqual(f.calls(),{spawned:3,removed:1});
});
test('database uncertainty and session lost while waiting for quarantine lock forbid any new native call',async t=>{
 const f=await fixture(t),r=f.newRegistry();const tx=f.db.tx;
 f.db.tx=async()=>{throw Error('offline');};assert.equal((await r.spawn(f.claim)).code,'unavailable');
 f.db.tx=async(fn,guard)=>tx(async x=>{f.select(false);return fn(x)},guard);
 assert.equal((await r.spawn(f.claim)).code,'denied');assert.deepEqual(f.calls(),{spawned:0,removed:0});
});
test('lost SQL acknowledgement after a native spawn never repeats creation in the same world',async t=>{
 const f=await fixture(t),r=f.newRegistry();const tx=f.db.tx;
 f.db.tx=async(...args)=>{await tx(...args);throw Error('ack lost')};
 assert.equal((await r.spawn(f.claim)).code,'unavailable');
 assert.deepEqual(f.calls(),{spawned:1,removed:0});
 f.db.tx=tx;
 assert.equal((await r.spawn(f.claim)).code,'already_active');
 assert.equal((await r.returnVehicle(f.claim)).code,'returned');
 assert.deepEqual(f.calls(),{spawned:1,removed:1});
});
