'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');const {Store}=require('../packages/rp/characters/store');
const {prepareCourier,startDelivery,finishDelivery,activeDelivery}=require('../packages/rp/jobs/courier');
const {prepareShifts,startShift,activeShift,endShift}=require('../packages/rp/jobs/shifts');
const route={id:'fixture',pickup:{x:0,y:0,z:0,dimension:0},dropoff:{x:100,y:0,z:0,dimension:0},reward:'250',minSeconds:30,maxSeconds:900};
const player=p=>({position:p,dimension:p.dimension,health:100});
const shift=(id,key='a',owner='alice',transport='walk')=>({owner,characterId:id,shiftId:key.repeat(32),transport});
const job=(id,key,owner='alice')=>({owner,characterId:id,jobId:key.repeat(32)});
async function fixture(t){const db=new PGlite(); t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};await prepareCourier(c);const store=new Store(c);const a=(await store.create('alice','create-a','Ирина','Пряхина')).id;const b=(await store.create('bob','create-b','Игорь','Савинов')).id;return {c,a,b};}
const age=(c,id,s)=>c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-($2::int * interval '1 second') WHERE job_id=$1",[id,s]);
test('migration preserves an existing trial delivery, and no new shift is implicit',async t=>{
 const {c,a}=await fixture(t);const o=job(a,'c');const started=await startDelivery(c,o,route,()=>player(route.pickup));
 await prepareShifts(c);await prepareShifts(c);
 assert.deepEqual(await activeDelivery(c,'alice',a),started.job);assert.equal(await activeShift(c,'alice',a),null);
 assert.deepEqual((await c.query('SELECT delivery_shift_id,delivery_xp FROM regal_courier_jobs WHERE job_id=$1',[o.jobId])).rows[0],{delivery_shift_id:null,delivery_xp:0});
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_migrations WHERE version=50')).rows[0].n,1);
});
test('only one shift per character, scoped to owner and replayed without reopening',async t=>{
 const {c,a,b}=await fixture(t);await prepareShifts(c);const first=shift(a);
 assert.deepEqual(await startShift(c,shift(a,'a','alice','scooter')),{code:'invalid'});
 assert.deepEqual(await startShift(c,shift(a,'a','bob')),{code:'denied'});
 const start=await startShift(c,first);assert.equal(start.code,'started');assert.equal(start.shift.shiftId,first.shiftId);assert.equal(start.shift.transport,'walk');assert.equal(start.shift.state,'active');
 assert.deepEqual(await startShift(c,first),{code:'replayed',shift:start.shift});
 assert.deepEqual(await startShift(c,shift(a,'b')),{code:'active',shift:start.shift});
 assert.deepEqual(await startShift(c,shift(b,'a','bob')),{code:'conflict'});
 assert.equal(await activeShift(c,'bob',a),null);assert.deepEqual(await activeShift(c,'alice',a),start.shift);
 assert.deepEqual(await endShift(c,{...first,owner:'bob'}),{code:'denied'});
 const ended=await endShift(c,first);assert.equal(ended.code,'ended');assert.equal(ended.shift.state,'ended');assert.deepEqual(ended.report,{deliveries:0,earned:'0',xp:'0',seconds:ended.report.seconds});assert.ok(Number.isInteger(ended.report.seconds)&&ended.report.seconds>=0);
 const newer=await startShift(c,shift(a,'b'));assert.equal(newer.code,'started');
 assert.deepEqual(await endShift(c,first),{...ended,code:'replayed'});assert.equal((await startShift(c,first)).shift.state,'ended');
 assert.deepEqual(await activeShift(c,'alice',a),newer.shift);
});
test('report counts only attached paid jobs; active jobs block ending and expired jobs do not',async t=>{
 const {c,a,b}=await fixture(t);await prepareShifts(c);const first=shift(a),s=(await startShift(c,first)).shift;await startShift(c,shift(b,'b','bob'));
 const paid=job(a,'c');await startDelivery(c,paid,route,()=>player(route.pickup));
 const assign=(j,id,xp)=>c.query('UPDATE regal_courier_jobs SET delivery_shift_id=$2, delivery_xp=$3 WHERE job_id=$1',[j.jobId,id,xp]);
 await assert.rejects(assign(paid,'b'.repeat(32),5)); // another character's shift cannot own the parcel/order
 // Historical paid fixture for the independently tested migration-50 report.
 await age(c,paid.jobId,40);assert.equal((await finishDelivery(c,paid,()=>player(route.dropoff))).code,'paid');assert.equal((await finishDelivery(c,paid,()=>null)).code,'replayed');
 await assign(paid,s.shiftId,5);assert.deepEqual(await finishDelivery(c,paid,()=>null),{code:'denied'});
 const expired=job(a,'d');await startDelivery(c,expired,route,()=>player(route.pickup));await assign(expired,s.shiftId,9);assert.deepEqual(await endShift(c,first),{code:'busy'});await age(c,expired.jobId,901);
 const done=await endShift(c,first);assert.equal(done.code,'ended');assert.equal(done.report.deliveries,1);assert.equal(done.report.earned,'250');assert.equal(done.report.xp,'5');
 assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[expired.jobId])).rows[0].state,'expired');
 assert.deepEqual(await endShift(c,first),{...done,code:'replayed'});
});
test('native authorization rechecked after storage lock and before mutation',async t=>{
 const {c,a}=await fixture(t);await prepareShifts(c);let permits=0;
 assert.deepEqual(await startShift(c,shift(a),()=>++permits===1),{code:'denied'});
 assert.equal(await activeShift(c,'alice',a),null);
 const opened=await startShift(c,shift(a));
 assert.equal(opened.code,'started');
 assert.deepEqual(await endShift(c,shift(a),()=>false),{code:'denied'});
 assert.deepEqual(await activeShift(c,'alice',a),opened.shift);
});
