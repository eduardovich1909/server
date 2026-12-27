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

const schoolSession=require('../packages/rp/driving-school/session');
const schoolConfig={bind:'127.0.0.1',announce:false};
const schoolEnv={REGAL_DRIVING_SCHOOL_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://regal_fixture@127.0.0.1:35432/regal_test'};
const schoolRoutes=f=>[
  {id:'school-b',category:'B',model:'blista',maxSeconds:90,bay:f.bay,points:[8,33,58].map(x=>({...f.point(x),dimension:3}))},
  {id:'school-a',category:'A',model:'faggio',maxSeconds:90,bay:{...f.bay,slot:f.point(13)},points:[13,38,63].map(x=>({...f.point(x),dimension:3}))}
];
test('school profile requires opt-in, private isolated config, both real category catalogs, no conflicting delivery or QA profile',()=>{
  const f=fixture(),env={...schoolEnv,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f))};
  assert.ok(schoolSession.options(env,schoolConfig));
  for(const [e,c] of [
    [{...env,REGAL_DRIVING_SCHOOL_ENABLED:'0'},schoolConfig],
    [{...env,REGAL_AUTH_ENABLED:'0'},schoolConfig],
    [{...env,REGAL_COURIER_ENABLED:'1'},schoolConfig],
    [{...env,REGAL_DELIVERY_OFFICE_ENABLED:'1'},schoolConfig],
    [{...env,REGAL_QA_DATABASE_URL:'other'},schoolConfig],
    [{...env,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f).slice(0,1))},schoolConfig],
    [{...env,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f).map(r=>({...r,model:'fake'})))},schoolConfig],
    [env,{...schoolConfig,announce:true}]
  ])assert.equal(schoolSession.options(e,c),null);
  const flags=require('../packages/rp/gameplay-flags.json');assert.equal(flags.REGAL_DRIVING_SCHOOL_ENABLED,false);
});
test('native temporary entry guard leaves unrelated/recycled entities alone, denies passengers or non-owner',()=>{
  const f=fixture(),p=f.player(),other=f.player('2'),fleet=f.create(),v=fleet.allocate(p,'school-b').vehicle;
  assert.equal(fleet.entryAllowed(p,v,0),true);
  assert.equal(fleet.entryAllowed(p,v,1),false);
  assert.equal(fleet.entryAllowed(other,v,0),false);
  assert.equal(fleet.entryAllowed(other,{},0),null);
  f.vehicles.set(v.id,{...v});assert.equal(fleet.entryAllowed(other,f.vehicles.get(v.id),0),null);
});
test('closed session guards DB initialization, cancels late request, publishes true native target and rejects unauthorized entrants',async()=>{
  const f=fixture(),p=f.player(),other=f.player('2'),events=new Map(),commands=new Map(),outputs=[];
  const settings=schoolSession.options({...schoolEnv,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f))},schoolConfig);
  f.mp.events={add:(k,v)=>events.set(k,v),addCommand:(k,v)=>commands.set(k,v)};
  p.call=(name,args)=>outputs.push({name,data:JSON.parse(args[0])});p.outputChatBox=()=>{};
  let timer,resolve,reads=0,time=1000,first=true;
  const store={connection:{query:async sql=>({rows:sql.startsWith('SELECT id')?[{id:'1'}]:[]})}};
  const getStore=()=>{reads++;return first?new Promise(r=>resolve=r):store;};
  const host=schoolSession.install(f.mp,{settings,getStore,getContext:f.options.getContext,now:()=>time,prepare:async()=>{},schedule:fn=>{timer=fn;}});
  assert.equal(commands.has('school'),false);const cmd=host.startExam;
  assert.equal(reads,0);p.position=f.point(100);await cmd(p,'B');assert.equal(reads,0);p.position=f.point(0);
  const pending=cmd(p,'B');await Promise.resolve();events.get('playerDeath')(p);first=false;resolve(store);await pending;
  assert.equal(f.vehicles.size,0);
  time+=1500;
  await cmd(p,'B');assert.equal(f.vehicles.size,1);
  const v=[...f.vehicles.values()][0];
  assert.ok(outputs.some(o=>o.data.code==='ready'&&o.data.point.x===8));
  let removed=0;other.vehicle=v;other.removeFromVehicle=()=>{removed++;other.vehicle=null;};
  events.get('playerEnterVehicle')(other,v,0);assert.equal(removed,1);
  const separate={};other.vehicle=separate;events.get('playerEnterVehicle')(other,v,0);assert.equal(removed,1);
  events.get('playerQuit')(p);await timer();assert.equal(f.vehicles.size,0);
});
test('boot does not load school while disabled and installs only after verified isolated auth profile',()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const source=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
  const f=fixture(),env={...schoolEnv,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f))};
  function boot(e,config){
    let installed=0,warnings=0,loaded=0;
    vm.runInNewContext(source,{process:{env:e},console:{warn:()=>warnings++},mp:{events:{add(){},addCommand(){}}},require:k=>{
      if(k==='fs')return {readFileSync:()=>JSON.stringify(config)};
      if(k==='path')return path;
      if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:()=>null})};
      if(k==='./accounts/store')return {loader:()=>({})};
      if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
      if(k==='./driving-school/session'){loaded++;return {options:schoolSession.options,install:(_mp,x)=>{assert.equal(x.settings.length,2);installed++;}};}
      throw Error('Unexpected boot path '+k);
    }});
    return {installed,warnings,loaded};
  }
  assert.deepEqual(boot({...env,REGAL_DRIVING_SCHOOL_ENABLED:'0'},schoolConfig),{installed:0,warnings:0,loaded:0});
  assert.deepEqual(boot(env,schoolConfig),{installed:1,warnings:0,loaded:1});
  assert.deepEqual(boot(env,{...schoolConfig,announce:true}),{installed:0,warnings:1,loaded:1});
});
test('closed trusted entry and independent timer deliver confirmed progress and actual category, with no duplicate payment or recycled route',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
  const {prepareLicenses,hasLicense}=require('../packages/rp/driving-school/licenses');
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareLicenses(c);
  const a=await new Store(c).create('acct','closed-school','Анна','Север');
  const f=fixture(),p=f.player(a.id),events=new Map(),commands=new Map(),outputs=[],chat=[];
  const settings=schoolSession.options({...schoolEnv,REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(schoolRoutes(f))},schoolConfig);
  f.mp.events={add:(k,v)=>events.set(k,v),addCommand:(k,v)=>commands.set(k,v)};
  p.call=(name,args)=>outputs.push(JSON.parse(args[0]));p.outputChatBox=s=>chat.push(s);
  let timer,time=1000;
  const host=schoolSession.install(f.mp,{settings,getStore:()=>({connection:c}),getContext:f.options.getContext,now:()=>time,schedule:fn=>{timer=fn;}});
  assert.equal(commands.has('school'),false);await host.startExam(p,'B');
  assert.equal(outputs.at(-1).code,'ready');
  // A new native spawn must cancel the allocated but unfinished exam.
  events.get('playerSpawn')?.(p);await timer();
  assert.equal(outputs.at(-1).code,'clear');assert.equal(f.vehicles.size,0);
  assert.equal(await hasLicense(c,'acct',a.id,'B'),false);
  time+=1001;outputs.length=0;chat.length=0;await host.startExam(p,'B');
  const v=[...f.vehicles.values()][0];
  assert.ok(v);assert.equal(outputs[0].code,'ready');
  p.vehicle=v;p.seat=0;p.position=f.point(8);v.occupants=[p];
  Object.assign(v,{velocity:{x:0,y:0,z:0},bodyHealth:1000,engineHealth:1000});
  await timer();assert.equal(outputs[outputs.length-1].code,'started');
  for(let x=13;x<=58;x+=5){
    time+=500;p.position=v.position=f.point(x);v.velocity.x=x===58?0:10;
    await Promise.all([timer(),timer()]);
  }
  assert.equal(await hasLicense(c,'acct',a.id,'B'),true);
  assert.equal(await hasLicense(c,'acct',a.id,'A'),false);
  assert.equal(outputs[outputs.length-1].code,'clear');
  assert.equal(chat.filter(s=>s.includes('экзамен сдан')).length,1);
  assert.ok(outputs.every((o,i)=>i===0||o.attempt===outputs[0].attempt&&o.seq>outputs[i-1].seq));
  p.vehicle=null;v.occupants=[];await timer();assert.equal(f.vehicles.size,0);
  events.get('playerQuit')(p);const fresh=f.player(a.id);fresh.outputChatBox=s=>chat.push(s);
  time+=1001;await host.startExam(fresh,'B');assert.equal(f.vehicles.size,0);
  assert.ok(chat.at(-1).includes('категория уже открыта'));
  assert.equal(await hasLicense(c,'acct',a.id,'B'),true);
});

test('native school denies previously persisted courier shift, trial job or construction shift before allocating any car',async t=>{
  const {createNativeSchool}=require('../packages/rp/driving-school/native');
  const {prepareLicenses}=require('../packages/rp/driving-school/licenses');
  const {prepareShifts,startShift,endShift}=require('../packages/rp/jobs/shifts');
  const {prepareCourier,startDelivery}=require('../packages/rp/jobs/courier');
  const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareLicenses(c);await prepareShifts(c);await prepareCourier(c);
  const {id}=await new Store(c).create('acct','school-persisted-work','Игорь','Савинов');
  const f=fixture(),p=f.player(id),fleet=f.create();
  const route={id:'school-b',category:'B',modelHash:123,maxSeconds:90,points:[8,33,58].map(x=>({...f.point(x),dimension:3}))};
  const school=createNativeSchool(c,{routes:[route],fleet,getContext:f.options.getContext});
  const shift={owner:'acct',characterId:id,shiftId:'a'.repeat(32),transport:'walk'};
  assert.equal((await startShift(c,shift)).code,'started');
  assert.equal((await school.request(p,'school-b')).code,'activeShift');
  assert.equal(f.counts().spawns,0);
  assert.equal((await endShift(c,shift)).code,'ended');
  const job={owner:'acct',characterId:id,jobId:'b'.repeat(32)};
  const trial={id:'fixture',pickup:{...f.point(0),dimension:3},dropoff:{...f.point(100),dimension:3},reward:'10',minSeconds:30,maxSeconds:120};
  assert.equal((await startDelivery(c,job,trial,()=>p)).code,'started');
  assert.equal((await school.request(p,'school-b')).code,'activeShift');
  assert.equal(f.counts().spawns,0);
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '121 seconds' WHERE job_id=$1",[job.jobId]);
  const D=require('../packages/rp/jobs/construction');
  await D.prepare(c);
  const build={owner:'acct',characterId:id,shiftId:'c'.repeat(32)};
  assert.equal((await D.startShift(c,build,{...f.point(0),dimension:3},()=>p)).code,'started');
  assert.equal((await school.request(p,'school-b')).code,'activeShift');
  assert.equal(f.counts().spawns,0);
  assert.equal((await D.endShift(c,build,()=>p)).code,'ended');
  assert.equal((await school.request(p,'school-b')).code,'ready');
  school.cancel(p);assert.equal(f.vehicles.size,0);
});

test('school instructor offer cannot start an exam after the same actor respawns',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
  const {prepareLicenses}=require('../packages/rp/driving-school/licenses');
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};
  await prepareLicenses(c);const {id}=await new Store(c).create('acct','instructor-spawn','Анна','Север');
  const f=fixture(),p=f.player(id),events=new Map(),out=[],starts=[];
  p.call=(n,args)=>out.push([n,...args]);f.mp.events={add:(n,fn)=>events.set(n,fn)};
  f.mp.peds={new:()=>({}),exists:()=>true};
  let now=1000;
  require('../packages/rp/driving-school/instructors').install(f.mp,{settings:schoolRoutes(f),getStore:()=>({connection:c}),getContext:f.options.getContext,startExam:(actor,category)=>starts.push([actor,category]),now:()=>now});
  await events.get('regal:school:officeOpen')(p,'first');assert.equal(JSON.parse(out.at(-1)[2]).status,'ready');
  events.get('playerSpawn')(p);
  await events.get('regal:school:officeStart')(p,'first','B');assert.deepEqual(starts,[]);
  now+=1001;await events.get('regal:school:officeOpen')(p,'fresh');await events.get('regal:school:officeStart')(p,'fresh','B');assert.deepEqual(starts,[[p,'B']]);
});
