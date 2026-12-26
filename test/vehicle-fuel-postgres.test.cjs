'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const f=require('../packages/rp/vehicles/fuel');
const typed=require('../packages/rp/vehicles/typed-fuel-contents');
const paid=require('../packages/rp/vehicles/typed-refuel');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const url=process.env.REGAL_DISPOSABLE_FUEL_PG_URL,conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL fuel: concurrent creation, burn, global operation collision and rollback persist across connections',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let mine,theirs,first,firstReceipt,typedMine,typedOther,typedReceipt,durableReceipt;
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
    await Promise.all([typed.prepareTypedContents(a.connection),typed.prepareTypedContents(b.connection)]);
    assert.deepEqual(await typed.readTypedContents(a.connection,mine),{kind:'unknown',capacityMl:1000,remainingMl:0});
    typedMine=await owned(a.connection,'alice',alice.id,'fuel:typed-a');
    typedOther=await owned(b.connection,'bob',bob.id,'fuel:typed-b');
    const policy=typed.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular','Plus']}]});
    const binding={operationKey:'fueltype:shared',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:1000};
    const same=await Promise.all([typed.bindTypedContents(a.connection,policy,{...typedMine,...binding}),typed.bindTypedContents(b.connection,policy,{...typedMine,...binding})]);
    assert.deepEqual(same.map(r=>r.code).sort(),['initialized','replayed']);
    assert.deepEqual(await typed.bindTypedContents(b.connection,policy,{...typedOther,...binding}),{code:'conflict'});
    const otherBinding={...binding,operationKey:'fueltype:collision'};
    const alternate=await owned(a.connection,'alice',alice.id,'fuel:typed-c');
    const race=await Promise.all([typed.bindTypedContents(a.connection,policy,{...alternate,...otherBinding}),typed.bindTypedContents(b.connection,policy,{...typedOther,...otherBinding})]);
    assert.deepEqual(race.map(r=>r.code).sort(),['conflict','initialized']);
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_vehicle_fuel WHERE liquid_type IS NOT NULL')).rows[0].n,2);
    assert.deepEqual(await typed.readTypedContents(a.connection,typedMine),{kind:'typed',type:'Regular',policyVersion:'fixture-v1',capacityMl:5000,remainingMl:1000});
    await assert.rejects(a.connection.query('UPDATE regal_vehicle_fuel SET remaining_ml=1500 WHERE vehicle_id=$1::bigint',[typedMine.vehicleId]),/Typed liquid increase/);
    await Promise.all([paid.prepareTypedRefuel(a.connection),paid.prepareTypedRefuel(b.connection)]);
    await applyCash(a.connection,{owner:typedMine.owner,characterId:typedMine.characterId,operationKey:'fixture:typed-cash',source:'fixture:credit',delta:'100'});
    const quote={...typedMine,operationKey:'typedrefuel:station:'+'a'.repeat(32),stationId:'fixture',model:'sultan',policyVersion:'fixture-v1',type:'Regular',quantityMl:500,pricePerLitre:'20',expectedCost:'10'};
    const payments=await Promise.all([paid.typedRefuelAt(a.connection,quote,()=>true),paid.typedRefuelAt(b.connection,quote,()=>true)]);
    assert.deepEqual(payments.map(r=>r.code).sort(),['applied','replayed']);
    typedReceipt=payments[0].receipt;assert.deepEqual(payments[1].receipt,typedReceipt);
    assert.equal(await readCash(a.connection,typedMine.owner,typedMine.characterId),'90');
    assert.deepEqual(await paid.readTypedRefuelReceipt(b.connection,typedMine,quote.operationKey),typedReceipt);
    await assert.rejects(a.connection.query('UPDATE regal_vehicle_fuel SET remaining_ml=2000 WHERE vehicle_id=$1::bigint',[typedMine.vehicleId]),/Typed liquid increase/);
    // Explicit additive reservation migration, independent real PG connections.
    const {prepareTypedRefuelIntents,createTypedRefuelIntents}=require('../packages/rp/vehicles/typed-refuel-intents');
    await Promise.all([prepareTypedRefuelIntents(a.connection),prepareTypedRefuelIntents(b.connection)]);
    assert.deepEqual(await paid.typedRefuelAt(a.connection,quote,()=>true),{code:'replayed',receipt:typedReceipt});
    const one=createTypedRefuelIntents(a.connection),two=createTypedRefuelIntents(b.connection);
    const terms={...quote,expectedCapacityMl:5000,expectedRemainingMl:1500,expectedBalance:'90'};
    const requests=[{...terms,operationKey:'typedrefuel:station:'+'b'.repeat(32)},{...terms,operationKey:'typedrefuel:station:'+'c'.repeat(32)}];
    const reserved=await Promise.all([one.reserve(requests[0],()=>true),two.reserve(requests[1],()=>true)]);
    assert.deepEqual(reserved.map(r=>r.code).sort(),['recoveryRequired','reserved']);
    const winner=reserved.findIndex(r=>r.code==='reserved');
    assert.equal((await paid.typedRefuelAt(a.connection,{...terms,operationKey:'typedrefuel:station:'+'d'.repeat(32)},()=>true)).code,'recoveryRequired');
    const settled=await [one,two][winner].pay(reserved[winner].attempt,()=>true);assert.equal(settled.code,'applied');durableReceipt=settled.receipt;
    assert.equal((await [one,two][winner].pay(reserved[winner].attempt,()=>true)).code,'denied');
    assert.equal(await readCash(b.connection,typedMine.owner,typedMine.characterId),'80');
    assert.equal((await b.connection.query('SELECT count(*)::int AS n FROM regal_typed_refuel_intents')).rows[0].n,1);
    // Explicit Electro migration with existing liquid rows, independent connections.
    const energy=require('../packages/rp/vehicles/electro');
    await Promise.all([energy.prepareElectro(a.connection),energy.prepareElectro(b.connection)]);
    const energyPolicy={version:'fixture-energy-v1',models:[{model:'sultan',unit:'fixture-energy',tariffUnit:'fixture-package',unitsPerTariffUnit:1000,capacityUnits:5000}],
      stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,offers:[{model:'sultan',pricePerTariffUnit:'21'}]}]};
    const electric=await owned(a.connection,'alice',alice.id,'fuel:energy-a');
    const contender=await owned(a.connection,'alice',alice.id,'fuel:energy-race');
    function energyHost(connection,scope,usage=false){
      const identity={owner:scope.owner,characterId:scope.characterId},generation={};
      return energy.createElectroHost({policy:energyPolicy,approvedDigest:energy.electroPolicyDigest(energyPolicy),nativeReadAccepted:true,
        garage:{observeDriver:()=>({identity,generation,vehicleId:scope.vehicleId,position:{x:1,y:2,z:3},dimension:0})},getIdentity:()=>identity,canCharge:()=>true,
        observeEnergy:()=>({kind:'confirmed',revision:usage?'fixture-used':'fixture',unit:'fixture-energy',tariffUnit:'fixture-package',unitsPerTariffUnit:1000,capacityUnits:5000,remainingUnits:usage?300:500}),
        usageObservations:usage,verifyConsumption:()=>true,
        verifyEnergy:()=>true,db:connection,now:()=>100});
    }
    const e1=energyHost(a.connection,electric),e2=energyHost(b.connection,electric);
    const inits=await Promise.all([e1.initialize({}),e2.initialize({})]);
    assert.deepEqual(inits.map(r=>r.code).sort(),['initialized','replayed']);
    const raceEnergy=await Promise.all([energyHost(a.connection,contender).initialize({}),f.initialize(b.connection,{...contender,capacityMl:5000,initialMl:0})]);
    assert.deepEqual(raceEnergy.map(r=>r.code).sort(),['conflict','initialized']);
    assert.equal((await energyHost(a.connection,mine).initialize({})).code,'conflict');
    assert.equal((await f.initialize(a.connection,{...electric,capacityMl:5000,initialMl:0})).code,'conflict');
    assert.equal(await f.readFuel(b.connection,electric),null);
    assert.equal((await e2.estimate({},3000)).expectedCost,'63');
    await Promise.all([energy.prepareElectroUsage(a.connection),energy.prepareElectroUsage(b.connection)]);
    const u1=energyHost(a.connection,electric,true),u2=energyHost(b.connection,electric,true);
    const uses=await Promise.all([u1.observeUsage({},'0'),u2.observeUsage({},'0')]);
    assert.deepEqual(uses.map(x=>x.code).sort(),['recorded','stale']);
    assert.equal((await u2.readUsage({})).state.remainingUnits,300);
    assert.equal((await u2.estimate({},3000)).expectedCost,'63');
    assert.equal((await e2.estimate({},3000)).code,'stale');
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_usage')).rows[0].n,1);
    await assert.rejects(a.connection.query('INSERT INTO regal_vehicle_energy_usage(vehicle_id,revision,previous_revision,native_revision,previous_units,remaining_units,consumed_units) VALUES($1,3,2,$2,300,200,100)',[electric.vehicleId,'fixture-gap']),/chain mismatch/i);

    assert.equal(await readCash(a.connection,electric.owner,electric.characterId),'80');
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_storage e JOIN regal_vehicle_fuel f ON f.vehicle_id=e.vehicle_id')).rows[0].n,0);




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
    assert.deepEqual(await typed.readTypedContents(a.connection,typedMine),{kind:'typed',type:'Regular',policyVersion:'fixture-v1',capacityMl:5000,remainingMl:2000});
    assert.deepEqual(await paid.readTypedRefuelReceipt(a.connection,typedMine,'typedrefuel:station:'+'a'.repeat(32)),typedReceipt);
    assert.deepEqual(await paid.recoverTypedStationReceipt(a.connection,typedMine,'a'.repeat(32)),typedReceipt);
    assert.equal(await paid.recoverTypedStationReceipt(a.connection,typedOther,'a'.repeat(32)),null);
    const {createTypedRefuelIntents}=require('../packages/rp/vehicles/typed-refuel-intents');
    let initialRead=true;const recovery=createTypedRefuelIntents(a.connection),discovered=await recovery.discover(typedMine,()=>initialRead);
    assert.equal(discovered.code,'discovered');assert.equal(discovered.pending,false);
    const recovered=await recovery.recoverDiscovered(typedMine,discovered.recovery,()=>true);
    assert.equal(recovered.code,'settled');assert.deepEqual(recovered.receipt,durableReceipt);
    assert.equal((await recovery.recoverDiscovered(typedOther,discovered.recovery,()=>true)).code,'denied');
    initialRead=false;assert.equal((await recovery.recoverDiscovered(typedMine,discovered.recovery,()=>true)).code,'denied');
    assert.equal((await recovery.recoverOriginal(typedOther,discovered.recovery,()=>true)).code,'denied');
    assert.deepEqual(await recovery.recoverOriginal(typedMine,discovered.recovery,()=>true),recovered);

  }finally{await z.close();}
});
