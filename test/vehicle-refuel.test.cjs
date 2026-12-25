'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {prepareCash,applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);await prepareOwnership(c);await prepareCash(c);await fuel.prepareFuel(c);
  const a=new Store(c);
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const bob=await a.create('bob','first','Борис','Денисов');
  async function owned(owner,characterId,key){
    const r=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});
    return {owner,characterId,vehicleId:r.vehicle.id};
  }
  const mine=await owned('alice',alice.id,'refuel-fixture:a'),theirs=await owned('bob',bob.id,'refuel-fixture:b'),second=await owned('alice',alice.id,'refuel-fixture:c');
  return {c,mine,theirs,second,alt};
}
const quote=(claim,overrides={})=>({...claim,operationKey:'refuel:one',stationId:'fixture-station',quantityMl:1000,pricePerLitre:'20',expectedCost:'20',...overrides});
const credit=(c,p,amount='100')=>applyCash(c,{owner:p.owner,characterId:p.characterId,operationKey:'fixture:cash:'+p.characterId,source:'fixture:credit',delta:amount});
test('explicit migration, one exact debit and refill, durable historical replay and current tank are separate',async t=>{
  const {c,mine}=await fixture(t);
  await fuel.prepareRefuel(c);await fuel.prepareRefuel(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=58')).rows.length,1);
  assert.equal(await fuel.readFuel(c,mine),null);
  assert.deepEqual(await fuel.refuel(c,quote(mine)),{code:'uninitialized'});
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await credit(c,mine);
  const q=quote(mine);
  const result=await fuel.refuel(c,q);
  const receipt={stationId:'fixture-station',quantityMl:1000,pricePerLitre:'20',cost:'20',capacityMl:5000,remainingMl:1500,balanceAfter:'80'};
  assert.deepEqual(result,{code:'applied',receipt});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'80');
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:1500});
  await fuel.consume(c,{...mine,operationKey:'fuel:fixture:burn',requestedMl:300});
  assert.deepEqual(await fuel.refuel(c,q),{code:'replayed',receipt});
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:1200});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'80');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='vehicle:refuel'")).rows[0].n,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,1);
});
test('scope, changed terms, full/insufficient and malformed quote never add fuel or charge',async t=>{
  const {c,mine,theirs,second,alt}=await fixture(t);await fuel.prepareRefuel(c);
  for(const p of [mine,theirs,second])await fuel.initialize(c,{...p,capacityMl:2000,initialMl:1000});
  assert.deepEqual(await fuel.refuel(c,quote(mine)),{code:'insufficient'});
  await credit(c,mine);await credit(c,theirs);
  assert.deepEqual(await fuel.refuel(c,quote(mine,{quantityMl:1500,expectedCost:'30'})),{code:'capacity'});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.equal((await fuel.refuel(c,quote(mine))).code,'applied');
  assert.deepEqual(await fuel.refuel(c,quote(mine,{operationKey:'refuel:full'})),{code:'capacity'});
  for(const p of [{...mine,owner:'bob'},{...mine,characterId:alt.id}])assert.deepEqual(await fuel.refuel(c,quote(p)),{code:'denied'});
  for(const q of [quote(theirs),quote(second),quote(mine,{stationId:'other'}),quote(mine,{pricePerLitre:'21',expectedCost:'21'}),quote(mine,{quantityMl:500,expectedCost:'10'})])
    assert.deepEqual(await fuel.refuel(c,q),{code:'conflict'});
  const poison={tx(){throw Error('invalid input reached SQL');}};
  for(const changed of [{quantityMl:0},{quantityMl:1},{quantityMl:1.5},{quantityMl:'1000'},{quantityMl:2147483648},
    {pricePerLitre:'020'},{pricePerLitre:'0'},{pricePerLitre:'9007199254740991',quantityMl:2000},{pricePerLitre:'20\n'},
    {expectedCost:'19'},{expectedCost:'0'},{stationId:'bad station'},{stationId:'ok\n'},{operationKey:'fuel:wrong'},{operationKey:'refuel:wrong\n'}])
    assert.deepEqual(await fuel.refuel(poison,quote(mine,changed)),{code:'invalid'});
  assert.deepEqual(await fuel.readFuel(c,theirs),{capacityMl:2000,remainingMl:1000});
  assert.deepEqual(await fuel.readFuel(c,second),{capacityMl:2000,remainingMl:1000});
  assert.equal(await readCash(c,theirs.owner,theirs.characterId),'100');
  assert.equal(await readCash(c,mine.owner,mine.characterId),'80');
});
test('transaction failure rolls back cash, receipt and fuel; an orphaned ledger key is not a refill',async t=>{
  const {c,mine}=await fixture(t);await fuel.prepareRefuel(c);
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:0});await credit(c,mine);
  const q=quote(mine);
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,params)=>{
    if(sql.startsWith('UPDATE regal_vehicle_fuel SET remaining_ml='))throw Error('fixture update failure');
    return t.query(sql,params);
  }}))};
  await assert.rejects(fuel.refuel(fault,q),/fixture update failure/);
  assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:0});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,0);
  assert.equal((await fuel.refuel(c,q)).code,'applied');
  const orphan=quote(mine,{operationKey:'refuel:orphan'});
  await applyCash(c,{owner:mine.owner,characterId:mine.characterId,operationKey:orphan.operationKey,source:'vehicle:refuel',delta:'-20'});
  assert.deepEqual(await fuel.refuel(c,orphan),{code:'conflict'});
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:1000});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'60');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,1);
});
test('private station quote reads owner-scoped fuel, never initializes, charges or dispenses',async t=>{
  const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
  const {c,mine,theirs}=await fixture(t);await fuel.prepareRefuel(c);
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let vehicleId=mine.vehicleId;
  const quotes=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20'}],
    readDriver:p=>p===player?{identity,generation,vehicleId,position:{x:1,y:2,z:3},dimension:0}:null,db:c});
  assert.deepEqual(await quotes.issue(player,'fixture',1000),{code:'uninitialized'});
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await fuel.initialize(c,{...theirs,capacityMl:5000,initialMl:500});
  await credit(c,mine);
  vehicleId=theirs.vehicleId;assert.deepEqual(await quotes.issue(player,'fixture',1000),{code:'uninitialized'});
  vehicleId=mine.vehicleId;
  const q=await quotes.issue(player,'fixture',1000);assert.equal(q.code,'quoted');
  assert.equal(q.expectedCost,'20');assert.ok(quotes.claim(player,q.quoteId));
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:500});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,0);
});
test('one-shot station payment and exact scoped receipt recovery after lost driver/restart',async t=>{
  const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
  const {c,mine,theirs,second,alt}=await fixture(t);await fuel.prepareRefuel(c);
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await credit(c,mine);
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let driver={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  const quotes=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20'}],readDriver:()=>driver,db:c});
  const q=await quotes.issue(player,'fixture',1000),key='refuel:station:'+q.quoteId;
  const result=await quotes.pay(player,q.quoteId);
  assert.equal(result.code,'applied');assert.equal(result.receipt.balanceAfter,'80');
  assert.notEqual((await quotes.pay(player,q.quoteId)).code,'applied');
  driver=null;quotes.close(player);
  const scope={...mine,operationKey:key};
  assert.deepEqual(await fuel.readRefuelReceipt(c,scope),result.receipt);
  for(const p of [{...scope,owner:'bob'},{...scope,characterId:alt.id},{...scope,vehicleId:second.vehicleId},{...theirs,operationKey:key},{...scope,operationKey:'refuel:missing'}])
    assert.equal(await fuel.readRefuelReceipt(c,p),null);
  await fuel.consume(c,{...mine,operationKey:'fuel:later',requestedMl:300});
  assert.deepEqual(await fuel.readRefuelReceipt(c,scope),result.receipt);
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:1200});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'80');
});
test('station payment rolls back on revoked guard after every SQL boundary, even after final UPDATE',async t=>{
  const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
  const {c,mine}=await fixture(t);await fuel.prepareRefuel(c);
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await credit(c,mine);
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  const d={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  const boundaries=['SELECT id FROM regal_characters','SELECT id FROM regal_owned_vehicles','SELECT capacity_ml AS','FROM regal_vehicle_refuels','INSERT INTO regal_cash_ledger','INSERT INTO regal_cash_balances','INSERT INTO regal_vehicle_refuels','UPDATE regal_vehicle_fuel'];
  for(const boundary of boundaries){
    let driver=d,time=100,reached=false;
    const db={query:c.query,tx:fn=>c.tx(t=>fn({query:async(sql,params)=>{
      const result=await t.query(sql,params);
      if(sql.includes(boundary)){reached=true;time=30100;}
      return result;
    }}))};
    const quotes=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20'}],readDriver:()=>driver,db,now:()=>time});
    const q=await quotes.issue(player,'fixture',1000);
    assert.equal((await quotes.pay(player,q.quoteId)).code,'denied',boundary);
    assert.ok(reached,boundary);
    assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
    assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:500});
    assert.equal(await fuel.readRefuelReceipt(c,{...mine,operationKey:'refuel:station:'+q.quoteId}),null);
  }
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='vehicle:refuel'")).rows[0].n,0);
});
test('station quote cannot reserve capacity/cash; duplicate is read-only and lost COMMIT reply is recoverable',async t=>{
  const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
  const {c,mine}=await fixture(t);await fuel.prepareRefuel(c);
  await fuel.initialize(c,{...mine,capacityMl:3000,initialMl:500});
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  const d={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  let driver=d,loseReply=false;
  const db={query:c.query,tx:async fn=>{const result=await c.tx(fn);if(loseReply)driver=null;return result;}};
  const quotes=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20'}],readDriver:()=>driver,db});
  let q=await quotes.issue(player,'fixture',1000);
  assert.equal((await quotes.pay(player,q.quoteId)).code,'insufficient');
  await credit(c,mine);
  q=await quotes.issue(player,'fixture',2000);
  assert.equal((await fuel.refuel(c,quote(mine))).code,'applied');
  assert.equal((await quotes.pay(player,q.quoteId)).code,'capacity');
  q=await quotes.issue(player,'fixture',1000);loseReply=true;
  const pending=quotes.pay(player,q.quoteId);
  assert.equal((await quotes.pay(player,q.quoteId)).code,'busy');
  assert.equal((await pending).code,'unknown');
  assert.equal((await fuel.readRefuelReceipt(c,{...mine,operationKey:'refuel:station:'+q.quoteId})).balanceAfter,'60');
  assert.equal(await readCash(c,mine.owner,mine.characterId),'60');
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:3000,remainingMl:2500});
});
test('private fuel profile snapshot reads actual owned model, tank and cash without SQL writes',async t=>{
  const {createFuelSnapshot}=require('../packages/rp/vehicles/fuel-snapshot');
  const {c,mine,theirs}=await fixture(t);await fuel.prepareRefuel(c);
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let driver={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  const snapshot=createFuelSnapshot({
    catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture_station',
      fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'?'21':null}))}],
      models:[{model:'sultan',name:'Fixture vehicle',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular'}]},
    locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],readDriver:()=>driver,db:c});
  let r=await snapshot.read(player);assert.equal(r.code,'ready');assert.equal(r.tank,null);assert.equal(r.balance,'0');
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await credit(c,mine);
  r=await snapshot.read(player);assert.equal(r.code,'ready');assert.equal(r.vehicle.name,'Fixture vehicle');
  assert.deepEqual(r.fuels[0].bounds,{headroomMl:4500,stepMl:1000,maxQuantityMl:4000,maxCost:'84',full:false});
  assert.equal(r.purchaseEnabled,false);assert.equal(r.fuels[4].bounds,null);
  driver={...driver,vehicleId:theirs.vehicleId};assert.deepEqual(await snapshot.read(player),{code:'denied'});
  assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:500});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,0);
});
test('typed fuel estimate is read-only against actual owned vehicle, tank and cash; not redeemable',async t=>{
  const {createTypedFuelQuotes}=require('../packages/rp/vehicles/typed-fuel-quotes');
  const {c,mine,theirs}=await fixture(t);await fuel.prepareRefuel(c);
  await fuel.initialize(c,{...mine,capacityMl:5000,initialMl:500});await credit(c,mine);
  const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let driver={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  const quotes=createTypedFuelQuotes({
    catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture',
      fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Plus'?'21':null}))}],
      models:[{model:'sultan',name:'Fixture vehicle',manufacturerLogoKey:'fixture',recommendedFuel:'Regular'}]},
    locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],
    policy:{version:'fixture-v1',models:[{model:'sultan',storage:'legacy-liquid-ml',eligibleTypes:['Plus']}],
      stations:[{stationId:'fixture',offers:[{type:'Plus',pricePerLitre:'21'}]}]},readDriver:()=>driver,db:c});
  const q=await quotes.issue(player,'Plus',4000);assert.equal(q.code,'quoted');assert.equal(q.recommended,false);
  assert.equal(q.eligible,true);assert.equal(q.expectedCost,'84');assert.equal(q.bounds.full,false);assert.equal(q.purchaseEnabled,false);
  assert.equal((await quotes.validate(player,q.quoteId)).code,'quoted');
  driver={...driver,vehicleId:theirs.vehicleId};assert.equal((await quotes.issue(player,'Plus',1000)).code,'denied');
  assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
  assert.deepEqual(await fuel.readFuel(c,mine),{capacityMl:5000,remainingMl:500});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,0);
});
