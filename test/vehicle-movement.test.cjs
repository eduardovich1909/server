'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const ownership=require('../packages/rp/vehicles/ownership');
const {install}=require('../packages/rp/vehicles/session');
const movement=()=>require('../packages/rp/vehicles/movement');
const policy={minIntervalMs:100,maxGapMs:1500,maxDistanceM:60,maxSpeedMps:60};
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);await ownership.prepareOwnership(c);
  const a=new Store(c);
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const car=(await ownership.recordAcquisition(c,{owner:'alice',characterId:alice.id,acquisitionKey:'movement:fixture',model:'sultan'})).vehicle;
  let identity=Object.freeze({owner:'alice',characterId:alice.id}),time=0,queries=0;
  const events=new Map(),outputs=[],vehicles=new Map();
  class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z});}}
  const p={health:100,vehicle:null,seat:null,dimension:0,position:new Vector3(0,0,30),call:(e,args)=>outputs.push([e,args])};
  const stranger={...p};
  const near=(entities)=>(pos,radius,dimension,cb)=>{
    for(const e of entities)if(e.dimension===dimension&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=radius)cb(e);
  };
  const mp={Vector3,joaat:()=>-123,events:{add:(e,fn)=>events.set(e,fn)},players:{forEachInRange:near([p])},
    vehicles:{exists:e=>vehicles.get(e.id)===e,at:i=>vehicles.get(i),forEachInRange:(...a)=>near(vehicles.values())(...a),
      new:(model,position,{dimension,heading})=>{
        const car={id:1,model,position,dimension,heading,occupants:[],
          getOccupant(i){return this.occupants[i];},getOccupants(){return this.occupants;},
          destroy(){vehicles.delete(this.id);}};
        vehicles.set(1,car);return car;
      }}};
  const getIdentity=person=>person===p?identity:null;
  const garage=install(mp,{bay:{dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90},getStore:async()=>({connection:{...c,query:(...args)=>(queries++,c.query(...args))}}),
    getContext:getIdentity,getIdentity,now:()=>time});
  const call=(action,id=car.id)=>events.get('regal:garage:'+action)(p,'op'+time,id);
  await call('spawn');assert.deepEqual(outputs.pop(),['regal:garage:result',['op0','spawned']]);
  const drive=(v=vehicles.get(1))=>{p.vehicle=v;p.seat=0;v.occupants=[p];p.dimension=v.dimension;p.position={...v.position};};
  const walk=()=>{if(p.vehicle)p.vehicle.occupants=[];p.vehicle=null;p.seat=null;p.position=new Vector3(0,0,30);p.dimension=0;};
  return {garage,p,stranger,vehicles,events,outputs,car,alt,getIdentity,drive,walk,call,
    advance:n=>{time+=n;},now:()=>time,select:x=>{identity=x;},get queries(){return queries;}};
}
test('real garage lifecycle observes only current owned driver, never a passenger, stale identity or foreign native handle',async t=>{
  const f=await fixture(t),{garage,p,vehicles,car,stranger}=f;
  assert.equal(garage.observeDriver(p),null);
  const v=vehicles.get(1);f.drive();
  const before=f.queries,first=garage.observeDriver(p);
  assert.equal(first.vehicleId,car.id);assert.equal(first.identity,f.getIdentity(p));assert.ok(first.generation);
  assert.deepEqual(first.position,{x:8,y:0,z:30});assert.equal(first.dimension,0);
  assert.equal(garage.observeDriver(p).generation,first.generation);
  assert.equal(f.queries,before);assert.equal(f.outputs.length,0);
  assert.equal(garage.observeDriver(stranger),null);
  p.seat=1;assert.equal(garage.observeDriver(p),null);p.seat=0;
  v.occupants=[stranger];assert.equal(garage.observeDriver(p),null);v.occupants=[p];
  p.health=0;assert.equal(garage.observeDriver(p),null);p.health=100;
  p.dimension=1;assert.equal(garage.observeDriver(p),null);p.dimension=0;
  p.position.x=100;assert.equal(garage.observeDriver(p),null);p.position.x=8;
  v.model=456;assert.equal(garage.observeDriver(p),null);v.model=4294967173;assert.ok(garage.observeDriver(p));v.model=4294967173+4294967296;assert.equal(garage.observeDriver(p),null);v.model=-123;
  v.position.x=Infinity;assert.equal(garage.observeDriver(p),null);v.position.x=8;
  v.position.x=NaN;assert.equal(garage.observeDriver(p),null);v.position.x=8;
  f.select(Object.freeze({owner:'alice',characterId:f.alt.id}));assert.equal(garage.observeDriver(p),null);
  f.select(first.identity);f.drive();
  const foreign={...v,occupants:[p]};vehicles.set(1,foreign);p.vehicle=foreign;
  assert.equal(garage.observeDriver(p),null);
  vehicles.set(1,v);f.drive();assert.ok(garage.observeDriver(p));
  f.select(null);assert.equal(garage.observeDriver(p),null);
  assert.equal(f.queries,before);assert.equal(f.outputs.length,0);
  assert.equal([...f.events.keys()].some(e=>/fuel|movement|observe/i.test(e)),false);
});
test('bounded observation uses monotonic elapsed time and measured 3D chords, resets on any loss or discontinuity',async t=>{
  const f=await fixture(t),{garage,p,vehicles}=f,m=movement().createMovementObserver({readDriver:garage.observeDriver,now:f.now,...policy});
  const v=vehicles.get(1);f.drive();
  const move=(x,y,z)=>{v.position={x,y,z};p.position={...v.position};};
  const pulse=(dt,x,y,z)=>{f.advance(dt);move(x,y,z);return m.sample(p);};
  assert.equal(m.sample(p),null);
  assert.equal(pulse(50,9,0,30),null);
  const first=pulse(150,11,4,30);
  assert.equal(first.distanceM,5);assert.equal(first.elapsedMs,200);
  assert.equal(first.vehicleId,f.car.id);assert.equal(first.identity,f.getIdentity(p));
  assert.equal(pulse(100,11,4,30).distanceM,0);
  assert.equal(pulse(200,111,4,30),null); // teleport: new baseline, no inferred distance
  assert.equal(pulse(200,115,4,30).distanceM,4);
  assert.equal(pulse(2000,116,4,30),null);
  assert.equal(pulse(200,119,4,34).distanceM,5);
  f.advance(-5);assert.equal(m.sample(p),null);assert.equal(pulse(200,120,4,34),null);
  assert.equal(pulse(200,122,4,34).distanceM,2);
  p.seat=1;assert.equal(m.sample(p),null);p.seat=0;
  assert.equal(pulse(200,124,4,34),null);
  f.select(Object.freeze({...f.getIdentity(p)}));
  assert.equal(pulse(200,125,4,34),null);
  v.dimension=2;p.dimension=2;
  assert.equal(pulse(200,126,4,34),null);
  m.reset(p);assert.equal(pulse(200,127,4,34),null);
  assert.equal(pulse(200,128,4,34).distanceM,1);
});
test('return and respawn at recycled ID never inherit prior movement; guarded identity and strict policy',async t=>{
  const f=await fixture(t),{garage,p,vehicles}=f;
  const m=movement().createMovementObserver({readDriver:garage.observeDriver,now:f.now,...policy});
  f.drive();const first=garage.observeDriver(p);assert.equal(m.sample(p),null);
  f.walk();f.advance(1001);await f.call('return');assert.equal(garage.observeDriver(p),null);
  f.advance(1001);await f.call('spawn');f.drive();
  assert.notEqual(garage.observeDriver(p).generation,first.generation);
  assert.equal(m.sample(p),null);
  const v=vehicles.get(1);v.position.x=9;p.position={...v.position};f.advance(200);
  assert.equal(m.sample(p).distanceM,1);
  assert.throws(()=>movement().createMovementObserver({readDriver:garage.observeDriver,now:f.now,...policy,maxGapMs:0}));
  const r=movement().createMovementObserver({readDriver:()=>{throw Error('native lost');},now:f.now,...policy});
  assert.equal(r.sample(p),null);
});
