'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {readProgression,rankForXp,normalizeThresholds,DEFAULT_THRESHOLDS}=require('../packages/rp/jobs/progression');
const {prepareParcels,startParcel,finishParcel}=require('../packages/rp/jobs/parcels');
const {startShift,endShift,activeShift,startVehicleShift,endVehicleShift}=require('../packages/rp/jobs/shifts');
const {prepareLicenses,createExamRegistry}=require('../packages/rp/driving-school/licenses');
const point=x=>({x,y:0,z:30,dimension:0});
const at=x=>()=>({health:100,position:point(x),dimension:0});
const route={id:'fixture',pickup:point(0),dropoff:point(100),reward:'125',xp:5,minSeconds:30,maxSeconds:900};
const thresholds={courier:5,senior:10,forwarder:15};
const token=k=>k.repeat(32);
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareParcels(c);
  const a=(await new Store(c).create('alice','progress-a','Анна','Север')).id;
  const b=(await new Store(c).create('bob','progress-b','Игорь','Савинов')).id;
  const input=(key,transport='walk',owner='alice',id=a)=>({owner,characterId:id,shiftId:token(key),transport});
  return {c,a,b,input};
}
async function paid(c,input,key){
  const o={...input,jobId:token(key)};assert.equal((await startParcel(c,o,route,at(0))).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);
  assert.equal((await finishParcel(c,o,at(100))).code,'paid');assert.equal((await finishParcel(c,o,()=>null)).code,'replayed');
}
async function earnLicense(c,id,category){
  await prepareLicenses(c);
  let tick=1000;
  const cfg={id:'exam-'+category.toLowerCase(),category,modelHash:123,maxSeconds:90,points:[point(0),point(25),point(50)]};
  const p={health:100,position:point(0),dimension:0,seat:0},v={model:123,position:p.position,dimension:0,velocity:{x:0,y:0,z:0},bodyHealth:1000,engineHealth:1000,getOccupant:()=>p};p.vehicle=v;
  const exams=createExamRegistry(c,{routes:[cfg],getContext:()=>({owner:'alice',characterId:id}),ownsExamVehicle:(a,b)=>a===p&&b===v,now:()=>tick});
  assert.equal((await exams.begin(p,v,cfg.id)).code,'started');
  let r;for(let x=5;x<=50;x+=5){tick+=500;p.position=v.position=point(x);v.velocity.x=x===50?0:10;r=await exams.pulse(p);}
  assert.equal(r.code,'passed');
}
test('rank thresholds are strict configurable and precise for all four ranks including very large XP',()=>{
  assert.deepEqual(normalizeThresholds(thresholds),thresholds);
  for(const x of [{courier:0,senior:1,forwarder:2},{courier:5,senior:5,forwarder:7},{courier:'5',senior:10,forwarder:15}])assert.equal(normalizeThresholds(x),null);
  for(const [xp,id] of [['0','trainee'],['4','trainee'],['5','courier'],['10','senior'],['15','forwarder'],['999999999999999999999999','forwarder']])assert.equal(rankForXp(xp,thresholds).id,id);
  assert.equal(rankForXp('1.5',thresholds),null);assert.ok(DEFAULT_THRESHOLDS.forwarder>DEFAULT_THRESHOLDS.senior);
});
test('owner-scoped rank uses exactly once paid professional XP, absent school table does not grant transport',async t=>{
  const {c,a,b,input}=await fixture(t);
  assert.equal(await readProgression(c,'bob',a,thresholds),null);
  let p=await readProgression(c,'alice',a,thresholds);assert.equal(p.rank.id,'trainee');assert.equal(p.scooter,false);assert.equal(p.van,false);assert.equal(p.walk,true);assert.equal(p.city,false);assert.equal(p.maxBatch,1);
  await earnLicense(c,a,'A');p=await readProgression(c,'alice',a,thresholds);
  assert.equal(p.scooter,true);assert.equal(p.city,false);assert.equal(p.van,false);
  const walk=input('a');assert.equal((await startShift(c,walk)).code,'started');
  await paid(c,walk,'b');p=await readProgression(c,'alice',a,thresholds);assert.equal(p.xp,'5');assert.equal(p.rank.id,'courier');assert.equal(p.city,true);
  await paid(c,walk,'c');p=await readProgression(c,'alice',a,thresholds);assert.equal(p.rank.id,'senior');assert.equal(p.maxBatch,3);
  await paid(c,walk,'d');p=await readProgression(c,'alice',a,thresholds);assert.equal(p.rank.id,'forwarder');assert.equal(p.maxBatch,5);assert.equal(p.van,false);
  await earnLicense(c,a,'B');p=await readProgression(c,'alice',a,thresholds);assert.equal(p.van,true);
  assert.equal((await readProgression(c,'bob',b,thresholds)).xp,'0');
});
test('vehicle shift requires native assignment and persisted category/rank, old walking API cannot bypass start or end',async t=>{
  const {c,a,input}=await fixture(t),s=input('a','scooter');
  const native={authorize:()=>true,assigned:()=>true,thresholds};
  assert.equal((await startShift(c,s)).code,'invalid');
  assert.equal((await startVehicleShift(c,s,native)).code,'licenseRequired');
  await earnLicense(c,a,'A');
  assert.equal((await startVehicleShift(c,input('b','van'),native)).code,'rankRequired');
  assert.equal((await startVehicleShift(c,s,{...native,assigned:()=>false})).code,'transportRequired');
  assert.equal((await startVehicleShift(c,{...s,owner:'bob'},native)).code,'denied');
  const opened=await startVehicleShift(c,s,native);assert.equal(opened.code,'started');assert.equal(opened.shift.transport,'scooter');
  assert.equal((await startVehicleShift(c,s,native)).code,'replayed');
  assert.equal((await endShift(c,s)).code,'returnRequired');
  assert.equal((await endVehicleShift(c,s,{authorize:()=>true,returned:()=>false})).code,'returnRequired');
  const o={...s,jobId:token('c')};
  assert.equal((await startParcel(c,o,route,at(0))).code,'transportRequired');
  assert.equal((await startParcel(c,o,route,at(0),()=>true)).code,'started');
  let returned=0;assert.equal((await endVehicleShift(c,s,{authorize:()=>true,returned:()=>{returned++;return true;}})).code,'busy');assert.equal(returned,0);
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);assert.equal((await finishParcel(c,o,at(100))).code,'paid');
  const end=await endVehicleShift(c,s,{authorize:()=>true,returned:()=>{returned++;return true;}});
  assert.equal(end.code,'ended');assert.equal(returned,1);assert.equal(end.report.earned,'125');
  assert.equal((await endVehicleShift(c,s,{authorize:()=>true,returned:()=>{returned++;return true;}})).code,'replayed');assert.equal(returned,1);
});
test('stricter configured thresholds deny default-rank city, fragile, batch and van even with saved XP and real A/B rights',async t=>{
  const {c,a,input}=await fixture(t),cfg={courier:2000,senior:3000,forwarder:4000},native={authorize:()=>true,assigned:()=>true,thresholds:cfg};
  await earnLicense(c,a,'A');await earnLicense(c,a,'B');
  const walk=input('a');assert.equal((await startShift(c,walk)).code,'started');
  const earned={...walk,jobId:token('b')};assert.equal((await startParcel(c,earned,{...route,xp:1100},at(0))).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[earned.jobId]);
  assert.equal((await finishParcel(c,earned,at(100))).code,'paid');assert.equal((await endShift(c,walk)).code,'ended');
  assert.equal((await readProgression(c,'alice',a)).rank.id,'forwarder');
  assert.equal((await readProgression(c,'alice',a,cfg)).rank.id,'trainee');
  assert.equal((await startVehicleShift(c,input('c','van'),native)).code,'rankRequired');
  const s=input('d','scooter');assert.equal((await startVehicleShift(c,s,native)).code,'started');
  const o={...s,jobId:token('e')};
  assert.equal((await startParcel(c,o,{...route,type:'parcel',dropoff:point(1600)},at(0),native.assigned,true,undefined,cfg)).code,'rankRequired');
  assert.equal((await startParcel(c,o,{...route,type:'fragile'},at(0),native.assigned,true,()=>true,cfg)).code,'rankRequired');
  const batchItems=['1','2','3'].map((k,n)=>({jobId:token(k),route:{...route,id:'batch-'+k,type:'parcel',dropoff:point(100+n*100)}}));
  assert.equal((await require('../packages/rp/jobs/parcels').startBatch(c,{...s,batchId:token('f')},batchItems,at(0),native.assigned,cfg)).code,'rankRequired');
  assert.equal((await require('../packages/rp/inventory/move').snapshot(c,'alice',a)).items.length,0);
  assert.equal(await require('../packages/rp/economy/cash').readCash(c,'alice',a),'125');
  assert.equal((await readProgression(c,'alice',a,cfg)).xp,'1100');
  // Normal near parcels remain available; their earned XP is not rewritten.
  assert.equal((await startParcel(c,o,route,at(0),native.assigned,false,undefined,cfg)).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);
  assert.equal((await finishParcel(c,o,at(100))).code,'paid');assert.equal((await readProgression(c,'alice',a,cfg)).xp,'1105');
});
test('loss of assigned native transport after inserted shift and after return rolls back storage',async t=>{
  const {c,a,input}=await fixture(t);await earnLicense(c,a,'A');
  const s=input('a','scooter');let assigned=true;
  const intercepted={query:(...args)=>c.query(...args),tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
    const r=await t.query(sql,args);if(sql.startsWith('INSERT INTO regal_delivery_shifts'))assigned=false;return r;
  }}))};
  assert.equal((await startVehicleShift(intercepted,s,{authorize:()=>true,assigned:()=>assigned,thresholds})).code,'transportRequired');
  assert.equal(await activeShift(c,'alice',a),null);
  assert.equal((await startVehicleShift(c,s,{authorize:()=>true,assigned:()=>true,thresholds})).code,'started');
  let current=true;
  const close=await endVehicleShift(c,s,{authorize:()=>current,returned:()=>{current=false;return true;}});
  assert.equal(close.code,'denied');assert.equal((await activeShift(c,'alice',a)).shiftId,s.shiftId);
});
test('motorized parcel issue rolls back if exact native assignment disappears during write',async t=>{
  const {c,a,input}=await fixture(t);await earnLicense(c,a,'A');
  const s=input('a','scooter');assert.equal((await startVehicleShift(c,s,{authorize:()=>true,assigned:()=>true,thresholds})).code,'started');
  const o={...s,jobId:token('b')};let proof=true;
  const wrapped={query:(...args)=>c.query(...args),tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
    const r=await t.query(sql,args);if(sql.startsWith('INSERT INTO regal_inventory_slots'))proof=false;return r;
  }}))};
  assert.equal((await startParcel(wrapped,o,route,at(0),()=>proof)).code,'transportRequired');
  assert.equal((await c.query('SELECT COUNT(*)::int AS n FROM regal_courier_jobs')).rows[0].n,0);
});
const {createTemporaryFleet}=require('../packages/rp/vehicles/temporary');
const {atKiosk}=require('../packages/rp/vehicles/native');
const {createServiceTransport}=require('../packages/rp/jobs/service-transport');
function world(a){
  const pool=new Map(),people=new Set(),contexts=new Map(),bay={dimension:0,kiosk:point(0),slot:point(8),heading:90};
  let id=0,time=1000;
  const query=entities=>(pos,radius,dimension,cb)=>{for(const e of entities)if(e.dimension===dimension&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=radius)cb(e);};
  const mp={Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:k=>({faggio:456,speedo:789})[k],
    players:{forEachInRange:query(people)},vehicles:{at:i=>pool.get(i),exists:v=>pool.get(v.id)===v,
      forEachInRange:(...args)=>query(pool.values())(...args),new:(model,position,{dimension,heading})=>{
        const v={id:++id,model,position,dimension,heading,bodyHealth:1000,engineHealth:1000,occupants:[],getOccupant(n){return this.occupants[n]||null;},getOccupants(){return this.occupants;},destroy(){pool.delete(this.id);}};
        pool.set(v.id,v);return v;
      }}};
  const getContext=p=>contexts.get(p);
  const fleet=createTemporaryFleet(mp,{catalog:[{id:'delivery-scooter',model:'faggio',bay,maxSeconds:120},{id:'delivery-van',model:'speedo',bay,maxSeconds:120}],getContext,now:()=>time});
  const player=()=>{const p={health:100,position:point(0),dimension:0,vehicle:null};people.add(p);contexts.set(p,{owner:'alice',characterId:a});return p;};
  return {fleet,pool,player,contexts,people,mp,getContext,atOffice:p=>atKiosk(p,bay),clock:ms=>{time+=ms;}};
}
test('real temporary service scooter starts free shift, survives disconnect with paid/active state, reissues once and returns only after deliveries',async t=>{
  const {c,a}=await fixture(t);const w=world(a),p=w.player();
  const service=createServiceTransport(c,{...w,thresholds});
  assert.equal((await service.start(p,'scooter')).code,'licenseRequired');assert.equal(w.pool.size,0);
  await earnLicense(c,a,'A');
  p.position=point(100);assert.equal((await service.start(p,'scooter')).code,'denied');p.position=point(0);
  const started=await service.start(p,'scooter');assert.equal(started.code,'started');assert.equal(w.pool.size,1);
  const s={owner:'alice',characterId:a,...started.shift},v=[...w.pool.values()][0];
  assert.equal(v.model,456);assert.equal(service.hasAssignment(p,s.shiftId,'scooter'),true);
  assert.equal((await service.start(p,'scooter')).code,'active');assert.equal(w.pool.size,1);
  const o={...s,jobId:token('d')};
  assert.equal((await startParcel(c,o,route,at(0),(id,mode)=>service.hasAssignment(p,id,mode))).code,'started');
  assert.equal((await service.end(p)).code,'busy');assert.equal(w.pool.size,1);
  service.cancel(p);w.contexts.delete(p);w.people.delete(p);service.sweep();
  assert.equal(w.pool.size,0);assert.equal((await activeShift(c,'alice',a)).shiftId,s.shiftId);
  const q=w.player();q.position=point(100);assert.equal((await service.restore(q)).code,'denied');q.position=point(0);
  assert.equal((await service.restore(q)).code,'restored');assert.equal((await service.restore(q)).code,'ready');
  assert.equal(w.pool.size,1);assert.equal(service.hasAssignment(q,s.shiftId,'scooter'),true);
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);assert.equal((await finishParcel(c,o,at(100))).code,'paid');
  const end=await service.end(q);assert.equal(end.code,'ended');assert.equal(end.report.earned,'125');assert.equal(w.pool.size,0);
  assert.equal(await activeShift(c,'alice',a),null);
});
test('confirmed absent vehicle can close persisted empty shift after reconnect; ambiguous spawn cannot produce a shift or authorize another',async t=>{
  const {c,a}=await fixture(t);await earnLicense(c,a,'A');
  const w=world(a),p=w.player(),service=createServiceTransport(c,{...w,thresholds});
  const s=await service.start(p,'scooter');assert.equal(s.code,'started');
  service.cancel(p);w.contexts.delete(p);w.people.delete(p);service.sweep();
  const q=w.player();assert.equal((await service.end(q)).code,'ended');assert.equal(w.pool.size,0);
  w.mp.vehicles.new=()=>{throw Error('unknown native outcome');};
  assert.equal((await service.start(q,'scooter')).code,'unavailable');
  assert.equal(await activeShift(c,'alice',a),null);
  assert.equal(w.fleet.clearFor(q),false);
  assert.equal((await service.start(q,'scooter')).code,'busy');
});
test('expediter gets the actual service van only with B, no balance debit or personal vehicle, and can return it',async t=>{
  const {c,a,input}=await fixture(t);const w=world(a),p=w.player();
  const service=createServiceTransport(c,{...w,thresholds});
  assert.equal((await service.start(p,'van')).code,'rankRequired');
  const walk=input('a');assert.equal((await startShift(c,walk)).code,'started');
  for(const key of ['b','c','d'])await paid(c,walk,key);
  assert.equal((await endShift(c,walk)).code,'ended');
  assert.equal((await readProgression(c,'alice',a,thresholds)).rank.id,'forwarder');
  assert.equal((await service.start(p,'van')).code,'licenseRequired');
  await earnLicense(c,a,'B');
  const {readCash}=require('../packages/rp/economy/cash');
  const before=await readCash(c,'alice',a);
  const started=await service.start(p,'van');assert.equal(started.code,'started');
  assert.equal([...w.pool.values()][0].model,789);
  assert.equal(await readCash(c,'alice',a),before);
  assert.equal((await c.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name='regal_owned_vehicles'")).rows[0].n,0);
  assert.equal(service.hasAssignment(p,started.shift.shiftId,'van'),true);
  assert.equal((await service.end(p)).code,'ended');assert.equal(w.pool.size,0);
  assert.equal(await readCash(c,'alice',a),before);
});

test('closed dispatcher and warehouse use the same actual fleet, deny stale shift actions and recover a sealed parcel after vehicle loss',async t=>{
  const {c,a}=await fixture(t);const w=world(a),p=w.player();
  const {install:installOffice}=require('../packages/rp/jobs/directory');
  const {install:installWarehouse}=require('../packages/rp/jobs/warehouse');
  const transport=require('../packages/rp/jobs/transport-session');
  const office={...point(0),heading:90},pickup=point(20),destination=point(120),r={...route,pickup,dropoff:destination,type:'documents',address:'Тестовый адрес',xp:50};
  const city={...r,id:'city_parcel',type:'parcel',dropoff:point(1600),reward:'350'};
  const fragile={...r,id:'fragile_local',type:'fragile',reward:'390'};
  const batch={id:'senior_batch',routes:[1,2,3].map(n=>({...r,id:'batch_'+n,type:'parcel',address:'Пункт '+n,dropoff:point(200+n*100),reward:'100',xp:10}))};
  const longBatch={id:'forwarder_batch',routes:[1,2,3,4,5].map(n=>({...r,id:'long_'+n,type:'parcel',address:'Точка '+n,dropoff:point(900+n*100),reward:'100',xp:10}))};
  const configuredThresholds={courier:50,senior:180,forwarder:500};
  const configs=[{id:'delivery-scooter',model:'faggio',bay:{dimension:0,kiosk:point(0),slot:point(8),heading:90},maxSeconds:120},{id:'delivery-van',model:'speedo',bay:{dimension:0,kiosk:point(0),slot:point(-8),heading:90},maxSeconds:120}];
  const events=new Map(),out=[];let service,clock=1000,sweep,observe;
  w.mp.events={add:(name,fn)=>{const prev=events.get(name)||[];events.set(name,[...prev,fn]);}};
  const npc={};w.mp.peds={new:()=>npc,exists:n=>n===npc};
  p.call=(name,args)=>out.push({name,key:args[0],value:args[1]?JSON.parse(args[1]):null});p.playAnimation=()=>{};p.stopAnimation=()=>{};
  const getStore=async()=>({connection:c}),getService=()=>service;
  const view=installOffice(w.mp,{office,getStore,getContext:w.getContext,ordersAvailable:()=>true,getService,now:()=>clock});
  installWarehouse(w.mp,{warehouse:{thresholds:configuredThresholds,pickup,routes:[r,city,fragile],cityEnabled:true,fragileEnabled:true,batchEnabled:true,batches:[batch,longBatch]},getStore,getContext:w.getContext,getService,now:()=>clock,pause:async()=>{},schedule:fn=>{observe=fn;}});
  service=transport.install(w.mp,{settings:configs,thresholds:configuredThresholds,office,getStore,getContext:w.getContext,atOffice:view.isNear,now:()=>clock,schedule:fn=>{sweep=fn;}});
  const invoke=async(ns,action,...args)=>{clock+=1100;for(const fn of events.get(ns+action)||[])await fn(p,...args);return out.at(-1)?.value;};
  const officeCall=(...args)=>invoke('regal:jobs:',...args),warehouseCall=(...args)=>invoke('regal:delivery:',...args);
  let response=await officeCall('officeOpen','open');assert.equal(response.service.scooter,false);assert.equal(response.service.rank.id,'trainee');assert.equal(response.service.rank.nextXp,'50');
  assert.equal((await officeCall('officeStart','no-license','scooter')).code,'licenseRequired');assert.equal(w.pool.size,0);
  await earnLicense(c,a,'A');response=await officeCall('officeOpen','licensed');assert.equal(response.service.scooter,true);assert.equal(response.service.van,false);
  response=await officeCall('officeStart','start','scooter');assert.equal(response.code,'started');assert.equal(response.service.assigned,true);const s=response.shift.shiftId;
  assert.equal(w.pool.size,1);
  const vehicle=[...w.pool.values()][0],foreign=w.player();foreign.vehicle=vehicle;let ejected=0;foreign.removeFromVehicle=()=>{foreign.vehicle=null;ejected++;};
  for(const fn of events.get('playerEnterVehicle'))fn(foreign,vehicle,0);assert.equal(ejected,1);w.people.delete(foreign);w.contexts.delete(foreign);
  vehicle.position=point(100);assert.equal((await officeCall('officeEnd','not-returned',s)).code,'returnRequired');vehicle.position=point(8);
  assert.equal((await officeCall('officeEnd','fake',token('f'))).code,'denied');assert.equal((await activeShift(c,'alice',a)).shiftId,s);
  p.position=pickup;response=await warehouseCall('open','offers');assert.equal(response.code,'offers');assert.equal(response.rank,'trainee');assert.deepEqual(response.offers.map(o=>o.routeId),[r.id]);assert.deepEqual(response.batches,[]);
  assert.equal((await warehouseCall('batchStart','early-batch',batch.id)).code,'rankRequired');
  assert.equal((await warehouseCall('start','forged-city',city.id)).code,'rankRequired');
  response=await warehouseCall('start','issue',r.id);assert.equal(response.code,'started');const job=response.job.jobId;
  [...w.pool.values()][0].destroy();sweep();
  assert.equal((await warehouseCall('sync','resumed')).job.jobId,job);
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job]);
  p.position=destination;response=await warehouseCall('finish','paid',job);assert.equal(response.code,'paid');assert.equal(response.pickup,undefined);
  assert.equal((await warehouseCall('sync','after-paid')).code,'transportRequired');
  p.position=pickup;assert.equal((await warehouseCall('start','not-assigned',r.id)).code,'transportRequired');
  p.position=office;assert.equal((await officeCall('officeRestore','stale',token('f'))).code,'denied');
  const restored=await officeCall('officeRestore','restore',s);assert.equal(restored.code,'restored');assert.equal(restored.service.rank.id,'courier');assert.equal(w.pool.size,1);
  p.position=pickup;response=await warehouseCall('open','city-offers');assert.equal(response.rank,'courier');assert.equal(response.offers.find(o=>o.routeId===city.id).scope,'city');
  response=await warehouseCall('start','city-issue',city.id);assert.equal(response.code,'started');assert.equal(response.job.reward,'350');const cityJob=response.job.jobId;
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[cityJob]);
  p.position=city.dropoff;assert.equal((await warehouseCall('finish','city-paid',cityJob)).code,'paid');
  p.position=pickup;response=await warehouseCall('open','fragile-offers');assert.ok(response.offers.some(o=>o.type==='fragile'));
  response=await warehouseCall('start','fragile-issue',fragile.id);assert.equal(response.code,'started');const fragileId=response.job.jobId;
  const assigned=[...w.pool.values()][0];p.vehicle=assigned;p.seat=0;assigned.occupants=[p];clock+=500;await observe();
  assigned.bodyHealth=890;clock+=500;await observe();
  assert.equal(out.at(-1).name,'regal:delivery:damaged');assert.equal(out.at(-1).key,fragileId);
  p.vehicle=null;assigned.occupants=[];p.position=pickup;
  response=await warehouseCall('sync','after-damage');assert.equal(response.code,'ready');
  assert.equal((await require('../packages/rp/economy/cash').readCash(c,'alice',a)),'475');
  response=await warehouseCall('start','fragile-intact',fragile.id);assert.equal(response.code,'started');const intactId=response.job.jobId;
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[intactId]);
  p.position=destination;assert.equal((await warehouseCall('finish','fragile-no-car',intactId)).code,'monitorRequired');
  assigned.destroy();sweep();assert.equal((await warehouseCall('sync','fragile-lost')).job.jobId,intactId);
  assert.equal((await warehouseCall('finish','fragile-lost-finish',intactId)).code,'monitorRequired');
  p.position=office;assert.equal((await officeCall('officeRestore','fragile-restore',s)).code,'restored');
  const recovered=[...w.pool.values()][0];p.position=pickup;assert.equal((await warehouseCall('sync','fragile-resume')).job.jobId,intactId);
  p.vehicle=recovered;recovered.occupants=[p];recovered.position=destination;p.position=destination;clock+=500;await observe();
  p.vehicle=null;recovered.occupants=[];response=await warehouseCall('finish','fragile-paid',intactId);assert.equal(response.code,'paid');
  p.position=pickup;response=await warehouseCall('start','rank-for-batch',r.id);assert.equal(response.code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[response.job.jobId]);
  p.position=destination;assert.equal((await warehouseCall('finish','rank-pay',response.job.jobId)).code,'paid');
  p.position=pickup;response=await warehouseCall('open','batch-offers');assert.equal(response.rank,'senior');
  assert.deepEqual(response.batches,[{groupId:batch.id,count:3,reward:'300',xp:30}]);
  assert.equal((await warehouseCall('batchStart','too-large',longBatch.id)).code,'rankRequired');
  assert.equal((await warehouseCall('batchStart','fake','fake')).code,'invalid');
  response=await warehouseCall('batchStart','batch-issue',batch.id);assert.equal(response.code,'started');
  const work=response.batch;assert.equal(work.total,3);assert.equal(work.jobs.length,3);assert.equal(work.jobs[1].address,'Пункт 2');
  assert.equal((await warehouseCall('sync','batch-resume')).batch.batchId,work.batchId);
  // An inconsistent slot must never masquerade as an empty warehouse.
  const vanished=(await c.query('DELETE FROM regal_inventory_slots WHERE parcel_job_id=$1 RETURNING slot',[work.jobs[0].jobId])).rows[0];
  assert.equal((await warehouseCall('sync','missing-batch-slot')).code,'missing');
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity,parcel_job_id,parcel_shift_id) VALUES($1,$2,'delivery_parcel',1,$3,$4)",[a,vanished.slot,work.jobs[0].jobId,s]);
  assert.equal((await warehouseCall('batchStart','batch-repeat',batch.id)).batch.batchId,work.batchId);
  assert.equal((await warehouseCall('start','single-bypass',r.id)).code,'busy');
  const beforeForged=out.length;await warehouseCall('batchStart','extra-arg',batch.id,'999999');assert.equal(out.length,beforeForged);
  recovered.destroy();sweep();assert.equal(w.pool.size,0);
  assert.equal((await warehouseCall('sync','batch-lost-vehicle')).batch.batchId,work.batchId);
  assert.equal((await warehouseCall('batchStart','lost-vehicle',batch.id)).code,'transportRequired');
  p.position=work.jobs[2].destination;
  assert.equal((await warehouseCall('batchFinish','early',work.batchId,work.jobs[2].jobId)).code,'tooSoon');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE batch_id=$1",[work.batchId]);
  assert.equal((await warehouseCall('finish','single-finish',work.jobs[2].jobId)).code,'denied');
  assert.equal((await warehouseCall('batchFinish','wrong-batch',token('e'),work.jobs[2].jobId)).code,'denied');
  response=await warehouseCall('batchFinish','paid-third',work.batchId,work.jobs[2].jobId);assert.equal(response.code,'paid');assert.equal(response.batch.paid,1);
  assert.equal(out.at(-2).name,'regal:delivery:handoff');assert.equal(out.at(-2).value.jobId,work.jobs[2].jobId);
  response=await warehouseCall('batchFinish','paid-replay',work.batchId,work.jobs[2].jobId);assert.equal(response.code,'replayed');assert.equal(response.batch.paid,1);
  for(const i of [1,0]){p.position=work.jobs[i].destination;response=await warehouseCall('batchFinish','paid-'+i,work.batchId,work.jobs[i].jobId);assert.equal(response.code,'paid');}
  assert.equal(response.pickup,undefined);assert.equal(response.batch,undefined);
  assert.equal((await require('../packages/rp/inventory/move').snapshot(c,'alice',a)).items.length,0);
  assert.equal((await warehouseCall('sync','need-vehicle')).code,'transportRequired');
  p.position=office;assert.equal((await officeCall('officeRestore','batch-restore',s)).code,'restored');
  assert.equal((await warehouseCall('sync','warehouse-ready')).code,'ready');
  assert.equal((await officeCall('officeEnd','end',s)).code,'ended');assert.equal(w.pool.size,0);
});

test('closed transport profile requires real configured office bays, short warehouse routes and exclusive school/trial settings',()=>{
  const {options}=require('../packages/rp/jobs/transport-session');
  const office={...point(0),heading:90},config={bind:'127.0.0.1',announce:false};
  const bays=[{id:'delivery-scooter',model:'faggio',bay:{kiosk:point(0),slot:point(8),dimension:0,heading:90},maxSeconds:120},{id:'delivery-van',model:'speedo',bay:{kiosk:point(0),slot:point(-8),dimension:0,heading:90},maxSeconds:120}];
  const env={REGAL_DELIVERY_TRANSPORT_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_DELIVERY_OFFICE_ENABLED:'1',REGAL_DELIVERY_ORDERS_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_DELIVERY_OFFICE_POINT:JSON.stringify(office),REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([{...route,pickup:point(20),dropoff:point(120),type:'documents',address:'Тест'}]),REGAL_DELIVERY_TRANSPORT_BAYS:JSON.stringify(bays)};
  assert.equal(options(env,config,office)?.length,2);
  for(const override of [{REGAL_DELIVERY_TRANSPORT_ENABLED:'0'},{REGAL_DRIVING_SCHOOL_ENABLED:'1'},{REGAL_COURIER_ENABLED:'1'},{REGAL_DELIVERY_ORDERS_ENABLED:'0'},{REGAL_QA_DATABASE_URL:'bad'},{REGAL_DELIVERY_TRANSPORT_BAYS:'[]'},{REGAL_DELIVERY_TRANSPORT_BAYS:JSON.stringify([bays[0],{...bays[1],bay:bays[0].bay}])}])assert.equal(options({...env,...override},config,office),null);
  assert.equal(options(env,{...config,announce:true},office),null);
  assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_TRANSPORT_ENABLED,false);
});

test('closed transport lazy initialization cannot start a stale request after player quit',async t=>{
  const {c,a}=await fixture(t);await earnLicense(c,a,'A');const w=world(a),p=w.player();
  const {install}=require('../packages/rp/jobs/transport-session');
  const office={...point(0),heading:90},settings=[{id:'delivery-scooter',model:'faggio',bay:{kiosk:point(0),slot:point(8),heading:90,dimension:0},maxSeconds:120},{id:'delivery-van',model:'speedo',bay:{kiosk:point(0),slot:point(-8),heading:90,dimension:0},maxSeconds:120}];
  const events=new Map();w.mp.events={add:(name,fn)=>events.set(name,fn)};
  let release;const getting=new Promise(resolve=>{release=resolve;});
  const session=install(w.mp,{settings,office,getStore:async()=>{await getting;return {connection:c};},getContext:w.getContext,atOffice:w.atOffice,schedule:()=>{}});
  const pending=session.start(p,'scooter');await Promise.resolve();events.get('playerQuit')(p);release();
  assert.equal((await pending).code,'denied');assert.equal(await activeShift(c,'alice',a),null);assert.equal(w.pool.size,0);
});

function sharedConfig(){
  const office={...point(0),heading:90},config={bind:'127.0.0.1',announce:false};
  const service=[{id:'delivery-scooter',model:'faggio',bay:{kiosk:point(0),slot:point(8),dimension:0,heading:90},maxSeconds:1200},{id:'delivery-van',model:'speedo',bay:{kiosk:point(0),slot:point(-8),dimension:0,heading:90},maxSeconds:1200}];
  const school=[{id:'exam-a',category:'A',model:'faggio',bay:{kiosk:point(1000),slot:point(1008),dimension:0,heading:90},maxSeconds:90,points:[point(1008),point(1033),point(1058)]},{id:'exam-b',category:'B',model:'blista',bay:{kiosk:point(1000),slot:point(992),dimension:0,heading:90},maxSeconds:90,points:[point(992),point(967),point(942)]}];
  const pickup=point(20),r={...route,pickup,dropoff:point(120),type:'documents',address:'Тестовый адрес'};
  const env={REGAL_SHARED_ACTIVITIES_ENABLED:'1',REGAL_DRIVING_SCHOOL_ENABLED:'1',REGAL_DELIVERY_TRANSPORT_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_DELIVERY_OFFICE_ENABLED:'1',REGAL_DELIVERY_ORDERS_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_DELIVERY_OFFICE_POINT:JSON.stringify(office),REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([r]),REGAL_DELIVERY_TRANSPORT_BAYS:JSON.stringify(service),REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(school)};
  return {env,config,office,service,school,pickup,r};
}
test('shared profile requires explicit opt-in, both complete closed profiles and non-conflicting native slots and IDs',()=>{
  const {options}=require('../packages/rp/vehicles/shared-activities');const f=sharedConfig();
  const s=options(f.env,f.config);assert.equal(s.school.length,2);assert.equal(s.service.length,2);
  for(const override of [{REGAL_SHARED_ACTIVITIES_ENABLED:'0'},{REGAL_DRIVING_SCHOOL_ENABLED:'0'},{REGAL_DELIVERY_TRANSPORT_ENABLED:'0'},{REGAL_COURIER_ENABLED:'1'},{REGAL_QA_DATABASE_URL:'bad'},{REGAL_DELIVERY_ORDERS_ENABLED:'0'},
    {REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify([{...f.school[0],id:'delivery-scooter'},f.school[1]])},
    {REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify([{...f.school[0],bay:f.service[0].bay,points:[point(8),point(33),point(58)]},f.school[1]])}])assert.equal(options({...f.env,...override},f.config),null);
  assert.equal(options(f.env,{...f.config,announce:true}),null);
  assert.equal(require('../packages/rp/driving-school/session').options(f.env,f.config),null);
  assert.equal(require('../packages/rp/jobs/transport-session').options(f.env,f.config,f.office),null);
  assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_SHARED_ACTIVITIES_ENABLED,false);
});
test('one shared native fleet: exam blocks another entity of character from starting work, then genuine A unlocks scooter; active shift blocks B',async t=>{
  const {c,a}=await fixture(t);const w=world(a),p=w.player(),q=w.player(),f=sharedConfig();
  w.mp.joaat=k=>({faggio:456,speedo:789,blista:987,s_m_m_postal_01:111,s_m_m_autoshop_01:112})[k];
  const events=new Map(),commands=new Map(),pulses=new Map(),out=[],chat=[];let clock=1000,service;
  w.mp.events={add:(name,fn)=>events.set(name,[...(events.get(name)||[]),fn]),addCommand:(name,fn)=>commands.set(name,fn)};
  const npc={};w.mp.peds={new:()=>npc,exists:n=>n===npc};
  for(const x of [p,q]){x.call=(name,args)=>out.push({name,key:args[0],value:args[1]?JSON.parse(args[1]):JSON.parse(args[0])});x.outputChatBox=s=>chat.push(s);}
  const getStore=async()=>({connection:c}),getContext=w.getContext,now=()=>clock,schedule=(fn,ms)=>pulses.set(ms,fn);
  const combined=require('../packages/rp/vehicles/shared-activities');const settings=combined.options(f.env,f.config),shared=combined.install(w.mp,{settings,getStore,getContext,now});
  const office=require('../packages/rp/jobs/directory').install(w.mp,{office:f.office,getStore,getContext,now,ordersAvailable:()=>true,getService:()=>service,coordinator:shared.coordinator});
  service=require('../packages/rp/jobs/transport-session').install(w.mp,{settings:settings.service,office:f.office,getStore,getContext,atOffice:office.isNear,now,schedule,shared});
  const school=require('../packages/rp/driving-school/session').install(w.mp,{settings:settings.school,getStore,getContext,now,schedule,shared});
  assert.equal(commands.has('school'),false);
  const officeCall=async(player,action,...args)=>{clock+=1200;for(const fn of events.get('regal:jobs:'+action))await fn(player,...args);return out.at(-1)?.value;};
  assert.equal(events.get('playerEnterVehicle').length,1);
  assert.equal((await service.start(q,'scooter')).code,'denied');
  p.position=point(1000);q.position=f.office;
  await school.startExam(p,'A');assert.equal(w.pool.size,1);
  assert.equal((await officeCall(q,'officeStart','whileexam','walk')).code,'activityBusy');assert.equal(await activeShift(c,'alice',a),null);
  const v=[...w.pool.values()][0];p.position=v.position=point(1008);p.vehicle=v;p.seat=0;v.occupants=[p];v.getOccupant=()=>p;v.velocity={x:0,y:0,z:0};v.engineHealth=v.bodyHealth=1000;
  clock+=250;await pulses.get(250)();
  for(let x=1013;x<=1058;x+=5){clock+=500;p.position=v.position=point(x);v.velocity.x=x===1058?0:10;await pulses.get(250)();}
  assert.equal(await require('../packages/rp/driving-school/licenses').hasLicense(c,'alice',a,'A'),true);
  p.vehicle=null;v.occupants=[];await pulses.get(500)();assert.equal(w.pool.size,0);
  const started=await officeCall(q,'officeStart','scooter','scooter');assert.equal(started.code,'started');assert.equal(w.pool.size,1);
  p.position=point(1000);clock+=1200;await school.startExam(p,'B');assert.equal(w.pool.size,1);assert.match(chat.at(-1),/смен/);
  assert.equal(await require('../packages/rp/driving-school/licenses').hasLicense(c,'alice',a,'B'),false);
  const ended=await officeCall(q,'officeEnd','end',started.shift.shiftId);assert.equal(ended.code,'ended');assert.equal(w.pool.size,0);
  clock+=1200;await school.startExam(p,'B');assert.equal(w.pool.size,1);school.cancelExam(p);assert.equal(w.pool.size,0);
  assert.equal((await officeCall(q,'officeStart','walk','walk')).code,'started');
});

test('activity lease holds pending work and stale exam cleanup cannot unlock newer work on same character',async t=>{
  const {c,a}=await fixture(t);const w=world(a),p=w.player(),q=w.player();
  const {createCoordinator}=require('../packages/rp/vehicles/shared-activities');
  let release;const gate=new Promise(resolve=>{release=resolve;});
  const coordinator=createCoordinator({getStore:async()=>{await gate;return {connection:c};},getContext:w.getContext});
  const exam=coordinator.acquire(p,'exam');const check=coordinator.checkExam(exam);await Promise.resolve();
  assert.equal(coordinator.acquire(q,'work'),null);coordinator.release(exam);
  const work=coordinator.acquire(q,'work');assert.ok(work);assert.equal(coordinator.acquire(p,'exam'),null);
  release();assert.equal(await check,'denied');coordinator.release(exam);assert.equal(coordinator.current(work),true);
  assert.equal(coordinator.acquire(p,'exam'),null);coordinator.release(work);
  const next=coordinator.acquire(p,'exam');assert.equal(await coordinator.checkExam(next),'ready');coordinator.release(next);
});
test('boot binds one fleet to both real installers and fails closed if combined profile is invalid or off',()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),base=path.join(__dirname,'../packages/rp'),source=fs.readFileSync(path.join(base,'index.js'),'utf8'),f=sharedConfig();
  function boot(env){
    const w=world('1'),events=new Map(),commands=new Map(),seen={},npc={};
    w.mp.joaat=k=>({faggio:456,speedo:789,blista:987,s_m_m_postal_01:111,s_m_m_autoshop_01:112})[k];
    w.mp.peds={new:()=>npc,exists:n=>n===npc};w.mp.events={add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),addCommand:(n,fn)=>commands.set(n,fn)};
    vm.runInNewContext(source,{mp:w.mp,process:{env},console:{warn(){}},require:k=>{
      if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
      if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:w.getContext})};
      if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
      if(k==='./inventory')return {install:()=>({})};
      if(['./vehicles/shared-activities','./jobs/transport-session','./driving-school/session'].includes(k)){
        const real=require(path.join(base,k));return {...real,install:(mp,o)=>{const r=real.install(mp,{...o,schedule:()=>{}});seen[k]=k.includes('shared-activities')?r:o.shared;return r;}};
      }
      return require(path.join(base,k));
    }});
    return {seen,events,commands};
  }
  const on=boot({...f.env,REGAL_DRIVING_SCHOOL_NPC_ENABLED:'1'}),shared=on.seen['./vehicles/shared-activities'];assert.ok(shared);
  assert.equal(on.seen['./jobs/transport-session'],shared);assert.equal(on.seen['./driving-school/session'],shared);
  assert.equal(on.events.get('playerEnterVehicle').length,1);assert.equal(on.commands.has('school'),false);assert.equal(on.events.has('regal:jobs:officeStart'),true);assert.equal(on.events.has('regal:school:officeOpen'),true);assert.equal(on.events.has('regal:school:officeStart'),true);
  for(const override of [{REGAL_SHARED_ACTIVITIES_ENABLED:'0'},{REGAL_DELIVERY_TRANSPORT_BAYS:'[]'}]){
    const off=boot({...f.env,...override});assert.equal(off.seen['./vehicles/shared-activities'],undefined);assert.equal(off.commands.has('school'),false);assert.equal(off.events.has('regal:jobs:officeStart'),true);
  }
});

test('school instructor publishes actual NPC locations and one-use in-person category offer only to selected owner',async t=>{
  const {c,a}=await fixture(t);const w=world(a),p=w.player(),q=w.player(),f=sharedConfig();
  const events=new Map(),out=[],start=[],peds=new Set();let now=1000;
  w.mp.events={add:(n,fn)=>events.set(n,fn)};w.mp.joaat=()=>123;
  w.mp.peds={new:()=>{const npc={destroy(){peds.delete(this);}};peds.add(npc);return npc;},exists:n=>peds.has(n)};
  p.call=(n,args)=>out.push({n,args});q.call=p.call;
  const api=require('../packages/rp/driving-school/instructors').install(w.mp,{settings:f.school,getStore:async()=>({connection:c}),getContext:w.getContext,startExam:async(actor,category)=>start.push([actor,category]),now:()=>now,registerDirectory:true});
  assert.equal(peds.size,1);assert.equal(api.directory(p).length,2);
  api.announce(p);assert.ok(out.some(x=>x.n==='regal:school:locations'));
  const invoke=async(n,actor,...args)=>{now+=1100;await events.get(n)(actor,...args);};
  await invoke('regal:jobs:request',p,'f3');assert.equal(JSON.parse(out.at(-1).args[1]).schools.length,2);
  const before=out.length;await invoke('regal:school:officeOpen',p,'far');assert.equal(out.length,before);
  await earnLicense(c,a,'A');p.position=point(1000);q.position=point(1000);
  await invoke('regal:school:officeOpen',p,'near');const response=JSON.parse(out.at(-1).args[1]);assert.equal(response.schools.find(x=>x.category==='A').licensed,true);assert.equal(response.schools.find(x=>x.category==='B').licensed,false);
  await invoke('regal:school:officeStart',q,'near','B');await invoke('regal:school:officeStart',p,'near','A');assert.equal(start.length,0);
  await invoke('regal:school:officeStart',p,'near','B');assert.deepEqual(start,[[p,'B']]);await invoke('regal:school:officeStart',p,'near','B');assert.equal(start.length,1);
  peds.clear();assert.deepEqual(api.directory(p),[]);await invoke('regal:school:officeOpen',p,'gone');assert.equal(start.length,1);
});

test('school instructor native failure retracts partial NPC creation and never advertises a fake directory',()=>{
 const {school}=sharedConfig();const settings=[school[0],{...school[1],bay:{...school[1].bay,kiosk:point(1200),slot:point(1192)},points:[point(1192),point(1167),point(1142)]}];
 const events=new Map(),created=new Set();let calls=0;
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>1,Vector3:class{},peds:{new:()=>{if(++calls===2)throw Error('native');const npc={destroy(){created.delete(this);}};created.add(npc);return npc;},exists:n=>created.has(n)}};
 assert.throws(()=>require('../packages/rp/driving-school/instructors').install(mp,{settings,getStore:async()=>{},getContext:()=>null,startExam:()=>{}}));assert.equal(created.size,0);assert.equal(events.size,0);
});

test('city order issue is locked to real paid rank, category and assigned transport; loss after issue preserves parcel',async t=>{
  const {c,a,input}=await fixture(t);const walk=input('a');
  const city={...route,type:'parcel',dropoff:point(1500),reward:'350',xp:10};
  const o={...walk,jobId:token('b')};
  assert.equal((await startShift(c,walk)).code,'started');
  assert.equal((await startParcel(c,o,city,at(0),()=>true,true)).code,'transportRequired');
  await earnLicense(c,a,'A');
  assert.equal((await endShift(c,walk)).code,'ended');
  const s=input('c','scooter'),d={...s,jobId:token('d')};
  assert.equal((await startVehicleShift(c,s,{authorize:()=>true,assigned:()=>true})).code,'started');
  assert.equal((await startParcel(c,d,city,at(0),()=>true,true)).code,'rankRequired');
  const local={...s,jobId:token('e')};
  assert.equal((await startParcel(c,local,{...route,xp:100},at(0),()=>true)).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[local.jobId]);
  assert.equal((await finishParcel(c,local,at(100))).code,'paid');
  assert.equal((await startParcel(c,d,city,at(0),()=>true)).code,'invalid');
  assert.equal((await startParcel(c,d,{...city,type:'food'},at(0),()=>true,true)).code,'invalid');
  assert.equal((await startParcel(c,d,city,at(0),()=>false,true)).code,'transportRequired');
  assert.equal((await startParcel(c,d,city,at(0),()=>true,true)).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[d.jobId]);
  assert.equal((await finishParcel(c,d,at(1500))).code,'paid');
  assert.equal((await readProgression(c,'alice',a)).xp,'110');
});

test('fragile domain persists immutable type, fails closed without monitor and never pays damaged cargo',async t=>{
  const {c,a,input}=await fixture(t);const {markFragileDamaged,activeParcel,prepareHandoff}=require('../packages/rp/jobs/parcels');
  const walk=input('a'),fragile={...route,type:'fragile',reward:'390',xp:10};
  const untouched={...walk,jobId:token('b')};await startShift(c,walk);
  assert.equal((await startParcel(c,untouched,fragile,at(0),()=>true,false,()=>true)).code,'transportRequired');
  assert.equal((await startParcel(c,untouched,fragile,at(0),()=>true)).code,'invalid');
  await earnLicense(c,a,'A');await endShift(c,walk);
  const s=input('c','scooter');await startVehicleShift(c,s,{authorize:()=>true,assigned:()=>true});
  const first={...s,jobId:token('d')};const proof=()=>true;
  assert.equal((await startParcel(c,first,fragile,at(0),proof,false,proof)).code,'rankRequired');
  const level={...s,jobId:token('e')};
  assert.equal((await startParcel(c,level,{...route,type:'documents',xp:100},at(0),proof)).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[level.jobId]);
  assert.equal((await finishParcel(c,level,at(100))).code,'paid');
  assert.equal((await startParcel(c,first,fragile,at(0),proof,false,()=>false)).code,'monitorRequired');
  const issued=await startParcel(c,first,fragile,at(0),proof,false,proof);assert.equal(issued.code,'started');assert.equal(issued.job.type,'fragile');
  assert.equal((await activeParcel(c,'alice',a,s.shiftId)).type,'fragile');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[first.jobId]);
  assert.equal((await prepareHandoff(c,first,at(100))).code,'monitorRequired');
  assert.equal((await finishParcel(c,first,at(100))).code,'monitorRequired');
  assert.equal((await markFragileDamaged(c,{...first,owner:'bob'},proof)).code,'denied');
  assert.equal((await markFragileDamaged(c,first,()=>false)).code,'monitorRequired');
  assert.equal((await markFragileDamaged(c,first,proof)).code,'damaged');
  assert.equal((await markFragileDamaged(c,first,proof)).code,'damaged');
  assert.equal((await finishParcel(c,first,at(100),()=>'intact')).code,'damaged');
  assert.equal(await activeParcel(c,'alice',a,s.shiftId),null);
  assert.equal(await readProgression(c,'alice',a).then(x=>x.xp),'100');
  assert.equal((await require('../packages/rp/economy/cash').readCash(c,'alice',a)),'125');
  const second={...s,jobId:token('f')};assert.equal((await startParcel(c,second,fragile,at(0),proof,false,proof)).code,'started');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[second.jobId]);
  assert.equal((await prepareHandoff(c,second,at(100),()=>'intact')).code,'ready');
  assert.equal((await finishParcel(c,second,at(100),()=>'intact')).code,'paid');
  assert.equal((await finishParcel(c,second,()=>null)).code,'replayed');
  assert.equal((await markFragileDamaged(c,second,proof)).code,'denied');
  assert.equal(await readProgression(c,'alice',a).then(x=>x.xp),'110');
});

test('fragile damage and payout rollback if native proof disappears during storage mutation',async t=>{
  const {c,a,input}=await fixture(t);const {markFragileDamaged,activeParcel}=require('../packages/rp/jobs/parcels');
  const walk=input('a');await startShift(c,walk);
  const local={...walk,jobId:token('b')};await startParcel(c,local,{...route,xp:100},at(0));
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[local.jobId]);await finishParcel(c,local,at(100));
  await endShift(c,walk);await earnLicense(c,a,'A');
  const s=input('c','scooter');await startVehicleShift(c,s,{authorize:()=>true,assigned:()=>true});
  const o={...s,jobId:token('d')};const fragile={...route,type:'fragile'};
  let proof=true;
  const wrapped=prefix=>({query:(...args)=>c.query(...args),tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
    const r=await t.query(sql,args);if(sql.startsWith(prefix))proof=false;return r;
  }}))});
  assert.equal((await startParcel(wrapped('INSERT INTO regal_inventory_slots'),o,fragile,at(0),()=>true,false,()=>proof)).code,'monitorRequired');
  assert.equal(await activeParcel(c,'alice',a,s.shiftId),null);
  proof=true;assert.equal((await startParcel(c,o,fragile,at(0),()=>true,false,()=>true)).code,'started');
  assert.equal((await markFragileDamaged(wrapped("UPDATE regal_courier_jobs SET state='damaged'"),o,()=>proof)).code,'monitorRequired');
  assert.equal((await activeParcel(c,'alice',a,s.shiftId)).jobId,o.jobId);
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);
  proof=true;assert.equal((await finishParcel(wrapped("UPDATE regal_courier_jobs SET state='paid'"),o,at(100),()=>proof?'intact':null)).code,'monitorRequired');
  assert.equal((await activeParcel(c,'alice',a,s.shiftId)).jobId,o.jobId);
  assert.equal(await require('../packages/rp/economy/cash').readCash(c,'alice',a),'125');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_migrations WHERE version=53')).rows[0].n,1);
});
