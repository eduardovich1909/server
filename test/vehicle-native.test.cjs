'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createNativeAdapter}=require('../packages/rp/vehicles/native');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');

function fixture(){
  class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z});}}
  const bay={dimension:3,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90};
  const vehicles=new Map(), people=new Set();
  const calls={spawn:0,destroy:0};
  const actor={id:1,health:100,vehicle:null,dimension:3,position:{...bay.kiosk}};
  people.add(actor);
  const query=(entities)=>(pos,radius,dimension,fn)=>{
    for(const e of entities)if(e.dimension===dimension&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=radius)fn(e);
  };
  const mp={Vector3,joaat:model=>model==='blista'?123:0,
    players:{at:id=>id===actor.id?actor:null,exists:x=>x===actor||x===actor.id,forEachInRange:query(people)},
    vehicles:{
      exists:e=>vehicles.get(e.id)===e,
      at:i=>vehicles.get(i),
      new:(model,position,{dimension,heading})=>{
        calls.spawn++;
        const entity={id:1,model,position,dimension,heading,occupants:[],
          getOccupants(){return this.occupants;},
          destroy(){calls.destroy++;vehicles.delete(this.id);}};
        vehicles.set(entity.id,entity);
        return entity;
      },
      forEachInRange:(...args)=>query(vehicles.values())(...args)
    }};
  const session={}, p={session,owner:'acct',characterId:'1',id:'1'};
  const valid=c=>c.session===session&&c.owner==='acct'&&c.characterId==='1';
  const adapter=createNativeAdapter(mp,{bay,resolvePlayer:c=>valid(c)?actor:null});
  const data={id:'1',model:'blista',label:'Blista'};
  return {adapter,actor,p,vehicles,people,calls,mp,data,bay};
}

test('spawns native vehicle only beside configured kiosk; freezes trusted position and heading',async()=>{
  const {adapter,actor,p,vehicles,calls,data,bay}=fixture();
  bay.slot.x=2000;
  actor.dimension=0;
  assert.equal(adapter.spawn(data,p),null);
  actor.dimension=3;actor.position.z+=6;
  assert.equal(adapter.spawn(data,p),null);
  actor.position.z=30;
  assert.equal(adapter.spawn(data,{...p,session:{}}),null);
  assert.equal(calls.spawn,0);
  const handle=adapter.spawn(data,{...p,position:{x:-999,y:0,z:0},dimension:0});
  assert.ok(handle);
  assert.deepEqual({...vehicles.get(1).position},{x:8,y:0,z:30});
  assert.equal(vehicles.get(1).heading,90);
  assert.equal(vehicles.get(1).dimension,3);
  assert.equal(calls.spawn,1);
});

test('refuses spawn into a bay occupied by a player or existing vehicle',()=>{
  const {adapter,people,vehicles,p,data,calls}=fixture();
  const other={dimension:3,position:{x:8,y:0,z:30}};
  people.add(other);
  assert.equal(adapter.spawn(data,p),null);
  people.delete(other);
  vehicles.set(9,{...other,id:9});
  assert.equal(adapter.spawn(data,p),null);
  vehicles.get(9).dimension=4;
  assert.ok(adapter.spawn(data,p));
  assert.equal(calls.spawn,1);
});

test('return needs the same live entity in the bay, empty, with the owner on foot',()=>{
  const {adapter,actor,vehicles,p,data,calls}=fixture();
  const handle=adapter.spawn(data,p), car=vehicles.get(1);
  car.occupants=[{}];
  assert.equal(adapter.destroy(handle,p),false);
  car.occupants=[];car.position.x=30;
  assert.equal(adapter.destroy(handle,p),false);
  car.position.x=8;car.dimension=1;
  assert.equal(adapter.destroy(handle,p),false);
  car.dimension=3;actor.vehicle={};
  assert.equal(adapter.destroy(handle,p),false);
  actor.vehicle=null;
  assert.equal(adapter.destroy({},p),false);
  assert.equal(adapter.destroy(handle,{...p,owner:'other'}),false);
  assert.equal(calls.destroy,0);
  assert.equal(adapter.destroy(handle,p),true);
  assert.equal(vehicles.size,0);
  assert.equal(calls.destroy,1);
});

test('does not destroy a replacement with a recycled ID or report success for ambiguous native deletion',()=>{
  const {adapter,vehicles,p,data,calls}=fixture();
  const handle=adapter.spawn(data,p), original=vehicles.get(1);
  original.destroy=()=>{};
  assert.equal(adapter.destroy(handle,p),false);
  assert.equal(vehicles.get(1),original);
  vehicles.set(1,{...original});
  assert.equal(adapter.destroy(handle,p),true);
  assert.equal(vehicles.size,1);
  assert.notEqual(vehicles.get(1),original);
  assert.equal(calls.destroy,0);
});

test('lifecycle and native adapter prevent duplicate creation on session retry and release on a confirmed return',async()=>{
  const {adapter,p,actor,calls,data}=fixture();
  const service=createLifecycle({query:async()=>({rows:[data]})},{
    ...adapter,isCurrent:q=>q.session===p.session
  });
  const a=await Promise.all([service.spawn(p),service.spawn(p)]);
  assert.deepEqual(a.map(r=>r.code).sort(),['busy','spawned']);
  assert.equal(calls.spawn,1);
  actor.position.x=100;
  assert.deepEqual(await service.returnVehicle(p),{code:'unavailable'});
  actor.position.x=0;
  assert.deepEqual(await service.returnVehicle(p),{code:'returned'});
  assert.equal(calls.destroy,1);
});

test('private actual garage route denies moving or engine-on native cars even when coordinates are unchanged',async()=>{
 const {mp,actor,vehicles,bay}=fixture(),identity={owner:'acct',characterId:'1'},events=new Map();
 mp.events={add:(n,f)=>events.set(n,f)};actor.call=()=>{};const queries=[];
 const garage=require('../packages/rp/vehicles/session').install(mp,{bay,getContext:()=>identity,getIdentity:()=>identity,nativeLocationAccepted:true,now:()=>1000,locationNow:()=>1000,prepare:async()=>{},getStore:async()=>({connection:{query:async(sql,args)=>{queries.push([sql,args]);return {rows:[{id:'1',model:'blista',label:'Blista'}]};}}})});
 await events.get('regal:garage:spawn')(actor,'spawn','1');const v=vehicles.get(1);assert.ok(v);let applied=0;
 const read=()=>garage.withOwnedNativeLocation(actor,identity,'1','blista',(_point,guard)=>{applied++;return guard();});
 v.engine=true;v.velocity={x:0,y:0,z:0};assert.equal(await read(),null);
 assert.deepEqual(await garage.readOwnedNativeLocation(actor,identity,'1'),{position:{x:8,y:0,z:30},dimension:3});
 v.engine=false;v.velocity={x:0.01,y:0,z:0};assert.equal(await read(),null);
 v.velocity={x:0,y:0,z:NaN};assert.equal(await read(),null);
 v.velocity={x:0,y:0,z:0};delete v.engine;assert.equal(await read(),null);v.engine=false;
 delete v.velocity;assert.equal(await read(),null);assert.equal(applied,0);
 v.engine=false;v.velocity={x:0,y:0,z:0};assert.equal(await read(),true);assert.equal(applied,1);
});

test('private route rechecks actual native stop at waypoint and reply, never returns stale confirmation',async()=>{
 const {mp,actor,vehicles,bay}=fixture(),identity={owner:'acct',characterId:'1'},events=new Map();
 mp.events={add:(n,f)=>events.set(n,f)};actor.call=()=>{};
 const garage=require('../packages/rp/vehicles/session').install(mp,{bay,getContext:()=>identity,getIdentity:()=>identity,nativeLocationAccepted:true,now:()=>1000,locationNow:()=>1000,prepare:async()=>{},getStore:async()=>({connection:{query:async()=>({rows:[{id:'1',model:'blista',label:'Blista'}]})}})});
 await events.get('regal:garage:spawn')(actor,'spawn','1');const v=vehicles.get(1);v.engine=false;v.velocity={x:0,y:0,z:0};
 const lease={},create=require('../packages/rp/vehicles/owned-route').createOwnedVehicleRoute;let calls=0,checks=[];
 let afterProof=false;const row={};const route=create({garage,getIdentity:()=>identity,resolveObservedRow:()=>({vehicleId:'1',model:'blista',lease}),canUseRoute:()=>true,nativeWaypointAccepted:true,now:()=>1000,
  placeWaypoint:async(_p,attempt,point,guard)=>{checks.push(guard());calls++;if(afterProof){v.engine=true;return {kind:'confirmed',attempt,x:point.position.x,y:point.position.y,dimension:point.dimension};}v.velocity={x:0,y:0,z:1};checks.push(guard());v.velocity={x:0,y:0,z:0};checks.push(guard());return {kind:'confirmed',attempt,x:point.position.x,y:point.position.y,dimension:point.dimension};}});
 assert.equal((await route.request(actor,row)).code,'unknown');assert.deepEqual(checks,[true,false,false]);assert.equal(calls,1);assert.equal((await route.request(actor,row)).code,'denied');assert.equal(calls,1);
 afterProof=true;assert.equal((await route.request(actor,{})).code,'unknown');assert.equal(calls,2);
});


test('route cannot borrow generic location proof from an adapter without stopped getter',async()=>{
 const {mp,actor,vehicles,bay,adapter}=fixture(),identity={owner:'acct',characterId:'1'},events=new Map();
 mp.events={add:(n,f)=>events.set(n,f)};actor.call=()=>{};
 const garage=require('../packages/rp/vehicles/session').install(mp,{bay,getContext:()=>identity,getIdentity:()=>identity,nativeLocationAccepted:true,now:()=>1000,locationNow:()=>1000,prepare:async()=>{},getStore:async()=>({connection:{query:async()=>({rows:[{id:'1',model:'blista',label:'Blista'}]})}}),createAdapter:(m,options)=>{const a=createNativeAdapter(m,options);delete a.readOwnedStoppedLocation;return a;}});
 await events.get('regal:garage:spawn')(actor,'spawn','1');assert.ok(vehicles.get(1));
 assert.deepEqual(await garage.readOwnedNativeLocation(actor,identity,'1'),{position:{x:8,y:0,z:30},dimension:3});
 let applied=0;assert.equal(await garage.withOwnedNativeLocation(actor,identity,'1','blista',()=>{applied++;return true;}),null);assert.equal(applied,0);
});

test('refuel driver rejects a late engine or movement transition despite unchanged coordinates',()=>{
  for(const change of [car=>{car.engine=true;},car=>{car.velocity={x:0,y:0,z:1};}]){
    const {adapter,actor,p,vehicles,data}=fixture();
    const handle=adapter.spawn(data,p),car=vehicles.get(1);
    actor.vehicle=car;actor.seat=0;actor.position={...car.position};
    car.engine=false;car.velocity={x:0,y:0,z:0};
    car.getOccupant=()=>actor;
    assert.deepEqual(adapter.readRefuelDriver(handle,p,actor),{position:{x:8,y:0,z:30},dimension:3});
    let reads=0;
    car.getOccupant=()=>{if(++reads===6)change(car);return actor;};
    assert.equal(adapter.readRefuelDriver(handle,p,actor),null);
  }
});

test('refuel driver rejects late position/dimension changes and contradictory stop getters',()=>{
  for(const change of [car=>{car.position={...car.position,x:9};},car=>{car.dimension=4;}]){
    const {adapter,actor,p,vehicles,data}=fixture();
    const handle=adapter.spawn(data,p),car=vehicles.get(1);
    actor.vehicle=car;actor.seat=0;actor.position={...car.position};
    car.engine=false;car.velocity={x:0,y:0,z:0};
    let reads=0;
    car.getOccupant=()=>{if(++reads===6)change(car);return actor;};
    assert.equal(adapter.readRefuelDriver(handle,p,actor),null);
  }
  const {adapter,actor,p,vehicles,data}=fixture();
  const handle=adapter.spawn(data,p),car=vehicles.get(1);
  actor.vehicle=car;actor.seat=0;actor.position={...car.position};car.getOccupant=()=>actor;
  car.velocity={x:0,y:0,z:0};
  Object.defineProperty(car,'engine',{get(){car.velocity={x:0,y:0,z:1};return false;}});
  assert.equal(adapter.readRefuelDriver(handle,p,actor),null);
});

test('refuel driver rechecks exact ownership observations following a stop getter',()=>{
  for(const change of [
    (_car,actor)=>{actor.vehicle=null;},
    (_car,actor)=>{actor.seat=1;},
    (car)=>{car.model=456;},
    (car,_actor,vehicles)=>{vehicles.set(car.id,{...car});}
  ]){
    const {adapter,actor,p,vehicles,data}=fixture();
    const handle=adapter.spawn(data,p),car=vehicles.get(1);
    actor.vehicle=car;actor.seat=0;actor.position={...car.position};car.getOccupant=()=>actor;
    car.velocity={x:0,y:0,z:0};
    let reads=0;
    Object.defineProperty(car,'engine',{get(){if(++reads===3)change(car,actor,vehicles);return false;}});
    assert.equal(adapter.readRefuelDriver(handle,p,actor),null);
  }
});
