'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const f=require('../packages/rp/vehicles/fuel');
const url=process.env.REGAL_DISPOSABLE_FUEL_PG_URL,conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL fuel: concurrent creation, burn, global operation collision and rollback persist across connections',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let mine,theirs,first,firstReceipt;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);
    await Promise.all([f.prepareFuel(a.connection),f.prepareFuel(b.connection)]);
    const alice=await a.create('alice','fuel-a','Анна','Зорина');
    const bob=await b.create('bob','fuel-b','Борис','Денисов');
    async function owned(c,owner,characterId,key){
      const result=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});
      return {owner,characterId,vehicleId:result.vehicle.id};
    }
    mine=await owned(a.connection,'alice',alice.id,'fuel:alice');theirs=await owned(b.connection,'bob',bob.id,'fuel:bob');
    assert.equal(await f.readFuel(a.connection,mine),null);
    const init={...mine,capacityMl:1000,initialMl:500};
    const initialized=await Promise.all([f.initialize(a.connection,init),f.initialize(b.connection,init)]);
    assert.deepEqual(initialized.map(r=>r.code).sort(),['initialized','replayed']);
    await f.initialize(b.connection,{...theirs,capacityMl:1000,initialMl:500});
    first={...mine,operationKey:'fuel:once',requestedMl:100};
    const results=await Promise.all([f.consume(a.connection,first),f.consume(b.connection,first)]);
    assert.deepEqual(results.map(r=>r.code).sort(),['applied','replayed']);
    firstReceipt=results[0].receipt;assert.deepEqual(results[1].receipt,firstReceipt);
    const distinct=await Promise.all([
      f.consume(a.connection,{...mine,operationKey:'fuel:distinct1',requestedMl:250}),
      f.consume(b.connection,{...mine,operationKey:'fuel:distinct2',requestedMl:250})
    ]);
    assert.deepEqual(distinct.map(r=>r.receipt.consumedMl).sort((a,b)=>a-b),[150,250]);
    assert.deepEqual(await f.readFuel(a.connection,mine),{capacityMl:1000,remainingMl:0});
    const collision=await Promise.all([
      f.consume(a.connection,{...mine,operationKey:'fuel:shared',requestedMl:10}),
      f.consume(b.connection,{...theirs,operationKey:'fuel:shared',requestedMl:10})
    ]);
    assert.deepEqual(collision.map(r=>r.code).sort(),['applied','conflict']);
    assert.deepEqual(collision.find(r=>r.code==='conflict'),{code:'conflict'});
    const before=await f.readFuel(b.connection,theirs);
    await assert.rejects(b.connection.tx(async tx=>{
      assert.equal((await f.consumeInTransaction(tx,{...theirs,operationKey:'fuel:rollback',requestedMl:5})).code,'applied');
      throw Error('rollback fixture');
    }),/rollback fixture/);
    assert.deepEqual(await f.readFuel(b.connection,theirs),before);
  }finally{await Promise.all([x.close(),y.close()]);}
  const z=connect(url,conf);
  try{
    const a=await z.store();
    assert.deepEqual(await f.consume(a.connection,first),{code:'replayed',receipt:firstReceipt});
    assert.deepEqual(await f.readFuel(a.connection,mine),{capacityMl:1000,remainingMl:0});
    assert.equal(await f.readFuel(a.connection,{...mine,owner:'bob'}),null);
    assert.deepEqual(await f.consume(a.connection,{...mine,owner:'bob',operationKey:'fuel:once',requestedMl:100}),{code:'denied'});
    assert.equal((await f.consume(a.connection,{...theirs,operationKey:'fuel:rollback',requestedMl:5})).code,'applied');
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_vehicle_fuel_consumption')).rows[0].n,5);
  }finally{await z.close();}
});
