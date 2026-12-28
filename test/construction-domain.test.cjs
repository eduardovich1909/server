'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const D=require('../packages/rp/jobs/construction');
const {prepareShifts,startShift}=require('../packages/rp/jobs/shifts');
const {startDelivery}=require('../packages/rp/jobs/courier');
const {readCash}=require('../packages/rp/economy/cash');
const p=x=>({x,y:0,z:30,dimension:0});
const actor=(x,extra={})=>()=>({health:100,position:p(x),dimension:0,...extra});
const hex=c=>c.repeat(32);
const office=p(0),route={id:'bricks',material:'Кирпич',pickup:p(20),site:p(80),reward:'150',xp:10,minCarrySeconds:5,buildSeconds:3,maxSeconds:120};
const proof=()=>true;
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await D.prepare(c);await D.prepare(c);const store=new Store(c),id=(await store.create('alice','build-a','Анна','Север')).id,other=(await store.create('bob','build-b','Игорь','Савинов')).id;
 const shift={owner:'alice',characterId:id,shiftId:hex('a')},task={...shift,taskId:hex('b')};
 const age=async(taskId=task.taskId,seconds=15)=>c.query("UPDATE regal_construction_tasks SET started_at=clock_timestamp()-$2::int*interval '1 second' WHERE task_id=$1",[taskId,seconds]);
 return {c,id,other,shift,task,age};
}
test('construction shift and carried material are durable, guarded, paid exactly once, closed by foreman',async t=>{
 const f=await fixture(t),{c,id,shift,task}=f;
 assert.equal((await D.startShift(c,shift,office,actor(20))).code,'position');
 assert.equal((await D.startShift(c,shift,office,actor(0))).code,'started');
 assert.equal((await D.startShift(c,shift,office,actor(0))).code,'replayed');
 assert.equal((await D.startShift(c,{...shift,shiftId:hex('c')},office,actor(0))).code,'active');
 assert.equal((await D.pickup(c,task,route,actor(20,{vehicle:{}}))).code,'position');
 assert.equal((await D.pickup(c,task,route,actor(20))).code,'started');
 const recovered=await D.activeTask(c,'alice',id,shift.shiftId);assert.equal(recovered.taskId,task.taskId);assert.equal(recovered.material,route.material);
 assert.equal(await D.activeTask(c,'bob',id,shift.shiftId),null);
 assert.equal((await D.pickup(c,{...task,taskId:hex('d')},route,actor(20))).code,'active');
 assert.equal((await D.endShift(c,shift,actor(0))).code,'busy');
 assert.equal((await D.prepareBuild(c,task,actor(80))).code,'tooSoon');
 await f.age();
 assert.equal((await D.prepareBuild(c,task,actor(80,{dimension:1}))).code,'position');
 assert.equal((await D.prepareBuild(c,task,actor(80))).code,'ready');
 assert.equal((await D.finish(c,task,actor(80),()=>false)).code,'proofRequired');
 assert.equal(await readCash(c,'alice',id),'0');
 const r=await D.finish(c,task,actor(80),proof);assert.equal(r.code,'paid');assert.equal(r.receipt.reward,'150');assert.equal(r.receipt.xp,10);
 assert.deepEqual((await D.finish(c,task,actor(80),proof)).receipt,r.receipt);
 assert.equal(await D.experience(c,'alice',id),'10');assert.equal(await readCash(c,'alice',id),'150');
 assert.equal((await D.endShift(c,shift,actor(80))).code,'position');
 const end=await D.endShift(c,shift,actor(0));assert.equal(end.code,'ended');assert.equal(end.report.completed,1);assert.equal(end.report.earned,'150');assert.equal(end.report.xp,'10');
 assert.deepEqual((await D.endShift(c,shift,actor(0))).report,end.report);
 assert.equal(await D.activeShift(c,'alice',id),null);
});
test('revoked native proof after ledger mutation rolls back cash and task, expired material earns nothing',async t=>{
 const {c,id,shift,task,age}=await fixture(t);
 await D.startShift(c,shift,office,actor(0));await D.pickup(c,task,route,actor(20));await age();
 let valid=true;const intercepted={query:(...a)=>c.query(...a),tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.startsWith('INSERT INTO regal_cash_ledger'))valid=false;return r;}}))};
 assert.equal((await D.finish(intercepted,task,actor(80),()=>valid)).code,'proofRequired');
 assert.equal(await readCash(c,'alice',id),'0');assert.equal((await D.activeTask(c,'alice',id,shift.shiftId)).taskId,task.taskId);
 await age(task.taskId,180);assert.equal((await D.finish(c,task,actor(80),proof)).code,'expired');
 assert.equal((await D.endShift(c,shift,actor(0))).report.earned,'0');
});
test('construction and courier durable shift and trial acquisition cannot overlap',async t=>{
 const {c,id,shift}=await fixture(t);await prepareShifts(c);
 const courier={owner:'alice',characterId:id,shiftId:hex('c'),transport:'walk'};
 const trial={owner:'alice',characterId:id,jobId:hex('d')},delivery={id:'docs',pickup:p(20),dropoff:p(80),reward:'100',minSeconds:10,maxSeconds:120};
 assert.equal((await D.startShift(c,shift,office,actor(0))).code,'started');
 assert.equal((await startShift(c,courier)).code,'activityBusy');
 assert.equal((await startDelivery(c,trial,delivery,actor(20))).code,'busy');
 await D.endShift(c,shift,actor(0));assert.equal((await startShift(c,courier)).code,'started');
 assert.equal((await D.startShift(c,{...shift,shiftId:hex('e')},office,actor(0))).code,'activityBusy');
});
test('material terms and identities fail closed; construction flags default off',async t=>{
 const {c,shift,task}=await fixture(t);assert.equal(D.validRoute({...route,site:p(22)},office),false);assert.equal(D.validRoute({...route,reward:'0'},office),false);
 assert.equal((await D.startShift(c,{...shift,owner:'bob'},office,actor(0))).code,'denied');
 assert.equal((await D.pickup(c,task,route,actor(20))).code,'denied');
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_CONSTRUCTION_ENABLED,false);
});
test('closed options require explicit flag/auth, private DB, exact foreman and non-overlapping site points',()=>{
 const env={REGAL_CONSTRUCTION_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_CONSTRUCTION_FOREMAN:JSON.stringify({...office,heading:90}),REGAL_CONSTRUCTION_ROUTES:JSON.stringify([route])};
 const cfg={bind:'127.0.0.1',announce:false};
 assert.equal(D.options(env,cfg).routes[0].material,'Кирпич');
 for(const e of [{REGAL_CONSTRUCTION_ENABLED:'0'},{REGAL_AUTH_ENABLED:'0'},{REGAL_COURIER_ENABLED:'1'},{REGAL_QA_DATABASE_URL:'x'},{REGAL_CONSTRUCTION_ROUTES:JSON.stringify([route,{...route,id:'two',site:p(84)}])},{REGAL_CONSTRUCTION_ROUTES:'[]'}])assert.equal(D.options({...env,...e},cfg),null);
 assert.equal(D.options(env,{...cfg,announce:true}),null);
});
test('shared exam coordinator denies active construction; ending shift releases it',async t=>{
 const {c,id,shift}=await fixture(t);await D.startShift(c,shift,office,actor(0));
 const {createCoordinator}=require('../packages/rp/vehicles/shared-activities'),p={};
 const coordinator=createCoordinator({getStore:async()=>({connection:c}),getContext:()=>({owner:'alice',characterId:id})});
 let lease=coordinator.acquire(p,'exam');assert.equal(await coordinator.checkExam(lease),'activeShift');coordinator.release(lease);
 await D.endShift(c,shift,actor(0));lease=coordinator.acquire(p,'exam');assert.equal(await coordinator.checkExam(lease),'ready');coordinator.release(lease);
});
const url=process.env.REGAL_DISPOSABLE_CONSTRUCTION_PG_URL;
test('real PostgreSQL construction: concurrent shift vs courier, concurrent pickup and payout, durable restart',{skip:!url},async()=>{
 const {Client}=require('pg'),{connect}=require('../packages/rp/characters/database'),{testConfig}=require('../packages/rp/characters/domain'),{endShift}=require('../packages/rp/jobs/shifts');
 const config={bind:'127.0.0.1',announce:false},probe=new Client(testConfig(url,config));await probe.connect();
 try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}finally{await probe.end();}
 const a=connect(url,config),b=connect(url,config);let id,shift,task,expected,final;
 try{
  const [s1,s2]=await Promise.all([a.store(),b.store()]),c=s1.connection,d=s2.connection;
  await Promise.all([D.prepare(c),D.prepare(d),prepareShifts(d)]);
  id=(await s1.create('fixture','construction-race','Анна','Север')).id;
  shift={owner:'fixture',characterId:id,shiftId:hex('a')};
  const courier={...shift,shiftId:hex('c'),transport:'walk'};
  const starts=await Promise.all([D.startShift(c,shift,office,actor(0)),startShift(d,courier)]);
  assert.deepEqual(starts.map(r=>r.code).sort(),['activityBusy','started']);
  if(starts[1].code==='started'){assert.equal((await endShift(d,courier)).code,'ended');assert.equal((await D.startShift(c,shift,office,actor(0))).code,'started');}
  const picked=await Promise.all([D.pickup(c,{...shift,taskId:hex('b')},route,actor(20)),D.pickup(d,{...shift,taskId:hex('d')},route,actor(20))]);
  assert.deepEqual(picked.map(r=>r.code).sort(),['active','started']);assert.equal(picked[0].task.taskId,picked[1].task.taskId);
  task={...shift,taskId:picked[0].task.taskId};assert.equal((await D.activeTask(d,'fixture',id,shift.shiftId)).taskId,task.taskId);
  await c.query("UPDATE regal_construction_tasks SET started_at=clock_timestamp()-interval '15 seconds' WHERE task_id=$1",[task.taskId]);
  const paid=await Promise.all([D.finish(c,task,actor(80),proof),D.finish(d,task,actor(80),proof)]);
  assert.deepEqual(paid.map(r=>r.code).sort(),['paid','replayed']);expected=paid[0].receipt;assert.deepEqual(expected,paid[1].receipt);
  assert.equal(await readCash(d,'fixture',id),'150');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='job:construction'")).rows[0].n,1);
  const closed=await Promise.all([D.endShift(c,shift,actor(0)),D.endShift(d,shift,actor(0))]);assert.deepEqual(closed.map(r=>r.code).sort(),['ended','replayed']);final=closed[0].report;assert.deepEqual(final,closed[1].report);
 }finally{await Promise.all([a.close(),b.close()]);}
 const reopened=connect(url,config);
 try{const c=(await reopened.store()).connection;await D.prepare(c);assert.equal(await D.experience(c,'fixture',id),'10');assert.equal(await readCash(c,'fixture',id),'150');assert.deepEqual((await D.finish(c,task,actor(80),proof)).receipt,expected);assert.deepEqual((await D.endShift(c,shift,actor(0))).report,final);}finally{await reopened.close();}
});

test('exact receipt recovery is a single read-only SELECT; ownership and durable historical state enforced',async t=>{
 const {c,id,shift,task,age}=await fixture(t);await D.startShift(c,shift,office,actor(0));await D.pickup(c,task,route,actor(20));await age();
 const seen=[];const readOnly={query:(sql,args)=>{seen.push(sql);assert.match(sql,/^SELECT /);return c.query(sql,args);},tx:()=>assert.fail('read only')};
 assert.deepEqual(await D.readReceipt(readOnly,task),{code:'receipt',status:'carrying',shiftId:task.shiftId,taskId:task.taskId});
 const paid=await D.finish(c,task,actor(80),proof);assert.equal(paid.code,'paid');
 await D.endShift(c,shift,actor(0));
 assert.deepEqual(await D.readReceipt(readOnly,task),{code:'receipt',status:'paid',shiftId:task.shiftId,taskId:task.taskId,receipt:paid.receipt});
 for(const input of [{...task,owner:'bob'},{...task,shiftId:hex('d')},{...task,taskId:hex('e')}])assert.equal((await D.readReceipt(readOnly,input)).code,'denied');
 assert.equal(seen.length,5);assert.equal(await readCash(c,'alice',id),'150');
 assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='job:construction'")).rows[0].n,1);
});
