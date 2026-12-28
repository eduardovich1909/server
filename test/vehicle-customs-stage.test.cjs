'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {prepareCustomsSettlement,createCustomsSettlement}=require('../packages/rp/vehicles/customs-settlement');
const {fixtureStore,observation,raw}=require('./vehicle-customs-observed-fixture.cjs');
const {install}=require('../packages/rp/vehicles/session');
const bay={dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90};
const stage={privateNativeTest:true,runtimeConfig:{bind:'127.0.0.1',announce:false,port:22205},databaseUrl:'postgres://fixture@127.0.0.1/regal_test',dimension:101,point:{x:1100,y:1000,z:30},heading:90,nativeIsolationAccepted:true,nativeRestorationAccepted:true};
async function fixture(t){
 const pg=new PGlite();t.after(()=>pg.close());let depth=0;
 const db={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async x=>{assert.equal(++depth,1,'no nested ownership transaction');try{const out=await fn(x);if(guard)guard();return out;}finally{depth--;}})};
 await migrate(db);await prepareCustomsSettlement(db);const store=new Store(db);
 const a=await store.create('alice','qa-a','Анна','Зорина'),b=await store.create('bob','qa-b','Борис','Денисов');
 const acquire=async(owner,id,key)=>(await recordAcquisition(db,{owner,characterId:id,acquisitionKey:key,model:'sultan'})).vehicle;
 const car=await acquire('alice',a.id,'test:car'),spare=await acquire('alice',a.id,'test:spare'),foreign=await acquire('bob',b.id,'test:foreign');
 await applyCash(db,{owner:'alice',characterId:a.id,operationKey:'test:cash',source:'fixture:seed',delta:'100'});
 const catalog=raw();catalog.models[0].slots[0].nativeSlot=11;catalog.models[0].slots[0].options[0].nativeValue=255;catalog.models[0].slots[0].options[1].nativeValue=0;
 catalog.models[0].slots[1].nativeSlot=18;const approved={version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']};
 const f=fixtureStore(db,'alice',a.id,car.id,{catalog,approved}),service=createCustomsSettlement({...f.config,db,installationAccepted:true,verifyInstalled:()=>true});
 f.obs(observation('native-a',255,false));assert.equal((await f.store.capture(f.p,'0','1'.repeat(32))).code,'recorded');
 const begin=()=>service.begin(f.p,{orderKey:'a'.repeat(32),expectedRevision:'1',slot:'engine',option:'level1',expectedPrice:'25'});
 const paid=async()=>{assert.equal((await begin()).code,'prepared');f.obs(observation('native-b',0,false));assert.equal((await f.store.capture(f.p,'1','2'.repeat(32))).code,'recorded');assert.equal((await service.settle(f.p,'a'.repeat(32),'2'.repeat(32))).code,'paid');};
 let identity=Object.freeze({owner:'alice',characterId:a.id}),serial=0,now=1000,hook=null;const events=new Map(),outputs=[],writes=[],creates=[],vehicles=[],players=[];
 const p={id:1,health:100,position:{...bay.kiosk},dimension:0,vehicle:null,call:(name,args)=>outputs.push([name,...args])};players.push(p);
 const pool=arr=>({toArray:()=>arr.slice(),get length(){return arr.length;},at:id=>arr.find(x=>x.id===id),exists:x=>arr.includes(x),forEachInRange(){}});
 const vp=pool(vehicles);
 vp.new=(model,position,opts)=>{assert.equal(depth,1,'creation under ownership lock');creates.push(opts);const mods=new Map([[11,255]]),v={id:++serial,model,position,dimension:opts.dimension,locked:opts.locked,engine:opts.engine,velocity:{x:0,y:0,z:0},getOccupants:()=>[],isStreamedFor:()=>false,getMod:k=>mods.get(k),setMod(k,n){assert.equal(depth,1,'restore under fresh ownership lock');writes.push([k,n]);mods.set(k,n);},destroy(){vehicles.splice(vehicles.indexOf(v),1);}};vehicles.push(v);hook?.(v);return v;};
 const mp={players:pool(players),vehicles:vp,joaat:()=>1234,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},events:{add(n,fn){events.set(n,fn);}}};
 const config={...stage,catalog,approved};
 function start(patch={}){return install(mp,{bay,getStore:async()=>store,getContext:q=>q===p?identity:null,getIdentity:q=>q===p?identity:null,now:()=>now,prepare:async()=>{},customsStage:{...config,...patch}});}
 return {db,car,spare,foreign,p,mp,events,outputs,vehicles,players,writes,creates,start,paid,begin,identity:()=>identity,select:v=>identity=v,hook:fn=>hook=fn,advance:()=>now+=1001,balance:()=>readCash(db,'alice',a.id)};
}
test('private ordinary garage stages one exact locked vehicle, restores paid index and keeps it invisible and unavailable for normal fleet',async t=>{
 const f=await fixture(t);await f.paid();const g=f.start();
 assert.equal(typeof g.stageOwnedForCustoms,'function');
 await f.events.get('regal:garage:spawn')(f.p,'public',f.car.id);assert.equal(f.creates.length,0);f.advance();
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'sampled');
 assert.deepEqual(f.creates,[{heading:90,dimension:101,locked:true,engine:false}]);assert.deepEqual(f.writes,[[11,0]]);assert.equal(await f.balance(),'75');
 assert.equal(await g.readOwnedRegistryState(f.p,f.identity(),f.car.id),'busy');assert.equal(g.observeDriver(f.p),null);assert.equal(g.observeRefuelDriver(f.p),null);
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'busy');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.spare.id)).code,'busy');assert.equal(f.creates.length,1);
 assert.equal((await g.discardOwnedCustomsStage(f.p,f.identity(),f.car.id)).code,'discarded');assert.equal(f.vehicles.length,0);assert.equal(await g.readOwnedRegistryState(f.p,f.identity(),f.car.id),'stored');
});
test('staging refuses unavailable capability and occupied exact staging dimension, wrong owner and pending durable settlement',async t=>{
 const f=await fixture(t);assert.throws(()=>f.start({nativeIsolationAccepted:false}),/closed|stage|quarantine/i);const g=f.start();
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.foreign.id)).code,'denied');
 f.players.push({id:9,dimension:101});assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'unavailable');f.players.pop();
 assert.deepEqual(f.creates,[]);assert.equal((await f.begin()).code,'prepared');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'unavailable');assert.deepEqual(f.creates,[]);
});
test('native creation that cannot prove isolated locked visibility is never restored, retried or marked active',async t=>{
 const f=await fixture(t);await f.paid();const g=f.start();f.hook(v=>{v.isStreamedFor=()=>true;});
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'unavailable');
 assert.deepEqual(f.writes,[]);assert.equal(await g.readOwnedRegistryState(f.p,f.identity(),f.car.id),'unavailable');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.spare.id)).code,'busy');assert.equal(f.creates.length,1);
});
test('lost SQL acknowledgement after staging cannot restore or create another vehicle',async t=>{
 const f=await fixture(t);await f.paid();const g=f.start(),tx=f.db.tx;
 f.db.tx=async(...args)=>{await tx(...args);throw Error('ack lost');};
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'unavailable');assert.deepEqual(f.writes,[]);f.db.tx=tx;
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'busy');assert.equal(f.creates.length,1);
 assert.equal((await g.discardOwnedCustomsStage(f.p,f.identity(),f.car.id)).code,'discarded');assert.equal(f.vehicles.length,0);
});

test('closed stage refuses production or missing private profile and duplicate registration on the same event bus',async t=>{
 const f=await fixture(t);
 assert.throws(()=>f.start({privateNativeTest:false}),/closed|stage|quarantine/i);
 assert.throws(()=>f.start({runtimeConfig:{bind:'127.0.0.1',announce:false,port:22005}}),/closed|stage|quarantine/i);
 assert.throws(()=>f.start({databaseUrl:'postgres://fixture@127.0.0.1/postgres'}),/closed|stage|quarantine/i);
 const g=f.start();assert.throws(()=>f.start(),/closed|stage|quarantine/i);
 await f.paid();assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'sampled');assert.equal(f.creates.length,1);
});
test('native stream loss inside indexed setter leaves uncertain staged entity unavailable, with no second mutation or release',async t=>{
 const f=await fixture(t);await f.paid();const g=f.start();
 f.hook(v=>{const set=v.setMod;v.setMod=(...args)=>{set(...args);v.isStreamedFor=()=>true;};});
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.car.id)).code,'uncertain');
 assert.equal(await g.readOwnedRegistryState(f.p,f.identity(),f.car.id),'unavailable');
 assert.equal((await g.discardOwnedCustomsStage(f.p,f.identity(),f.car.id)).code,'unavailable');
 assert.equal((await g.stageOwnedForCustoms(f.p,f.identity(),f.spare.id)).code,'busy');
 assert.deepEqual(f.writes,[[11,0]]);assert.equal(f.creates.length,1);
});
