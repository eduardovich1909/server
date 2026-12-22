'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createTemporaryFleet}=require('../packages/rp/vehicles/temporary');

function fixture(){
  class Vector3{constructor(x,y,z){Object.assign(this,{x,y,z});}}
  const point=x=>({x,y:0,z:30});
  const bay={dimension:3,kiosk:point(0),slot:point(8),heading:90};
  const vehicles=new Map(), people=new Set(), contexts=new Map();
  let time=1000,id=0,spawns=0,destroys=0;
  const player=(characterId='1')=>{
    const p={health:100,vehicle:null,dimension:3,position:point(0)};
    people.add(p);contexts.set(p,{owner:'acct',characterId});return p;
  };
  const query=entities=>(pos,radius,dimension,fn)=>{
    for(const entity of entities)if(entity.dimension===dimension&&Math.hypot(pos.x-entity.position.x,pos.y-entity.position.y,pos.z-entity.position.z)<=radius)fn(entity);
  };
  const mp={Vector3,joaat:model=>({blista:123,faggio:456})[model]||0,
    players:{forEachInRange:query(people)},vehicles:{
      exists:e=>vehicles.get(e.id)===e,at:i=>vehicles.get(i),
      new:(model,position,{dimension,heading})=>{
        spawns++;const v={id:++id,model,position,dimension,heading,occupants:[],
          getOccupants(){return this.occupants;},
          getOccupant(seat){return this.occupants[seat]||null;},
          destroy(){destroys++;vehicles.delete(this.id);}};
        vehicles.set(v.id,v);return v;
      },
      forEachInRange:(...args)=>query(vehicles.values())(...args)
    }};
  const catalog=[{id:'school-b',model:'blista',bay,maxSeconds:120},{id:'delivery-a',model:'faggio',bay,maxSeconds:60}];
  const options={catalog,getContext:p=>contexts.get(p),now:()=>time,limit:2};
  return {create:()=>createTemporaryFleet(mp,options),mp,vehicles,people,contexts,player,point,bay,catalog,options,clock:ms=>{time+=ms;},counts:()=>({spawns,destroys})};
}
test('temporary fleet freezes trusted catalog, requires nearby live owner and obstructed bays fail closed',()=>{
  const f=fixture(),p=f.player(),fleet=f.create();
  f.bay.slot.x=2000;
  assert.equal(fleet.allocate(p,'unknown').code,'denied');
  p.dimension=0;assert.equal(fleet.allocate(p,'school-b').code,'denied');p.dimension=3;
  p.health=0;assert.equal(fleet.allocate(p,'school-b').code,'denied');p.health=100;
  const blocker=f.player('2');blocker.position=f.point(8);
  assert.equal(fleet.allocate(p,'school-b').code,'unavailable');
  blocker.position=f.point(0);
  const a=fleet.allocate(p,'school-b');assert.equal(a.code,'spawned');
  assert.equal(a.vehicle.position.x,8);assert.equal(a.vehicle.model,123);
  assert.equal(fleet.owns(p,a.vehicle,'school-b'),true);
  assert.equal(fleet.owns(blocker,a.vehicle,'school-b'),false);
  assert.equal(fleet.owns(p,a.vehicle,'delivery-a'),false);
  assert.equal(fleet.allocate(p,'delivery-a').code,'busy');
  const clone=f.player('1');assert.equal(fleet.allocate(clone,'school-b').code,'busy');assert.equal(fleet.owns(clone,a.vehicle,'school-b'),false);
  assert.equal(f.counts().spawns,1);
});
test('manual return requires current session, owner near kiosk and exact empty vehicle in original bay',()=>{
  const f=fixture(),p=f.player(),fleet=f.create(),v=fleet.allocate(p,'school-b').vehicle;
  assert.equal(fleet.returnVehicle(f.player('2'),'school-b').code,'denied');
  v.occupants=[{}];assert.equal(fleet.returnVehicle(p,'school-b').code,'unavailable');v.occupants=[];
  p.position=f.point(100);assert.equal(fleet.returnVehicle(p,'school-b').code,'denied');p.position=f.point(0);
  v.position=f.point(100);assert.equal(fleet.returnVehicle(p,'school-b').code,'unavailable');v.position=f.point(8);
  assert.equal(fleet.returnVehicle(p,'delivery-a').code,'denied');
  assert.equal(fleet.returnVehicle(p,'school-b').code,'returned');assert.equal(f.vehicles.size,0);
  assert.equal(fleet.allocate(p,'delivery-a').code,'spawned');
});
test('revoke immediately removes authority, waits for empty vehicle, then permits same character reconnect',()=>{
  const f=fixture(),p=f.player(),fleet=f.create(),v=fleet.allocate(p,'school-b').vehicle;
  v.position=f.point(50);v.occupants=[p];p.vehicle=v;
  f.contexts.delete(p);
  fleet.revoke(p);assert.equal(fleet.owns(p,v,'school-b'),false);
  const q=f.player('1');assert.equal(fleet.allocate(q,'school-b').code,'busy');
  fleet.sweep();assert.equal(f.vehicles.size,1);
  v.occupants=[];p.vehicle=null;fleet.sweep();assert.equal(f.vehicles.size,0);
  assert.equal(fleet.allocate(q,'school-b').code,'spawned');
});
test('expiration, context loss, death, changed dimension/model immediately invalidate claim; sweep cleans only original entity',()=>{
  for(const reason of ['expiry','identity','death','dimension','model','recycled']){
    const f=fixture(),p=f.player(),fleet=f.create(),v=fleet.allocate(p,'school-b').vehicle;
    if(reason==='expiry')f.clock(120000);
    if(reason==='identity')f.contexts.set(p,{owner:'acct',characterId:'2'});
    if(reason==='death')p.health=0;
    if(reason==='dimension')p.dimension=4;
    if(reason==='model')v.model=999;
    if(reason==='recycled')f.vehicles.set(v.id,{...v});
    assert.equal(fleet.owns(p,v,'school-b'),false,reason);
    fleet.sweep();assert.equal(f.vehicles.size,reason==='recycled'?1:0,reason);
    assert.equal(f.counts().destroys,reason==='recycled'?0:1,reason);
  }
});
test('unknown creation quarantines character and consumes bounded capacity; failed removal never authorizes or replaces the old car',()=>{
  const f=fixture(),p=f.player(),fleet=f.create(),create=f.mp.vehicles.new;
  f.mp.vehicles.new=()=>{throw Error('uncertain');};
  assert.equal(fleet.allocate(p,'school-b').code,'unavailable');fleet.sweep();
  f.mp.vehicles.new=create;
  assert.equal(fleet.allocate(f.player('1'),'school-b').code,'busy');
  const q=f.player('2'),v=fleet.allocate(q,'delivery-a').vehicle;v.position=f.point(60);
  v.destroy=()=>{};
  fleet.revoke(q);fleet.sweep();assert.equal(fleet.owns(q,v,'delivery-a'),false);
  assert.equal(fleet.allocate(f.player('3'),'school-b').code,'capacity');
  f.vehicles.delete(v.id);fleet.sweep();
  assert.equal(fleet.allocate(f.player('3'),'school-b').code,'spawned');
});
test('invalid catalog rejected before any native creation',()=>{
  const f=fixture();
  for(const entry of [{...f.catalog[0],model:'bad'},{...f.catalog[0],maxSeconds:0},{...f.catalog[0],bay:{...f.bay,heading:400}}]){
    assert.throws(()=>createTemporaryFleet(f.mp,{...f.options,catalog:[entry]}));
  }
  assert.equal(f.counts().spawns,0);
});
module.exports={fixture};

test('school issues a real assigned car, completes an observed exam and leaves an occupied vehicle retired until exit', async t=>{
  const {createNativeSchool}=require('../packages/rp/driving-school/native');
  const {prepareLicenses,hasLicense}=require('../packages/rp/driving-school/licenses');
  const {PGlite}=require('@electric-sql/pglite');
  const {Store}=require('../packages/rp/characters/store');
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareLicenses(c);
  const a=await new Store(c).create('acct','native-school','Игорь','Савинов');
  const f=fixture(),p=f.player(a.id),fleet=f.create();
  const route={id:'school-b',category:'B',modelHash:123,maxSeconds:90,
    points:[8,33,58].map(x=>({...f.point(x),dimension:3}))};
  let time=1000;
  const school=createNativeSchool(c,{routes:[route],fleet,getContext:f.options.getContext,now:()=>time});
  assert.equal((await school.request(p,'not-school')).code,'denied');
  assert.equal((await school.request(p,'school-b')).code,'ready');
  assert.equal((await school.request(p,'school-b')).code,'busy');
  const v=[...f.vehicles.values()][0];
  assert.equal(await hasLicense(c,'acct',a.id,'B'),false);
  await school.tick(); // no driver, no progress
  p.vehicle=v;p.seat=0;p.position=f.point(8);v.occupants=[p];
  Object.assign(v,{velocity:{x:0,y:0,z:0},bodyHealth:1000,engineHealth:1000});
  assert.equal((await school.tick())[0].result.code,'started');
  let result;
  for(let x=13;x<=58;x+=5){
    time+=500;f.clock(500);p.position=v.position=f.point(x);
    v.velocity.x=x===58?0:10;result=(await school.tick())[0].result;
  }
  assert.equal(result.code,'passed');assert.equal(await hasLicense(c,'acct',a.id,'B'),true);
  assert.equal(fleet.owns(p,v,'school-b'),false);assert.equal(f.vehicles.size,1);
  p.vehicle=null;v.occupants=[];await school.tick();assert.equal(f.vehicles.size,0);
  p.position=f.point(0);
  assert.equal((await school.request(p,'school-b')).code,'already_licensed');
});
test('revoking an old assignment must not retire a replacement for a different service',()=>{
  const f=fixture(),p=f.player(),fleet=f.create(),old=fleet.allocate(p,'school-b').vehicle;
  fleet.revoke(p,old,'school-b');const next=fleet.allocate(p,'delivery-a').vehicle;
  fleet.revoke(p,old,'school-b');assert.equal(fleet.owns(p,next,'delivery-a'),true);
});
test('school request cannot issue vehicle after cancellation while owner lookup is pending; timeout and wrong driver retire without rights',async()=>{
  const {createNativeSchool}=require('../packages/rp/driving-school/native');
  const f=fixture(),p=f.player(),fleet=f.create();
  let resolve,time=1000,delay=true;
  const c={query:sql=>sql.startsWith('SELECT id')?(delay?new Promise(r=>resolve=r):Promise.resolve({rows:[{id:'1'}]})):Promise.resolve({rows:[]})};
  const route={id:'school-b',category:'B',modelHash:123,maxSeconds:90,points:[8,33,58].map(x=>({...f.point(x),dimension:3}))};
  const school=createNativeSchool(c,{routes:[route],fleet,getContext:f.options.getContext,now:()=>time});
  const pending=school.request(p,'school-b');school.cancel(p);resolve({rows:[{id:'1'}]});
  assert.equal((await pending).code,'denied');assert.equal(f.vehicles.size,0);
  delay=false;assert.equal((await school.request(p,'school-b')).code,'ready');
  time+=60001;const timed=(await school.tick())[0].result;
  assert.equal(timed.code,'failed');assert.equal(f.vehicles.size,0);
  time+=1;assert.equal((await school.request(p,'school-b')).code,'ready');
  const v=[...f.vehicles.values()][0];p.vehicle=v;p.seat=1;
  assert.equal((await school.tick())[0].result.code,'failed');assert.equal(f.vehicles.size,0);
});
