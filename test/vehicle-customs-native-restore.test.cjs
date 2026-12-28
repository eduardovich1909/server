'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {prepareCustomsSettlement,createCustomsSettlement}=require('../packages/rp/vehicles/customs-settlement');
const {fixtureStore,observation,raw}=require('./vehicle-customs-observed-fixture.cjs');
let createRestore;try{({createCustomsNativeRestore:createRestore}=require('../packages/rp/vehicles/customs-native-restore'));}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('customs-native-restore'))throw e;}
async function fixture(t){
 assert.equal(typeof createRestore,'function','missing closed native restoration adapter');
 const pg=new PGlite();t.after(()=>pg.close());
 let locked=false;
 const db={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async x=>{locked=true;try{const out=await fn(x);if(guard)guard();return out;}finally{locked=false;}})};
 await migrate(db);await prepareCustomsSettlement(db);
 const a=await new Store(db).create('alice','fixture-a','Анна','Зорина');
 const car=(await recordAcquisition(db,{owner:'alice',characterId:a.id,acquisitionKey:'test:car',model:'sultan'})).vehicle;
 await applyCash(db,{owner:'alice',characterId:a.id,operationKey:'test:cash',source:'fixture:seed',delta:'100'});
 // Synthetic compatibility values; these are not operator data or native acceptance.
 const catalog=raw();catalog.models[0].slots[0].nativeSlot=11;catalog.models[0].slots[0].options[0].nativeValue=255;catalog.models[0].slots[0].options[1].nativeValue=0;
 catalog.models[0].slots[1].nativeSlot=18;
 const approved={version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']};
 const f=fixtureStore(db,'alice',a.id,car.id,{catalog,approved}),service=createCustomsSettlement({...f.config,db,installationAccepted:true,verifyInstalled:()=>true});
 const capture=async (at,revision,engine,turbo,k)=>{f.obs(observation(revision,engine,turbo));assert.equal((await f.store.capture(f.p,at,k.repeat(32))).code,'recorded');};
 await capture('0','native-a',255,false,'1');
 const begin=async(k,expected,slot,option,price)=>service.begin(f.p,{orderKey:k.repeat(32),expectedRevision:expected,slot,option,expectedPrice:price});
 const paid=async()=>{assert.equal((await begin('a','1','engine','level1','25')).code,'prepared');await capture('1','native-b',0,false,'2');assert.equal((await service.settle(f.p,'a'.repeat(32),'2'.repeat(32))).code,'paid');};
 const claim={owner:'alice',characterId:a.id,id:car.id,session:{}};
 const writes=[],mods=new Map([[11,255]]),players=[];
 const entity={id:3,model:1234,dimension:101,position:{x:1,y:2,z:3},engine:false,velocity:{x:0,y:0,z:0},getOccupants:()=>[],getMod:k=>mods.get(k),setMod(k,v){assert.equal(locked,true,'native write must happen under DB locks');writes.push([k,v]);mods.set(k,v);}};
 let native=entity,selected=true,candidate={generation:{},entity,owner:claim.owner,characterId:claim.characterId,vehicleId:car.id,model:'sultan',state:'quarantined'};
 const mp={joaat:m=>m==='sultan'?1234:0,vehicles:{at:i=>i===3?native:null,exists:e=>e===native},players:{toArray:()=>players.slice(),get length(){return players.length;},at:i=>players.find(p=>p.id===i),exists:p=>players.includes(p)}};
 const cfg={mp,catalog,approved,db,nativeRestorationAccepted:true,quarantineDimension:101,isCurrent:p=>selected&&p.owner===claim.owner&&p.characterId===claim.characterId&&p.id===claim.id&&p.session===claim.session,resolveQuarantined:()=>candidate};
 const make=(over={})=>createRestore({...cfg,...over});
 return {db,claim,entity,writes,mods,players,paid,begin,capture,service,f,make,selected:v=>selected=v,replace:v=>native=v,candidate:v=>candidate=v,balance:()=>readCash(db,'alice',a.id)};
}
test('only durable paid slot is restored to same quarantined generation under locks, without billing or release; repeated attempt blocked',async t=>{
 const f=await fixture(t),host=f.make();assert.equal((await host.apply(f.claim)).code,'none');assert.deepEqual(f.writes,[]);
 await f.paid();const r=await host.apply(f.claim);
 assert.equal(r.code,'sampled');assert.equal(r.releaseEnabled,false);assert.deepEqual(f.writes,[[11,0]]);assert.equal(f.mods.get(11),0);assert.equal(await f.balance(),'75');
 assert.equal((await host.apply(f.claim)).code,'attempted');assert.equal(f.writes.length,1);
});
test('pending, unaccepted native capability, unrelated owner or an occupied quarantine dimension cannot write',async t=>{
 const f=await fixture(t);assert.throws(()=>f.make({nativeRestorationAccepted:false}),/accepted/);
 const host=f.make();assert.equal((await f.begin('a','1','engine','level1','25')).code,'prepared');assert.equal((await host.apply(f.claim)).code,'pending');
 await f.capture('1','native-b',0,false,'2');assert.equal((await f.service.settle(f.f.p,'a'.repeat(32),'2'.repeat(32))).code,'paid');
 assert.equal((await host.apply({...f.claim,owner:'foreign'})).code,'denied');
 f.players.push({id:9,dimension:101});assert.equal((await host.apply(f.claim)).code,'denied');f.players.pop();
 f.entity.getOccupants=()=>[{}];assert.equal((await host.apply(f.claim)).code,'denied');assert.deepEqual(f.writes,[]);
});
test('unsupported paid toggle or unapproved getter sample preflight blocks all writes',async t=>{
 const f=await fixture(t);await f.paid();const host=f.make();f.mods.set(11,254);assert.equal((await host.apply(f.claim)).code,'unavailable');
 f.mods.set(11,255);assert.equal((await f.begin('b','2','turbo','on','10')).code,'prepared');await f.capture('2','native-c',0,true,'3');assert.equal((await f.service.settle(f.f.p,'b'.repeat(32),'3'.repeat(32))).code,'paid');
 assert.equal((await host.apply(f.claim)).code,'unavailable');assert.deepEqual(f.writes,[]);assert.equal(await f.balance(),'65');
});
test('native silent failure or lost ownership after setter quarantines attempt without retry',async t=>{
 const f=await fixture(t);await f.paid();const host=f.make();f.entity.setMod=(k,v)=>f.writes.push([k,v]);
 assert.equal((await host.apply(f.claim)).code,'uncertain');assert.equal((await host.apply(f.claim)).code,'attempted');assert.equal(f.writes.length,1);assert.equal(await f.balance(),'75');
});
test('scope loss while waiting for locks never mutates; lost acknowledgement after native write is uncertain',async t=>{
 const f=await fixture(t);await f.paid();const host=f.make(),tx=f.db.tx;
 f.db.tx=async(fn,guard)=>tx(x=>{f.selected(false);return fn(x)},guard);assert.equal((await host.apply(f.claim)).code,'denied');assert.deepEqual(f.writes,[]);
 f.selected(true);f.db.tx=async(...args)=>{await tx(...args);throw Error('ack lost')};assert.equal((await host.apply(f.claim)).code,'uncertain');
 f.db.tx=tx;assert.equal((await host.apply(f.claim)).code,'attempted');assert.equal(f.writes.length,1);
});
test('changing native generation in the same record during scope read is denied before paid write',async t=>{
 const f=await fixture(t);await f.paid();const candidate={generation:{},entity:f.entity,owner:f.claim.owner,characterId:f.claim.characterId,vehicleId:f.claim.id,model:'sultan',state:'quarantined'};
 f.candidate(candidate);let changed=false;f.entity.getOccupants=()=>{if(!changed){candidate.generation={};changed=true;}return [];};
 assert.equal((await f.make().apply(f.claim)).code,'denied');assert.deepEqual(f.writes,[]);
});
test('recycled native entity during setter is uncertain, no restoration on replacement',async t=>{
 const f=await fixture(t);await f.paid();const host=f.make();const other={...f.entity,setMod:(...args)=>{throw Error('must never modify replacement '+args);}};
 f.entity.setMod=(k,v)=>{f.writes.push([k,v]);f.mods.set(k,v);f.replace(other);};
 assert.equal((await host.apply(f.claim)).code,'uncertain');assert.deepEqual(f.writes,[[11,0]]);
 assert.equal((await host.apply(f.claim)).code,'denied');assert.equal(await f.balance(),'75');
});
test('accidental recreation of closed host cannot reapply ended exact native generation',async t=>{
 const f=await fixture(t);await f.paid();assert.equal((await f.make().apply(f.claim)).code,'sampled');
 f.mods.set(11,255);assert.equal((await f.make().apply(f.claim)).code,'attempted');assert.deepEqual(f.writes,[[11,0]]);
});
test('noncanonical character and ownership IDs cannot be coerced by PostgreSQL',async t=>{
 const f=await fixture(t);await f.paid();const host=f.make({isCurrent:()=>true}),claim={...f.claim,characterId:f.claim.characterId+'\n',id:f.claim.id+'\n'};
 f.candidate({generation:{},entity:f.entity,owner:claim.owner,characterId:claim.characterId,vehicleId:claim.id,model:'sultan',state:'quarantined'});
 assert.equal((await host.apply(claim)).code,'denied');assert.deepEqual(f.writes,[]);
});
test('expired ownership admission after database wait fails closed before setter',async t=>{
 const f=await fixture(t);await f.paid();let now=100;const host=f.make({now:()=>now}),tx=f.db.tx;
 f.db.tx=async(fn,guard)=>tx(x=>{now=8100;return fn(x)},guard);
 assert.equal((await host.apply(f.claim)).code,'denied');assert.deepEqual(f.writes,[]);
});
