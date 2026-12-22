'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {readCash}=require('../packages/rp/economy/cash');
const {prepareCourier,startDelivery,finishDelivery,activeDelivery}=require('../packages/rp/jobs/courier');
const {prepareShifts,startShift,activeShift,endShift}=require('../packages/rp/jobs/shifts');
const {prepareParcels,startParcel,activeParcel,finishParcel,professionXp}=require('../packages/rp/jobs/parcels');
const {snapshot}=require('../packages/rp/inventory/move');
const url=process.env.REGAL_DISPOSABLE_COURIER_PG_URL,config={bind:'127.0.0.1',announce:false};
const route={id:'fixture',pickup:{x:0,y:0,z:0,dimension:0},dropoff:{x:100,y:0,z:0,dimension:0},reward:'250',minSeconds:30,maxSeconds:900};
const player=point=>({position:point,dimension:point.dimension,health:100});
const order=(id,key)=>({owner:'alice',characterId:id,jobId:key.repeat(32)});
test('real PostgreSQL: only one active job and one payment across independent connections and restart',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,config));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,config),y=connect(url,config);
  let id,o,earned,shiftRequest,endedShift,shiftJob,shiftReceipt;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);const c=a.connection,d=b.connection;
    await Promise.all([prepareCourier(c),prepareCourier(d)]);
    id=(await a.create('alice','courier-a','Ирина','Пряхина')).id;
    const starts=await Promise.all([startDelivery(c,order(id,'a'),route,()=>player(route.pickup)),startDelivery(d,order(id,'b'),route,()=>player(route.pickup))]);
    assert.deepEqual(starts.map(r=>r.code).sort(),['active','started']);
    assert.deepEqual(starts[0].job,starts[1].job);
    o={owner:'alice',characterId:id,jobId:starts[0].job.jobId};
    assert.equal((await activeDelivery(d,'alice',id)).jobId,o.jobId);
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[o.jobId]);
    const payments=await Promise.all([finishDelivery(c,o,()=>player(route.dropoff)),finishDelivery(d,o,()=>player(route.dropoff))]);
    assert.deepEqual(payments.map(r=>r.code).sort(),['paid','replayed']);
    earned=payments[0].receipt;
    assert.deepEqual(payments[1].receipt,earned);
    assert.equal(await readCash(c,'alice',id),'250');
    assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='job:courier'")).rows[0].n,1);
    await Promise.all([prepareShifts(c),prepareShifts(d)]);
    const request=key=>({owner:'alice',characterId:id,shiftId:key.repeat(32),transport:'walk'});
    const opened=await Promise.all([startShift(c,request('c')),startShift(d,request('d'))]);
    assert.deepEqual(opened.map(r=>r.code).sort(),['active','started']);assert.deepEqual(opened[0].shift,opened[1].shift);
    shiftRequest={owner:'alice',characterId:id,shiftId:opened[0].shift.shiftId};
    assert.deepEqual(await activeShift(d,'alice',id),opened[0].shift);
    await Promise.all([prepareParcels(c),prepareParcels(d)]);
    const create=key=>({...shiftRequest,jobId:key.repeat(32)});
    const parcels=await Promise.all([startParcel(c,create('e'),{...route,xp:5},()=>player(route.pickup)),startParcel(d,create('f'),{...route,xp:5},()=>player(route.pickup))]);
    assert.deepEqual(parcels.map(r=>r.code).sort(),['active','started']);assert.deepEqual(parcels[0].job,parcels[1].job);
    shiftJob={...shiftRequest,jobId:parcels[0].job.jobId};
    assert.equal((await activeParcel(d,'alice',id,shiftRequest.shiftId)).jobId,shiftJob.jobId);
    assert.equal((await snapshot(c,'alice',id)).items.filter(i=>i.parcelJobId===shiftJob.jobId).length,1);
    assert.deepEqual(await finishDelivery(c,shiftJob,()=>player(route.dropoff)),{code:'denied'});
    assert.deepEqual(await endShift(d,shiftRequest),{code:'busy'});
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[shiftJob.jobId]);
    const shifted=await Promise.all([finishParcel(c,shiftJob,()=>player(route.dropoff)),finishParcel(d,shiftJob,()=>player(route.dropoff))]);
    assert.deepEqual(shifted.map(r=>r.code).sort(),['paid','replayed']);assert.deepEqual(shifted[0].receipt,shifted[1].receipt);
    shiftReceipt=shifted[0].receipt;assert.equal(await professionXp(d,'alice',id),'5');
    assert.equal((await snapshot(c,'alice',id)).items.filter(i=>i.item==='delivery_parcel').length,0);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='job:delivery'")).rows[0].n,1);
    const ended=await Promise.all([endShift(c,shiftRequest),endShift(d,shiftRequest)]);
    assert.deepEqual(ended.map(r=>r.code).sort(),['ended','replayed']);assert.deepEqual(ended[0].report,ended[1].report);
    endedShift=ended.find(r=>r.code==='ended');assert.equal(endedShift.report.deliveries,1);assert.equal(endedShift.report.earned,'250');assert.equal(endedShift.report.xp,'5');
    assert.equal(await readCash(d,'alice',id),'500'); // legacy payout is excluded from shift report, not from balance

  }finally{await Promise.all([x.close(),y.close()]);}
  const reboot=connect(url,config);
  try{
    const a=await reboot.store();assert.equal(await readCash(a.connection,'alice',id),'500');
    assert.deepEqual(await endShift(a.connection,shiftRequest),{...endedShift,code:'replayed'});
    assert.equal(await activeShift(a.connection,'alice',id),null);
    assert.deepEqual(await finishDelivery(a.connection,o,()=>null),{code:'replayed',receipt:earned});
    assert.deepEqual(await finishParcel(a.connection,shiftJob,()=>null),{code:'replayed',receipt:shiftReceipt});
    assert.equal(await professionXp(a.connection,'alice',id),'5');
  }finally{await reboot.close();}
});
