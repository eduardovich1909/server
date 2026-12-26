'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {readCash}=require('../packages/rp/economy/cash');
const {prepareCourier,startDelivery,finishDelivery,activeDelivery}=require('../packages/rp/jobs/courier');
const route={id:'fixture',pickup:{x:0,y:0,z:0,dimension:0},dropoff:{x:100,y:0,z:0,dimension:0},reward:'250',minSeconds:30,maxSeconds:900};
const player=(point)=>({position:point,dimension:point.dimension,health:100});
const order=(id,key='a'.repeat(32),owner='alice')=>({owner,characterId:id,jobId:key});
async function fixture(t){
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareCourier(c);await prepareCourier(c);
  const a=await new Store(c).create('alice','create-a','Ирина','Пряхина');
  const b=await new Store(c).create('bob','create-b','Игорь','Савинов');
  return {c,a:a.id,b:b.id};
}
const age=(c,id,seconds)=>c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-($2::int * interval '1 second') WHERE job_id=$1",[id,seconds]);
test('pickup requires server route and live selected on-foot player; one active job persists',async t=>{
  const {c,a,b}=await fixture(t);const o=order(a);
  assert.equal(await activeDelivery(c,'alice',a),null);
  assert.deepEqual(await startDelivery(c,o,route,()=>player(route.dropoff)),{code:'position'});
  assert.deepEqual(await startDelivery(c,o,route,()=>({...player(route.pickup),vehicle:{}})),{code:'position'});
  assert.deepEqual(await startDelivery(c,o,{...route,reward:'0'},()=>player(route.pickup)),{code:'invalid'});
  assert.deepEqual(await startDelivery(c,o,{...route,dropoff:route.pickup},()=>player(route.pickup)),{code:'invalid'});
  assert.deepEqual(await startDelivery(c,order(a,o.jobId,'bob'),route,()=>player(route.pickup)),{code:'denied'});
  const started=await startDelivery(c,o,route,()=>player(route.pickup));
  assert.equal(started.code,'started');
  assert.equal(started.job.reward,'250');
  assert.equal(started.job.jobId,o.jobId);
  assert.deepEqual(await activeDelivery(c,'alice',a),started.job);
  assert.equal(await activeDelivery(c,'bob',a),null);
  assert.deepEqual(await startDelivery(c,order(a,'b'.repeat(32)),route,()=>player(route.pickup)),{code:'active',job:started.job});
  assert.deepEqual(await startDelivery(c,order(b,o.jobId,'bob'),route,()=>player(route.pickup)),{code:'conflict'});
});
test('delivery requires elapsed time and native destination; exact payout and replay are atomic',async t=>{
  const {c,a}=await fixture(t);const o=order(a);
  await startDelivery(c,o,route,()=>player(route.pickup));
  assert.deepEqual(await finishDelivery(c,o,()=>player(route.dropoff)),{code:'tooSoon'});
  await age(c,o.jobId,40);
  assert.deepEqual(await finishDelivery(c,o,()=>player({...route.dropoff,dimension:1})),{code:'position'});
  assert.deepEqual(await finishDelivery(c,o,()=>null),{code:'position'});
  assert.deepEqual(await finishDelivery(c,order(a,o.jobId,'bob'),()=>player(route.dropoff)),{code:'denied'});
  assert.equal(await readCash(c,'alice',a),'0');
  const paid=await finishDelivery(c,o,()=>player(route.dropoff));
  assert.deepEqual(paid,{code:'paid',receipt:{jobId:o.jobId,reward:'250',balanceAfter:'250'}});
  assert.deepEqual(await finishDelivery(c,o,()=>null),{code:'replayed',receipt:paid.receipt});
  assert.equal(await readCash(c,'alice',a),'250');
  assert.equal(await activeDelivery(c,'alice',a),null);
});
test('expired jobs cannot pay or block the next job',async t=>{
  const {c,a}=await fixture(t);const o=order(a);
  await startDelivery(c,o,route,()=>player(route.pickup));
  await age(c,o.jobId,901);
  assert.deepEqual(await finishDelivery(c,o,()=>player(route.dropoff)),{code:'expired'});
  assert.equal(await readCash(c,'alice',a),'0');
  assert.equal((await startDelivery(c,order(a,'b'.repeat(32)),route,()=>player(route.pickup))).code,'started');
});
test('a pre-existing cash operation key cannot create a paid courier receipt',async t=>{
  const {c,a}=await fixture(t);const o=order(a);
  await startDelivery(c,o,route,()=>player(route.pickup));await age(c,o.jobId,40);
  const {applyCash}=require('../packages/rp/economy/cash');
  const op={owner:'alice',characterId:a,operationKey:'courier:'+o.jobId,source:'job:courier',delta:'250'};
  assert.equal((await applyCash(c,op)).code,'applied');
  assert.deepEqual(await finishDelivery(c,o,()=>player(route.dropoff)),{code:'conflict'});
  assert.equal(await readCash(c,'alice',a),'250');
  assert.equal((await activeDelivery(c,'alice',a)).jobId,o.jobId);
});
test('trial start and expiry transition roll back when current pickup is lost during awaited SQL',async t=>{
 const {c,a,b}=await fixture(t);
 function revokeAfter(predicate,context){
  return {...c,tx:fn=>c.tx(tx=>fn({query:async(...args)=>{
   const result=await tx.query(...args);if(predicate(args[0]))context.current=null;return result;
  }}))};
 }
 await t.test('new job INSERT cannot commit after actor loss',async()=>{
  const context={current:player(route.pickup)},o=order(a,'c'.repeat(32));
  const guarded=revokeAfter(sql=>sql.startsWith('INSERT INTO regal_courier_jobs'),context);
  assert.deepEqual(await startDelivery(guarded,o,route,()=>context.current),{code:'position'});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_courier_jobs WHERE job_id=$1',[o.jobId])).rows[0].n,0);
  context.current=player(route.pickup);const started=await startDelivery(c,o,route,()=>context.current);
  assert.equal(started.code,'started');assert.deepEqual(await startDelivery(c,o,route,()=>context.current),{code:'active',job:started.job});
 });
 await t.test('expiry cleanup of earlier order rolls back with revoked pickup, legitimate replacement works',async()=>{
  const context={current:player(route.pickup)},prior=order(b,'d'.repeat(32),'bob'),next=order(b,'e'.repeat(32),'bob');
  assert.equal((await startDelivery(c,prior,route,()=>context.current)).code,'started');await age(c,prior.jobId,901);
  const guarded=revokeAfter(sql=>sql.startsWith("UPDATE regal_courier_jobs j SET state='expired'"),context);
  assert.deepEqual(await startDelivery(guarded,next,route,()=>context.current),{code:'position'});
  assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[prior.jobId])).rows[0].state,'active');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_courier_jobs WHERE job_id=$1',[next.jobId])).rows[0].n,0);
  context.current=player(route.pickup);const started=await startDelivery(c,next,route,()=>context.current);
  assert.equal(started.code,'started');assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[prior.jobId])).rows[0].state,'expired');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,0);
 });
});
