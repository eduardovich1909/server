'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {readCash}=require('../packages/rp/economy/cash');
const {prepareCourier,startDelivery,finishDelivery,activeDelivery}=require('../packages/rp/jobs/courier');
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
  let id,o,earned;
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
  }finally{await Promise.all([x.close(),y.close()]);}
  const reboot=connect(url,config);
  try{
    const a=await reboot.store();assert.equal(await readCash(a.connection,'alice',id),'250');
    assert.deepEqual(await finishDelivery(a.connection,o,()=>null),{code:'replayed',receipt:earned});
  }finally{await reboot.close();}
});
