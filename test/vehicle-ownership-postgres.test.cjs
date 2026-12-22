'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const url=process.env.REGAL_DISPOSABLE_VEHICLE_PG_URL,conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL: ownership persists and one acquisition cannot be recorded twice across connections',{skip:!url},async()=>{
  const {prepareOwnership,recordAcquisition,listOwned}=require('../packages/rp/vehicles/ownership');
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  } finally {await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let id,otherId,vehicle;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);
    await Promise.all([prepareOwnership(a.connection),prepareOwnership(b.connection)]);
    id=(await a.create('alice','vehicle-a','Ирина','Пряхина')).id;
    otherId=(await b.create('bob','vehicle-b','Игорь','Савинов')).id;
    const receipt={acquisitionKey:'external:fixture01',model:'sultan'};
    const results=await Promise.all([
      recordAcquisition(a.connection,{...receipt,owner:'alice',characterId:id}),
      recordAcquisition(b.connection,{...receipt,owner:'alice',characterId:id})
    ]);
    assert.deepEqual(results.map(x=>x.code).sort(),['recorded','replayed']);
    vehicle=results[0].vehicle;assert.deepEqual(results[1].vehicle,vehicle);
    const contested={...receipt,acquisitionKey:'external:fixture02'};
    const concurrent=await Promise.all([
      recordAcquisition(a.connection,{...contested,owner:'alice',characterId:id}),
      recordAcquisition(b.connection,{...contested,owner:'bob',characterId:otherId})
    ]);
    assert.deepEqual(concurrent.map(x=>x.code).sort(),['conflict','recorded']);
    assert.deepEqual(concurrent.find(x=>x.code==='conflict'),{code:'conflict'});
  } finally {await Promise.all([x.close(),y.close()]);}
  const newPool=connect(url,conf);
  try{
    const a=await newPool.store();
    const [mine,other]=await Promise.all([listOwned(a.connection,'alice',id),listOwned(a.connection,'bob',otherId)]);
    assert.deepEqual(mine.vehicles[0],vehicle);
    assert.equal(mine.vehicles.length+other.vehicles.length,2);
    assert.equal(await listOwned(a.connection,'bob',id),null);
    const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');
    const session={};
    const handle={};
    let nativeCalls=0;
    const lifecycle=createLifecycle(a.connection,{
      isCurrent:p=>p.session===session,
      spawn:()=>(nativeCalls++,handle),
      destroy:h=>h===handle
    });
    const args={owner:'alice',characterId:id,id:vehicle.id,session};
    assert.deepEqual(await lifecycle.spawn({...args,owner:'bob'}),{code:'denied'});
    const receipts=await Promise.all([lifecycle.spawn(args),lifecycle.spawn(args)]);
    assert.deepEqual(receipts.map(r=>r.code).sort(),['already_active','spawned']);
    assert.equal(nativeCalls,1);
    assert.deepEqual(await lifecycle.returnVehicle(args),{code:'returned'});
    assert.deepEqual(await listOwned(a.connection,'alice',id),mine);
  } finally {await newPool.close();}
});
