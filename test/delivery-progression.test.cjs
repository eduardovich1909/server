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
        const v={id:++id,model,position,dimension,heading,occupants:[],getOccupants(){return this.occupants;},destroy(){pool.delete(this.id);}};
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
