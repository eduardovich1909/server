'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const ownership=require('../packages/rp/vehicles/ownership');
const {install}=require('../packages/rp/vehicles/session');
const movement=()=>require('../packages/rp/vehicles/movement');
const policy={minIntervalMs:100,maxGapMs:1500,maxDistanceM:60,maxSpeedMps:60};
async function fixture(t,{nativeLocationAccepted=false,spawnInitially=true}={}){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);await ownership.prepareOwnership(c);
  const a=new Store(c);
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const car=(await ownership.recordAcquisition(c,{owner:'alice',characterId:alice.id,acquisitionKey:'movement:fixture',model:'sultan'})).vehicle;
  let identity=Object.freeze({owner:'alice',characterId:alice.id}),time=0,queries=0,storeReads=0,queryHook=null;
  const events=new Map(),outputs=[],vehicles=new Map();
  class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z});}}
  const p={id:1,health:100,vehicle:null,seat:null,dimension:0,position:new Vector3(0,0,30),call:(e,args)=>outputs.push([e,args])};
  const stranger={...p,id:2};
  const players=new Map([[1,p],[2,stranger]]);
  const near=(entities)=>(pos,radius,dimension,cb)=>{
    for(const e of entities)if(e.dimension===dimension&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=radius)cb(e);
  };
  const mp={Vector3,joaat:()=>-123,events:{add:(e,fn)=>events.set(e,fn)},players:{at:i=>players.get(i),exists:e=>typeof e==='number'?players.has(e):players.get(e.id)===e,forEachInRange:near([p])},
    vehicles:{exists:e=>vehicles.get(e.id)===e,at:i=>vehicles.get(i),forEachInRange:(...a)=>near(vehicles.values())(...a),
      new:(model,position,{dimension,heading})=>{
        const car={id:1,model,position,dimension,heading,occupants:[],
          getOccupant(i){return this.occupants[i];},getOccupants(){return this.occupants;},
          destroy(){vehicles.delete(this.id);}};
        vehicles.set(1,car);return car;
      }}};
  const getIdentity=person=>person===p?identity:null;
  const garage=install(mp,{bay:{dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90},getStore:async()=>{storeReads++;return {connection:{...c,query:async(...args)=>{queries++;const result=await c.query(...args);if(queryHook)await queryHook(args,result);return result;}}};},
    getContext:getIdentity,getIdentity,now:()=>time,nativeLocationAccepted,locationNow:()=>time});
  const call=(action,id=car.id)=>events.get('regal:garage:'+action)(p,'op'+time,id);
  if(spawnInitially){await call('spawn');assert.deepEqual(outputs.pop(),['regal:garage:result',['op0','spawned']]);}
  const drive=(v=vehicles.get(1))=>{p.vehicle=v;p.seat=0;v.occupants=[p];p.dimension=v.dimension;p.position={...v.position};};
  const walk=()=>{if(p.vehicle)p.vehicle.occupants=[];p.vehicle=null;p.seat=null;p.position=new Vector3(0,0,30);p.dimension=0;};
  return {c,garage,p,stranger,vehicles,players,mp,events,outputs,car,alt,getIdentity,drive,walk,call,
    advance:n=>{time+=n;},now:()=>time,select:x=>{identity=x;},onRead:fn=>{queryHook=fn;},get storeReads(){return storeReads;},get queries(){return queries;}};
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
test('private garage refuel observation requires exact owned driver, documented engine=false and zero finite velocity',async t=>{
  const f=await fixture(t),{garage,p,vehicles}=f;f.drive();const v=vehicles.get(1),before=f.queries;
  assert.ok(garage.observeDriver(p));assert.equal(garage.observeRefuelDriver(p),null);
  v.engine=false;v.velocity={x:0,y:0,z:0};
  const d=garage.observeRefuelDriver(p);assert.ok(d);assert.equal(d.generation,garage.observeDriver(p).generation);
  assert.equal(d.entity,undefined);assert.equal(d.engine,undefined);assert.equal(d.velocity,undefined);
  for(const engine of [true,undefined,null,0,'false']){v.engine=engine;assert.equal(garage.observeRefuelDriver(p),null);}
  v.engine=false;
  for(const velocity of [undefined,null,{x:0,y:0},{x:NaN,y:0,z:0},{x:0,y:0,z:Infinity},{x:'0',y:0,z:0},{x:0.000001,y:0,z:0}]){
    v.velocity=velocity;assert.equal(garage.observeRefuelDriver(p),null);
  }
  v.velocity={x:0,y:0,z:0};
  p.seat=1;assert.equal(garage.observeRefuelDriver(p),null);p.seat=0;
  const other={...v};vehicles.set(v.id,other);p.vehicle=other;assert.equal(garage.observeRefuelDriver(p),null);
  vehicles.set(v.id,v);f.drive();
  Object.defineProperty(v,'engine',{configurable:true,get(){p.seat=1;return false;}});
  assert.equal(garage.observeRefuelDriver(p),null);assert.equal(f.queries,before);
});
test('closed native station host: actual garage observation, start-exit invalidates pending/old context, verified native gate and exact handler cleanup',async t=>{
  const {createNativeStationHost}=require('../packages/rp/vehicles/native-station-host');
  const typed=require('../packages/rp/vehicles/typed-refuel'),contents=require('../packages/rp/vehicles/typed-fuel-contents');
  const {applyCash,readCash}=require('../packages/rp/economy/cash');
  const f=await fixture(t),{c,garage,p,vehicles}=f;await typed.prepareTypedRefuel(c);
  const scope={...f.getIdentity(p),vehicleId:f.car.id};
  await contents.bindTypedContents(c,contents.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular']}]}),
    {...scope,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
  await applyCash(c,{owner:scope.owner,characterId:scope.characterId,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  f.drive();const v=vehicles.get(1);v.engine=false;v.velocity={x:0,y:0,z:0};
  const events=new Map(),unrelated=()=>{},removed=[];
  events.set('playerQuit',new Set([unrelated]));
  const mp={events:{add:(name,handler)=>{if(!events.has(name))events.set(name,new Set());events.get(name).add(handler);},
    remove:(name,handler)=>{removed.push([name,handler]);events.get(name).delete(handler);}}};
  const fire=(name,...args)=>{for(const handler of events.get(name)||[])handler(...args);};
  const config={garage,getIdentity:f.getIdentity,db:c,now:f.now,
    catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture',
      fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'?'21':null}))}],
      models:[{model:'sultan',name:'Fixture',manufacturerLogoKey:'fixture',recommendedFuel:'Regular'}]},
    locations:[{id:'fixture',point:{x:8,y:0,z:30,dimension:0},radius:4}],policy:{version:'fixture-v1',
      models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Regular']}],stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'}]}]}};
  assert.throws(()=>createNativeStationHost(mp,config),/accepted native/);assert.equal(events.size,1);
  const host=createNativeStationHost(mp,{...config,nativeReadAccepted:true});t.after(()=>host.dispose());
  const o=await host.open(p);assert.equal(o.code,'opened');
  const q=await host.quote(p,o.sessionId,'Regular',1000);assert.equal(q.code,'quoted');
  fire('playerStartExitVehicle',p);
  assert.equal((await host.pay(p,o.sessionId,q.quoteId)).code,'denied');assert.equal((await host.open(p)).code,'denied');
  f.walk();fire('playerExitVehicle',p,v);assert.equal((await host.open(p)).code,'denied');
  f.drive();fire('playerEnterVehicle',p,v,0);
  const next=await host.open(p);assert.equal(next.code,'opened');
  v.engine=true;assert.equal((await host.refresh(p,next.sessionId)).code,'denied');v.engine=false;
  const fresh=await host.open(p);assert.equal(fresh.code,'opened');host.invalidate(p);
  assert.equal((await host.refresh(p,fresh.sessionId)).code,'denied');
  const final=await host.open(p);assert.equal(final.code,'opened');
  fire('playerDeath',p);assert.equal((await host.open(p)).code,'denied');fire('playerSpawn',p);
  assert.equal((await host.refresh(p,final.sessionId)).code,'denied');
  const paying=await host.open(p),sale=await host.quote(p,paying.sessionId,'Regular',1000);
  const tx=c.tx;c.tx=fn=>tx(t=>fn({query:async(sql,args)=>{
    const result=await t.query(sql,args);
    if(sql.includes('INSERT INTO regal_cash_ledger'))fire('playerStartExitVehicle',p);
    return result;
  }}));
  const lost=await host.pay(p,paying.sessionId,sale.quoteId);
  assert.ok(['denied','unknown'].includes(lost.code));c.tx=tx;
  assert.equal(await readCash(c,scope.owner,scope.characterId),'100');
  assert.equal((await host.recover(p,sale.quoteId)).code,'unknown');
  fire('playerEnterVehicle',p,v,0);
  const reopened=await host.open(p),q2=await host.quote(p,reopened.sessionId,'Regular',1000);
  assert.equal((await host.pay(p,reopened.sessionId,q2.quoteId)).code,'applied');
  assert.equal(await readCash(c,scope.owner,scope.characterId),'79');
  assert.equal((await host.recover(p,q2.quoteId)).code,'settled');
  host.dispose();assert.equal((await host.open(p)).code,'denied');assert.ok(events.get('playerQuit').has(unrelated));
  assert.ok(removed.length>=6&&removed.every(([name])=>!name.includes(':')));
});
test('private native location is opt-in, never initializes or exposes registry-only/stored position',async t=>{
  const closed=await fixture(t),id=closed.getIdentity(closed.p),before=closed.queries;
  assert.equal(await closed.garage.readOwnedNativeLocation(closed.p,id,closed.car.id),null);assert.equal(await closed.garage.withOwnedNativeLocation(closed.p,id,closed.car.id,'sultan',()=>{throw Error('not accepted');}),null);assert.equal(closed.queries,before);
  const f=await fixture(t,{nativeLocationAccepted:true,spawnInitially:false}),identity=f.getIdentity(f.p);
  assert.equal(await f.garage.readOwnedNativeLocation(f.p,identity,f.car.id),null);assert.equal(f.storeReads,0);assert.equal(f.queries,0);
  await f.call('spawn');f.outputs.length=0;
  const first=await f.garage.readOwnedNativeLocation(f.p,identity,f.car.id);
  assert.deepEqual(first,{position:{x:8,y:0,z:30},dimension:0});
  assert.ok(Object.isFrozen(first)&&Object.isFrozen(first.position));
  assert.equal(first.generation,undefined);assert.equal(first.vehicleId,undefined);
  // Not a driver/kiosk read; a remote parked owned car is observed in the same world only.
  f.vehicles.get(1).position={x:90,y:2,z:35};f.p.position={x:150,y:0,z:30};
  assert.deepEqual(await f.garage.readOwnedNativeLocation(f.p,identity,f.car.id),{position:{x:90,y:2,z:35},dimension:0});
  f.p.dimension=2;assert.equal(await f.garage.readOwnedNativeLocation(f.p,identity,f.car.id),null);
  f.p.dimension=0;f.vehicles.get(1).position={x:8,y:0,z:30};f.walk();f.advance(1001);await f.call('return');
  assert.equal(await f.garage.readOwnedNativeLocation(f.p,identity,f.car.id),null);
  assert.equal([...f.events.keys()].some(e=>/location|route/i.test(e)),false);
});
test('owner-scoped native location rejects foreign identity, invalid model/coordinate, recycled ID, contradictory samples and retired context',async t=>{
  const f=await fixture(t,{nativeLocationAccepted:true}),{garage,p,vehicles,car}=f,identity=f.getIdentity(p),v=vehicles.get(1);
  const read=(who=p,i=identity,id=car.id,...args)=>garage.readOwnedNativeLocation(who,i,id,...args);
  const n=f.queries;
  assert.equal(await read(f.stranger),null);assert.equal(await read(p,{...identity}),null);assert.equal(await read(p,identity,'999'),null);
  assert.equal(await read(p,identity,car.id,'forged'),null);assert.equal(f.queries,n);
  p.health=0;assert.equal(await read(),null);p.health=100;
  v.model=1;assert.equal(await read(),null);v.model=-123;
  v.position.x=Infinity;assert.equal(await read(),null);v.position.x=8;
  const originalPosition=v.position;let i=0;
  Object.defineProperty(v,'position',{configurable:true,get(){return {...originalPosition,x:8+(i++)};}});assert.equal(await read(),null);
  Object.defineProperty(v,'position',{configurable:true,writable:true,value:originalPosition});
  vehicles.set(1,{...v});assert.equal(await read(),null);vehicles.set(1,v);
  f.select(Object.freeze({owner:'alice',characterId:f.alt.id}));assert.equal(await read(p,f.getIdentity(p)),null);f.select(identity);
  assert.ok(await read());f.events.get('playerQuit')(p);assert.equal(await read(),null);
});
test('native location discards changed selection/dimension or recycled generation during SQL; SQL ownership is authoritative',async t=>{
  const f=await fixture(t,{nativeLocationAccepted:true}),{garage,p,car}=f,identity=f.getIdentity(p);
  const read=()=>garage.readOwnedNativeLocation(p,identity,car.id);
  f.onRead(async()=>{f.onRead(null);f.select(Object.freeze({...identity}));});assert.equal(await read(),null);f.select(identity);
  f.onRead(async()=>{f.onRead(null);p.dimension=1;});assert.equal(await read(),null);p.dimension=0;
  f.onRead(async()=>{f.onRead(null);f.walk();f.advance(1001);await f.call('return');f.advance(1001);await f.call('spawn');});
  assert.equal(await read(),null);assert.ok(await read());
  // Direct isolated fixture ownership alteration simulates a stale native registry,
  // not an implemented sale/transfer. SQL scope must deny the historical owner.
  await f.c.query('UPDATE regal_owned_vehicles SET model_key=$1 WHERE id=$2',['futo',car.id]);assert.equal(await read(),null);
  await f.c.query('UPDATE regal_owned_vehicles SET model_key=$1 WHERE id=$2',['sultan',car.id]);assert.ok(await read());
  await f.c.query('UPDATE regal_owned_vehicles SET character_id=$1 WHERE id=$2',[f.alt.id,car.id]);
  assert.equal(await read(),null);
});
test('native location is bounded, rejects pending/expired/backwards reads, returns newest same-generation point',async t=>{
  const f=await fixture(t,{nativeLocationAccepted:true}),identity=f.getIdentity(f.p),v=f.vehicles.get(1);
  const read=()=>f.garage.readOwnedNativeLocation(f.p,identity,f.car.id);
  let release,entered;
  const barrier=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
  f.onRead(async()=>{f.onRead(null);entered();await barrier;});
  const pending=read();await started;
  const before=f.queries;assert.equal(await read(),null);assert.equal(f.queries,before);
  f.advance(8000);release();assert.equal(await pending,null);
  f.onRead(()=>{f.onRead(null);f.advance(-1);});assert.equal(await read(),null);
  f.onRead(()=>{f.onRead(null);v.position={x:12,y:3,z:40};});
  assert.deepEqual(await read(),{position:{x:12,y:3,z:40},dimension:0});
});
test('private owned route uses actual garage location proof and exact local native waypoint acknowledgement; no stale completion',async t=>{
  const {createOwnedVehicleRoute}=require('../packages/rp/vehicles/owned-route');
  const {createWaypointConfirmer}=require('../client_packages/regal/garage/waypoint');
  const f=await fixture(t,{nativeLocationAccepted:true}),{p,garage,car,vehicles}=f,identity=f.getIdentity(p),v=vehicles.get(1);
  v.engine=false;v.velocity={x:0,y:0,z:0};
  const lease={},observed=new WeakMap();let allow=true,sets=0,waypoint=null,afterSet=null,retainedGuard=null;
  const newRow=()=>{const r=Object.freeze({});observed.set(r,{vehicleId:car.id,model:'sultan',lease});return r;};
  const ui={setNewWaypoint(x,y){sets++;waypoint={x,y,z:0};},isWaypointActive:()=>!!waypoint,getWaypointBlipEnumId:()=>77,getFirstBlipInfoId:()=>12,getBlipInfoIdCoord:()=>waypoint};
  const place=createWaypointConfirmer({ui,nativeWaypointAccepted:true,getDimension:()=>p.dimension});
  const host=createOwnedVehicleRoute({garage,getIdentity:f.getIdentity,canUseRoute:()=>allow,nativeWaypointAccepted:true,now:f.now,
    resolveObservedRow:(player,i,row)=>player===p&&i===identity?observed.get(row):null,
    placeWaypoint:async(player,attempt,point,guard)=>{assert.equal(player,p);assert.deepEqual(point.position,{...v.position});retainedGuard=guard;
      const proof=place(attempt,point,guard);if(afterSet)await afterSet();return proof;}});
  v.position={x:200.5,y:35.25,z:42};assert.equal(await host.request(p,{}).then(r=>r.code),'denied');assert.equal(sets,0);
  const row=newRow();assert.deepEqual(await host.request(p,row),{code:'routed'});assert.deepEqual(waypoint,{x:200.5,y:35.25,z:0});
  assert.equal(retainedGuard(),false);assert.equal((await host.request(p,row)).code,'denied');assert.equal(sets,1);
  // Host must not authorize a stale model even when vehicle ID is real.
  const wrong=newRow();observed.set(wrong,{vehicleId:car.id,model:'futo',lease});assert.equal((await host.request(p,wrong)).code,'unavailable');assert.equal(sets,1);
  // Point changes while actual ownership SQL awaits: latest same-generation point is used.
  f.onRead(()=>{f.onRead(null);v.position={x:202,y:36,z:42};});
  assert.equal((await host.request(p,newRow())).code,'routed');assert.deepEqual(waypoint,{x:202,y:36,z:0});assert.equal(sets,2);
  // A positive local acknowledgment is not enough if target moved after setter.
  afterSet=async()=>{v.position.x+=1;assert.equal(retainedGuard(),false);v.position.x-=1;assert.equal(retainedGuard(),false);};
  const stale=newRow();assert.equal((await host.request(p,stale)).code,'unknown');assert.equal(sets,3);
  assert.equal((await host.request(p,stale)).code,'denied');assert.equal(sets,3);
  // No positive completion on lost focus/actual selected lease after setter.
  afterSet=async()=>{allow=false;};
  assert.equal((await host.request(p,newRow())).code,'unknown');assert.equal(sets,4);allow=true;afterSet=null;
  // Native generation recycled during SQL never reaches callback.
  v.position={x:8,y:0,z:30};f.walk();
  f.onRead(async()=>{f.onRead(null);f.advance(1001);await f.call('return');f.advance(1001);await f.call('spawn');});
  assert.equal((await host.request(p,newRow())).code,'unavailable');assert.equal(sets,4);
  assert.equal([...f.events.keys()].some(e=>/route|waypoint/i.test(e)),false);
});


test('garage rejects replaced selected generation during actual ownership SQL',async t=>{
  const f=await fixture(t,{spawnInitially:false});
  f.onRead(()=>{f.onRead(null);f.select(Object.freeze({...f.getIdentity(f.p)}));});
  await f.call('spawn');assert.equal(f.vehicles.size,0);assert.deepEqual(f.outputs,[]);
});
test('garage rejects recycled native player after ownership SQL despite same context',async t=>{
  const f=await fixture(t,{spawnInitially:false});
  f.onRead(()=>{f.onRead(null);f.players.set(f.p.id,{...f.p});});
  await f.call('spawn');assert.equal(f.vehicles.size,0);assert.deepEqual(f.outputs,[]);
});
test('garage call getter cannot send a stale scoped receipt after native ID replacement',async t=>{
  const f=await fixture(t,{spawnInitially:false});let emitted=0;
  Object.defineProperty(f.p,'call',{configurable:true,get(){f.players.set(f.p.id,{id:f.p.id});return ()=>{emitted++;};}});
  await f.call('spawn');assert.equal(emitted,0);
});
test('garage rechecks clearance after the native player-range getter moves a vehicle into the bay',async t=>{
  const f=await fixture(t,{spawnInitially:false});const obstacle={id:9,dimension:0,position:{x:50,y:0,z:30}};f.vehicles.set(9,obstacle);
  const range=f.mp.players.forEachInRange;f.mp.players.forEachInRange=(...args)=>{obstacle.position.x=8;return range(...args);};
  await f.call('spawn');assert.equal(f.vehicles.has(1),false);
});
test('garage never calls a destroy getter result when native vehicle ID was recycled by that getter',async t=>{
  const f=await fixture(t);const v=f.vehicles.get(1),replacement={...v};let destroyed=0;
  Object.defineProperty(v,'destroy',{configurable:true,get(){f.vehicles.set(1,replacement);return ()=>{destroyed++;f.vehicles.delete(1);};}});
  f.advance(1001);await f.call('return');assert.equal(destroyed,0);assert.equal(f.vehicles.get(1),replacement);
});
test('garage refuses late owner revocation in native clearance before spawn',async t=>{
  const f=await fixture(t,{spawnInitially:false});const range=f.mp.players.forEachInRange;
  f.mp.players.forEachInRange=(...args)=>{f.select(Object.freeze({...f.getIdentity(f.p)}));return range(...args);};
  await f.call('spawn');assert.equal(f.vehicles.size,0);assert.deepEqual(f.outputs,[]);
});
