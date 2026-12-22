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
  const actor={health:100,vehicle:null,dimension:3,position:{...bay.kiosk}};
  people.add(actor);
  const query=(entities)=>(pos,radius,dimension,fn)=>{
    for(const e of entities)if(e.dimension===dimension&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=radius)fn(e);
  };
  const mp={Vector3,joaat:model=>model==='blista'?123:0,
    players:{forEachInRange:query(people)},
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
