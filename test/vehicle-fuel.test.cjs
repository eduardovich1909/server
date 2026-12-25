'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const ownership=require('../packages/rp/vehicles/ownership');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);await ownership.prepareOwnership(c);
  const a=new Store(c);
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const bob=await a.create('bob','first','Борис','Денисов');
  async function owned(owner,characterId,key){
    const r=await ownership.recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});
    return {owner,characterId,vehicleId:r.vehicle.id};
  }
  return {c,alice,alt,bob,mine:await owned('alice',alice.id,'fuel:a'),theirs:await owned('bob',bob.id,'fuel:b'),owned};
}
const fuel=()=>require('../packages/rp/vehicles/fuel');
test('migration adds no fuel to existing vehicles; init is explicit and never resets actual fuel',async t=>{
  const {c,mine,alt,theirs}=await fixture(t),f=fuel();
  await f.prepareFuel(c);await f.prepareFuel(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=57')).rows.length,1);
  assert.equal(await f.readFuel(c,mine),null);
  assert.deepEqual(await f.consume(c,{...mine,operationKey:'fuel:1',requestedMl:1}),{code:'uninitialized'});
  const init={...mine,capacityMl:1000,initialMl:500};
  assert.deepEqual(await f.initialize(c,init),{code:'initialized',state:{capacityMl:1000,remainingMl:500}});
  assert.deepEqual(await f.consume(c,{...mine,operationKey:'fuel:1',requestedMl:200}),{code:'applied',receipt:{requestedMl:200,consumedMl:200,remainingMl:300,capacityMl:1000}});
  assert.deepEqual(await f.initialize(c,init),{code:'replayed',state:{capacityMl:1000,remainingMl:300}});
  assert.deepEqual(await f.initialize(c,{...init,initialMl:1000}),{code:'conflict'});
  assert.deepEqual(await f.initialize(c,{...init,capacityMl:2000}),{code:'conflict'});
  assert.equal(await f.readFuel(c,{...mine,owner:'bob'}),null);
  assert.equal(await f.readFuel(c,{...mine,characterId:alt.id}),null);
  assert.equal(await f.readFuel(c,theirs),null);
  assert.deepEqual(await f.initialize(c,{...init,owner:'bob'}),{code:'denied'});
  assert.deepEqual(await f.consume(c,{...mine,characterId:alt.id,operationKey:'fuel:1',requestedMl:200}),{code:'denied'});
  assert.deepEqual(await f.readFuel(c,mine),{capacityMl:1000,remainingMl:300});
});
test('consumption is saturating, historical replay and global key collision are non-mutating',async t=>{
  const {c,mine,theirs,owned,alice}=await fixture(t),f=fuel();
  await f.prepareFuel(c);
  const second=await owned('alice',alice.id,'fuel:second');
  for(const claim of [mine,theirs,second])await f.initialize(c,{...claim,capacityMl:1000,initialMl:300});
  const first={...mine,operationKey:'fuel:1',requestedMl:200};
  const r=await f.consume(c,first);
  assert.equal(r.code,'applied');
  assert.deepEqual(await f.consume(c,{...mine,operationKey:'fuel:2',requestedMl:500}),{code:'applied',receipt:{requestedMl:500,consumedMl:100,remainingMl:0,capacityMl:1000}});
  assert.deepEqual(await f.consume(c,first),{code:'replayed',receipt:r.receipt});
  for(const other of [{...first,requestedMl:201},{...first,...theirs},{...first,...second}])assert.deepEqual(await f.consume(c,other),{code:'conflict'});
  const empty={...mine,operationKey:'fuel:3',requestedMl:1};
  assert.deepEqual(await f.consume(c,empty),{code:'applied',receipt:{requestedMl:1,consumedMl:0,remainingMl:0,capacityMl:1000}});
  assert.deepEqual(await f.consume(c,empty),{code:'replayed',receipt:{requestedMl:1,consumedMl:0,remainingMl:0,capacityMl:1000}});
  assert.deepEqual(await f.readFuel(c,theirs),{capacityMl:1000,remainingMl:300});
  assert.deepEqual(await f.readFuel(c,second),{capacityMl:1000,remainingMl:300});
});
test('invalid input cannot issue SQL; storage bounds, rollback and zero are distinct from unknown',async t=>{
  const {c,mine}=await fixture(t),f=fuel();await f.prepareFuel(c);
  const poison={query(){throw Error('unexpected SQL');},tx(){throw Error('unexpected transaction');}};
  for(const n of [-1,0,1.1,Infinity,NaN,'100',2147483648]) {
    assert.deepEqual(await f.initialize(poison,{...mine,capacityMl:n,initialMl:0}),{code:'invalid'});
    assert.deepEqual(await f.consume(poison,{...mine,operationKey:'fuel:1',requestedMl:n}),{code:'invalid'});
  }
  assert.deepEqual(await f.initialize(poison,{...mine,capacityMl:10,initialMl:11}),{code:'invalid'});
  assert.deepEqual(await f.consume(poison,{...mine,vehicleId:'9223372036854775808',operationKey:'fuel:1',requestedMl:1}),{code:'invalid'});
  assert.deepEqual(await f.consume(poison,{...mine,operationKey:'bad key',requestedMl:1}),{code:'invalid'});
  assert.equal(await f.readFuel(poison,{...mine,vehicleId:'01'}),null);
  assert.equal(await f.readFuel(poison,{...mine,vehicleId:mine.vehicleId+'\n'}),null);
  assert.deepEqual(await f.consume(poison,{...mine,operationKey:'fuel:1\n',requestedMl:1}),{code:'invalid'});
  await f.initialize(c,{...mine,capacityMl:2147483647,initialMl:2147483647});
  const input={...mine,operationKey:'fuel:rollback',requestedMl:2147483647};
  await assert.rejects(c.tx(async tx=>{
    assert.equal((await f.consumeInTransaction(tx,input)).code,'applied');
    throw Error('rollback fixture');
  }),/rollback fixture/);
  assert.deepEqual(await f.readFuel(c,mine),{capacityMl:2147483647,remainingMl:2147483647});
  assert.equal((await f.consume(c,input)).code,'applied');
  assert.deepEqual(await f.readFuel(c,mine),{capacityMl:2147483647,remainingMl:0});
  await assert.rejects(c.query('UPDATE regal_vehicle_fuel SET remaining_ml=-1'));
  await assert.rejects(c.query('UPDATE regal_vehicle_fuel SET remaining_ml=capacity_ml+1 WHERE capacity_ml<2147483647 OR remaining_ml=0'));
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_fuel_consumption')).rows[0].n,1);
});
