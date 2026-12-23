'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {readCash}=require('../packages/rp/economy/cash');
const {prepareCourier,startDelivery,finishDelivery,activeDelivery}=require('../packages/rp/jobs/courier');
const {prepareShifts,startShift,activeShift,endShift,startVehicleShift,endVehicleShift}=require('../packages/rp/jobs/shifts');
const {prepareParcels,startParcel,activeParcel,finishParcel,professionXp,markFragileDamaged,startBatch,activeBatch,finishBatchParcel}=require('../packages/rp/jobs/parcels');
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

    // New independent owner with a genuinely observed category A exam. Exercise
    // motorized shift + protected parcel and return across PostgreSQL pools.
    const {prepareLicenses,createExamRegistry}=require('../packages/rp/driving-school/licenses');
    await prepareLicenses(c);
    const driver=(await a.create('driver','courier-driver','Павел','Романов')).id;
    const point=x=>({x,y:0,z:30,dimension:0});let tick=1000;
    const ped={health:100,position:point(0),dimension:0,seat:0},car={model:123,position:ped.position,dimension:0,velocity:{x:0,y:0,z:0},bodyHealth:1000,engineHealth:1000,getOccupant:()=>ped};ped.vehicle=car;
    const registry=createExamRegistry(c,{routes:[{id:'courier-license',category:'A',modelHash:123,maxSeconds:90,points:[point(0),point(25),point(50)]}],getContext:()=>({owner:'driver',characterId:driver}),ownsExamVehicle:(p,v)=>p===ped&&v===car,now:()=>tick});
    assert.equal((await registry.begin(ped,car,'courier-license')).code,'started');
    let exam;for(let xx=5;xx<=50;xx+=5){tick+=500;ped.position=car.position=point(xx);car.velocity.x=xx===50?0:10;exam=await registry.pulse(ped);}
    assert.equal(exam.code,'passed');
    const transport=key=>({owner:'driver',characterId:driver,shiftId:key.repeat(32),transport:'scooter'});
    const opts={authorize:()=>true,assigned:()=>true};
    const rides=await Promise.all([startVehicleShift(c,transport('1'),opts),startVehicleShift(d,transport('2'),opts)]);
    assert.deepEqual(rides.map(r=>r.code).sort(),['active','started']);
    const ride={...transport('1'),shiftId:rides[0].shift.shiftId},rideJob={...ride,jobId:'3'.repeat(32)};
    assert.equal((await startParcel(c,rideJob,{...route,xp:5},()=>player(route.pickup))).code,'transportRequired');
    const city={...route,id:'city_pg',type:'parcel',dropoff:{...route.pickup,x:route.pickup.x+1500},reward:'350',xp:10};
    assert.equal((await startParcel(c,{...ride,jobId:'4'.repeat(32)},city,()=>player(route.pickup),()=>true,true)).code,'rankRequired');
    assert.equal((await startParcel(c,rideJob,{...route,xp:100},()=>player(route.pickup),()=>true)).code,'started');
    assert.equal((await endShift(d,ride)).code,'returnRequired');
    let returned=0;const back={authorize:()=>true,returned:()=>{returned++;return true;}};
    assert.equal((await endVehicleShift(d,ride,back)).code,'busy');assert.equal(returned,0);
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[rideJob.jobId]);
    assert.equal((await finishParcel(d,rideJob,()=>player(route.dropoff))).code,'paid');
    const cityJob={...ride,jobId:'4'.repeat(32)};
    const issued=await Promise.all([startParcel(c,cityJob,city,()=>player(route.pickup),()=>true,true),startParcel(d,cityJob,city,()=>player(route.pickup),()=>true,true)]);
    assert.deepEqual(issued.map(r=>r.code).sort(),['active','started']);
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[cityJob.jobId]);
    const cityPaid=await Promise.all([finishParcel(c,cityJob,()=>player(city.dropoff)),finishParcel(d,cityJob,()=>player(city.dropoff))]);
    assert.deepEqual(cityPaid.map(r=>r.code).sort(),['paid','replayed']);assert.equal(await professionXp(c,'driver',driver),'110');
    const fragile={...route,id:'fragile_pg',type:'fragile',reward:'390',xp:10};
    const fragileJob={...ride,jobId:'5'.repeat(32)};
    assert.equal((await startParcel(c,fragileJob,fragile,()=>player(route.pickup),()=>true,false,()=>true)).code,'started');
    assert.equal((await activeParcel(d,'driver',driver,ride.shiftId)).type,'fragile');
    const damaged=await Promise.all([markFragileDamaged(c,fragileJob,()=>true),markFragileDamaged(d,fragileJob,()=>true)]);
    assert.deepEqual(damaged.map(r=>r.code),['damaged','damaged']);
    assert.equal((await finishParcel(c,fragileJob,()=>player(route.dropoff),()=>'intact')).code,'damaged');
    assert.equal(await professionXp(d,'driver',driver),'110');
    assert.equal(await readCash(d,'driver',driver),'600');
    assert.equal((await snapshot(c,'driver',driver)).items.length,0);
    // Earn rank through actual payout, then race two independent batch issuers
    // and repeat one address payment from separate connections.
    const rankJob={...ride,jobId:'6'.repeat(32)};
    assert.equal((await startParcel(c,rankJob,{...route,xp:290},()=>player(route.pickup),()=>true)).code,'started');
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[rankJob.jobId]);
    assert.equal((await finishParcel(d,rankJob,()=>player(route.dropoff))).code,'paid');
    const req={...ride,batchId:'7'.repeat(32)};
    const lines=['8','9','0'].map((k,i)=>({jobId:k.repeat(32),route:{...route,id:'batch_'+i,type:'parcel',xp:10,dropoff:{...route.dropoff,x:100+i*100},reward:'100'}}));
    const tariff={base:90,per100m:5,complexity:10};
    const price=require('../packages/rp/jobs/pricing').quoteBatch(lines.map(x=>x.route),{documents:tariff,food:tariff,parcel:tariff,fragile:tariff,batch:{base:200,per100m:8,complexity:80}});
    assert.equal(price.reward,'488');
    for(const line of lines)line.route.reward=price.lines.find(p=>p.id===line.route.id).reward;
    const batchStarts=await Promise.all([startBatch(c,req,lines,()=>player(route.pickup),()=>true),startBatch(d,req,lines,()=>player(route.pickup),()=>true)]);
    assert.deepEqual(batchStarts.map(r=>r.code).sort(),['active','started']);
    assert.equal(batchStarts[0].batch.batchId,batchStarts[1].batch.batchId);
    assert.equal((await snapshot(c,'driver',driver)).items.length,3);
    assert.equal((await activeBatch(d,'driver',driver,ride.shiftId)).jobs.length,3);
    assert.equal((await startDelivery(d,{...ride,jobId:'c'.repeat(32)},route,()=>player(route.pickup))).code,'busy');
    await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE batch_id=$1",[req.batchId]);
    for(const i of [2,0,1]){
      const q={...req,jobId:lines[i].jobId},where=()=>player(lines[i].route.dropoff);
      const paid=await Promise.all([finishBatchParcel(c,q,where),finishBatchParcel(d,q,where)]);
      assert.deepEqual(paid.map(r=>r.code).sort(),['paid','replayed']);assert.deepEqual(paid[0].receipt,paid[1].receipt);assert.equal(paid[0].receipt.reward,lines[i].route.reward);
    }
    assert.equal(await activeBatch(d,'driver',driver,ride.shiftId),null);
    assert.equal(await professionXp(c,'driver',driver),'430');
    assert.equal((await snapshot(c,'driver',driver)).items.length,0);
    const returns=await Promise.all([endVehicleShift(c,ride,back),endVehicleShift(d,ride,back)]);
    assert.deepEqual(returns.map(r=>r.code).sort(),['ended','replayed']);assert.equal(returned,1);
    assert.deepEqual(returns[0].report,returns[1].report);assert.equal(returns[0].report.earned,'1338');
    assert.equal(await activeShift(c,'driver',driver),null);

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
