'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel');
const typed=require('../packages/rp/vehicles/typed-fuel-contents');
const rules=(version='fixture-v1',types=['Regular','Plus'])=>({version,models:[{model:'sultan',storage:'liquid-ml',types}]});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);await fuel.prepareRefuel(c);
  const store=new Store(c),a=await store.create('alice','fixture-a','Анна','Зорина'),b=await store.create('bob','fixture-b','Борис','Денисов');
  async function own(owner,characterId,key){const {vehicle}=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});return {owner,characterId,vehicleId:vehicle.id};}
  return {c,mine:await own('alice',a.id,'fixture:a'),old:await own('alice',a.id,'fixture:b'),other:await own('bob',b.id,'fixture:c')};
}
const input=(p,overrides={})=>({...p,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:1000,...overrides});
test('explicit policy is immutable and rejects Electro, invalid storage and ambiguous types',()=>{
  const raw=rules(),p=typed.createLiquidPolicy(raw);
  assert.ok(Object.isFrozen(p));raw.models[0].types.push('Diesel');
  for(const v of [rules('',['Regular']),rules('v',['Electro']),rules('v',['Plus','Plus']),{version:'v',models:[{model:'sultan',storage:'electric',types:['Regular']}]}])assert.equal(typed.createLiquidPolicy(v),null);
  assert.equal(p.allows('sultan','Diesel'),false);assert.equal(p.allows('sultan','Regular'),true);assert.equal(p.allows('unknown','Regular'),false);
});
test('migration leaves old volume unknown; only new trusted initialization or known-empty adoption establishes type',async t=>{
  const {c,mine,old,other}=await fixture(t);await fuel.initialize(c,{...old,capacityMl:5000,initialMl:1000});
  await typed.prepareTypedContents(c);await typed.prepareTypedContents(c);
  assert.deepEqual(await typed.readTypedContents(c,old),{kind:'unknown',capacityMl:5000,remainingMl:1000});
  assert.equal(await typed.readTypedContents(c,mine),null);
  const p=typed.createLiquidPolicy(rules());
  assert.deepEqual(await typed.bindTypedContents(c,p,input(old,{mode:'empty',initialMl:0})),{code:'unknownContents'});
  assert.equal((await typed.bindTypedContents(c,p,input(mine))).code,'initialized');
  const state={kind:'typed',type:'Regular',policyVersion:'fixture-v1',capacityMl:5000,remainingMl:1000};
  assert.deepEqual(await typed.readTypedContents(c,mine),state);
  await fuel.consume(c,{...mine,operationKey:'fuel:burn',requestedMl:300});
  assert.deepEqual(await typed.bindTypedContents(c,p,input(mine)),{code:'replayed',state:{...state,remainingMl:700}});
  assert.deepEqual(await typed.bindTypedContents(c,p,input(mine,{type:'Plus'})),{code:'conflict'});
  assert.deepEqual(await typed.bindTypedContents(c,p,input(other)),{code:'conflict'});
  assert.equal(await typed.readTypedContents(c,{...mine,owner:'bob'}),null);
  await fuel.consume(c,{...old,operationKey:'fuel:drain',requestedMl:1000});
  assert.equal((await typed.bindTypedContents(c,p,input(old,{operationKey:'fueltype:empty',mode:'empty',initialMl:0}))).code,'initialized');
  assert.deepEqual(await typed.readTypedContents(c,old),{...state,remainingMl:0});
});
test('version consistency, no untyped increase or type overwrite, unchanged legacy refuel atomicity',async t=>{
  const {c,mine,old,other}=await fixture(t);await typed.prepareTypedContents(c);
  const p=typed.createLiquidPolicy(rules());
  assert.equal((await typed.bindTypedContents(c,p,input(mine))).code,'initialized');
  assert.deepEqual(await typed.bindTypedContents(c,typed.createLiquidPolicy(rules('fixture-v1',['Regular'])),input(other,{operationKey:'fueltype:changed'})),{code:'conflict'});
  assert.equal(await typed.readTypedContents(c,other),null);
  await applyCash(c,{owner:mine.owner,characterId:mine.characterId,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
  const q={...mine,stationId:'fixture',operationKey:'refuel:legacy',quantityMl:1000,pricePerLitre:'20',expectedCost:'20'};
  await assert.rejects(fuel.refuel(c,q));assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,0);
  assert.equal((await typed.readTypedContents(c,mine)).remainingMl,1000);
  await fuel.initialize(c,{...old,capacityMl:5000,initialMl:1000});
  assert.equal((await fuel.refuel(c,{...q,vehicleId:old.vehicleId,operationKey:'refuel:other'})).code,'applied');
  assert.deepEqual(await typed.readTypedContents(c,old),{kind:'unknown',capacityMl:5000,remainingMl:2000});
});
test('failure rolls back policy registration and typed volume; immutable binding blocks direct reassignment',async t=>{
  const {c,mine,old}=await fixture(t);await typed.prepareTypedContents(c);
  const p=typed.createLiquidPolicy(rules());
  const broken={tx:fn=>c.tx(t=>fn({query:(sql,args)=>{
    if(sql.startsWith('INSERT INTO regal_vehicle_fuel('))throw Error('fixture failure');
    return t.query(sql,args);
  }}))};
  await assert.rejects(typed.bindTypedContents(broken,p,input(mine)),/fixture failure/);
  assert.equal(await typed.readTypedContents(c,mine),null);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_liquid_policies')).rows[0].n,0);
  assert.equal((await typed.bindTypedContents(c,p,input(mine))).code,'initialized');
  await assert.rejects(c.query("UPDATE regal_vehicle_fuel SET liquid_type='Plus' WHERE vehicle_id=$1",[mine.vehicleId]));
  await assert.rejects(c.query("DELETE FROM regal_vehicle_fuel WHERE vehicle_id=$1",[mine.vehicleId]),/Typed liquid deletion/);
  await fuel.initialize(c,{...old,capacityMl:5000,initialMl:1000});
  await assert.rejects(c.query("UPDATE regal_vehicle_fuel SET liquid_type='Regular',liquid_policy_version='fixture-v1',liquid_model='sultan',liquid_bind_key='fueltype:direct',liquid_bind_mode='empty' WHERE vehicle_id=$1",[old.vehicleId]));
  assert.deepEqual(await typed.readTypedContents(c,old),{kind:'unknown',capacityMl:5000,remainingMl:1000});
});
