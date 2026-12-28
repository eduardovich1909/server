'use strict';
// Real PostgreSQL regression. Existing domain-test points below are
// synthetic SQL fixture coordinates only; not a measured GTA location or
// permission to activate a job. No game runtime/mocked pg transport is used.
const test=require('node:test'),assert=require('node:assert/strict');
const url=process.env.REGAL_DISPOSABLE_JOBSGUARD_PG_URL;
const hex=c=>c.repeat(32);
const point=x=>({x,y:0,z:30,dimension:0});
// Reuse fixture terms from delivery-parcels.test.cjs and construction-domain.test.cjs.
const parcelRoute={id:'documents',pickup:{x:1,y:2,z:3,dimension:0},dropoff:{x:100,y:2,z:3,dimension:0},reward:'150',xp:5,minSeconds:30,maxSeconds:900};
const office=point(0),materialRoute={id:'bricks',material:'Кирпич',pickup:point(20),site:point(80),reward:'150',xp:10,minCarrySeconds:5,buildSeconds:3,maxSeconds:120};
const at=p=>()=>({health:100,position:p,dimension:p.dimension});
const ledger=async(c,characterId,source)=>(await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE character_id=$1 AND source=$2',[characterId,source])).rows[0].n;
// The actual production DB adapter owns BEGIN/COMMIT/ROLLBACK. Inject only
// after the application callback actually returned a successful paid receipt.
// The callback's own SQL sees its uncommitted writes; no commit is submitted
// until the original adapter invokes its supplied synchronous final guard.
function boundary(c,destination,inspect){
 let live=true,crossings=0,armed=true;
 const scoped={query:c.query,tx:(fn,guard)=>c.tx(async tx=>{
   const out=await fn(tx);
   if(armed&&out.code==='paid'){
      assert.equal(typeof guard,'function','missing final transaction guard');
      await inspect(tx,out);
      armed=false;live=false;crossings++;
   }
   return out;
 },guard)};
 return {scoped,current:()=>live?at(destination)():null,crossings:()=>crossings,restore(){live=true;}};
}
test('real PostgreSQL jobs: revoked payout rollback and exact-once retry',{skip:!url,timeout:60000},async t=>{
 const {Client}=require('pg');
 const {connect}=require('../packages/rp/characters/database');
 const C=require('../packages/rp/jobs/courier'),S=require('../packages/rp/jobs/shifts'),P=require('../packages/rp/jobs/parcels'),D=require('../packages/rp/jobs/construction');
 const {snapshot}=require('../packages/rp/inventory/move'),{readCash}=require('../packages/rp/economy/cash');
 const config={bind:'127.0.0.1',announce:false};
 const opts=require('../packages/rp/characters/domain').testConfig(url,config);
 assert.ok([35432,55432].includes(opts.port),'Expected dedicated loopback CI/regression port');
 assert.equal(opts.user,'regal_ci');
 const probe=new Client(opts);await probe.connect();
 try{assert.equal((await probe.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use a new empty isolated fixture');}finally{await probe.end();}
 const a=connect(url,config),b=connect(url,config);
 try{
  const store=await a.store(),c=store.connection;
  // The second real pool observes committed rows independently.
  const reader=(await b.store()).connection;
  await C.prepareCourier(c);await P.prepareParcels(c);await D.prepare(c);
  const x={owner:'guard-courier',characterId:(await store.create('guard-courier','guard-courier','Анна','Север')).id};
  const y={owner:'guard-builder',characterId:(await store.create('guard-builder','guard-builder','Игорь','Савинов')).id};
  await t.test('courier: stale paid callback rolls back ledger, XP and parcel; fresh payment once',async()=>{
   const order={...x,shiftId:hex('a'),jobId:hex('b')},shift={...x,shiftId:order.shiftId,transport:'walk'};
   assert.equal((await S.startShift(c,shift)).code,'started');
   assert.equal((await P.startParcel(c,order,parcelRoute,at(parcelRoute.pickup))).code,'started');
   await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[order.jobId]);
   const before=await snapshot(reader,x.owner,x.characterId);
   assert.equal(before.items.length,1);assert.equal(before.items[0].parcelJobId,order.jobId);
   const f=boundary(c,parcelRoute.dropoff,async(tx,r)=>{
     assert.equal(r.receipt.reward,'150');assert.equal(await ledger(tx,x.characterId,'job:delivery'),1);
     assert.equal((await tx.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[order.jobId])).rows[0].state,'paid');
     assert.equal((await tx.query('SELECT count(*)::int AS n FROM regal_inventory_slots WHERE parcel_job_id=$1',[order.jobId])).rows[0].n,0);
  });
  assert.equal((await P.finishParcel(f.scoped,order,f.current)).code,'position');assert.equal(f.crossings(),1);
  assert.equal(await readCash(reader,x.owner,x.characterId),'0');assert.equal(await P.professionXp(reader,x.owner,x.characterId),'0');
  assert.equal(await ledger(reader,x.characterId,'job:delivery'),0);
  assert.deepEqual(await snapshot(reader,x.owner,x.characterId),before);
  assert.equal((await P.readSettlement(reader,order)).status,'active');
  f.restore();
  const paid=await P.finishParcel(f.scoped,order,f.current);
  assert.deepEqual(paid,{code:'paid',receipt:{jobId:order.jobId,reward:'150',xp:5,balanceAfter:'150'}});
  assert.deepEqual(await P.finishParcel(f.scoped,order,f.current),{code:'replayed',receipt:paid.receipt});
  assert.equal(await readCash(reader,x.owner,x.characterId),'150');assert.equal(await P.professionXp(reader,x.owner,x.characterId),'5');
  assert.equal(await ledger(reader,x.characterId,'job:delivery'),1);assert.equal((await snapshot(reader,x.owner,x.characterId)).items.length,0);
  const ended=await S.endShift(c,shift);assert.equal(ended.code,'ended');assert.equal(ended.report.deliveries,1);assert.equal(ended.report.earned,'150');assert.equal(ended.report.xp,'5');
  assert.equal((await P.readSettlement(reader,order)).status,'paid');
  });

  await t.test('construction: stale paid callback rolls back ledger, XP and material; fresh payment once',async()=>{
   const work={...y,shiftId:hex('c')},task={...work,taskId:hex('d')};
   assert.equal((await D.startShift(c,work,office,at(office))).code,'started');
   assert.equal((await D.pickup(c,task,materialRoute,at(materialRoute.pickup))).code,'started');
   await c.query("UPDATE regal_construction_tasks SET started_at=clock_timestamp()-interval '15 seconds' WHERE task_id=$1",[task.taskId]);
   const g=boundary(c,materialRoute.site,async(tx,r)=>{
     assert.equal(r.receipt.reward,'150');assert.equal(await ledger(tx,y.characterId,'job:construction'),1);
     assert.equal((await tx.query('SELECT state FROM regal_construction_tasks WHERE task_id=$1',[task.taskId])).rows[0].state,'paid');
  });
  // Controlled fixture build proof—not a GTA animation observation.
  const proof=()=>true;
  assert.equal((await D.finish(g.scoped,task,g.current,proof)).code,'position');assert.equal(g.crossings(),1);
  assert.equal(await readCash(reader,y.owner,y.characterId),'0');assert.equal(await D.experience(reader,y.owner,y.characterId),'0');
  assert.equal(await ledger(reader,y.characterId,'job:construction'),0);
  const carrying=await D.activeTask(reader,y.owner,y.characterId,work.shiftId);
  assert.equal(carrying.taskId,task.taskId);assert.equal(carrying.material,materialRoute.material);
  assert.equal((await D.readReceipt(reader,task)).status,'carrying');
  g.restore();const built=await D.finish(g.scoped,task,g.current,proof);
  assert.deepEqual(built,{code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'}});
  assert.deepEqual(await D.finish(g.scoped,task,g.current,proof),{code:'replayed',receipt:built.receipt});
  assert.equal(await readCash(reader,y.owner,y.characterId),'150');assert.equal(await D.experience(reader,y.owner,y.characterId),'10');
  assert.equal(await ledger(reader,y.characterId,'job:construction'),1);assert.equal(await D.activeTask(reader,y.owner,y.characterId,work.shiftId),null);
  const closed=await D.endShift(c,work,at(office));assert.equal(closed.code,'ended');assert.equal(closed.report.completed,1);assert.equal(closed.report.earned,'150');assert.equal(closed.report.xp,'10');
  assert.equal((await D.readReceipt(reader,task)).status,'paid');
  });
 }finally{await Promise.all([a.close(),b.close()]);}
});
