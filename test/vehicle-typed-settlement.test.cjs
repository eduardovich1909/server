'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel'),contents=require('../packages/rp/vehicles/typed-fuel-contents');
const typed=require('../packages/rp/vehicles/typed-refuel');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};
  await migrate(c);await typed.prepareTypedRefuel(c);
  const store=new Store(c),a=await store.create('alice','fixture-a','Анна','Зорина'),b=await store.create('bob','fixture-b','Борис','Денисов');
  async function own(owner,characterId,key){const {vehicle}=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});return {owner,characterId,vehicleId:vehicle.id};}
  const mine=await own('alice',a.id,'fixture:a'),other=await own('bob',b.id,'fixture:b'),old=await own('alice',a.id,'fixture:c');
  const storage=contents.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular','Plus']}]});
  await contents.bindTypedContents(c,storage,{...mine,operationKey:'fueltype:a',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
  await contents.bindTypedContents(c,storage,{...other,operationKey:'fueltype:b',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
  await fuel.initialize(c,{...old,capacityMl:5000,initialMl:500});
  await applyCash(c,{owner:mine.owner,characterId:mine.characterId,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  return {c,mine,other,old};
}
const terms=(p,overrides={})=>({...p,operationKey:'typedrefuel:fixture',stationId:'fixture',model:'sultan',policyVersion:'fixture-v1',type:'Regular',quantityMl:1000,pricePerLitre:'21',expectedCost:'21',...overrides});
test('atomic typed refuel, exact read-only recovery and replay, no mixing or legacy bypass',async t=>{
  const {c,mine,other,old}=await fixture(t);const q=terms(mine);
  const result=await typed.typedRefuelAt(c,q,()=>true);assert.equal(result.code,'applied');assert.equal(result.receipt.balanceAfter,'79');
  assert.equal((await typed.typedRefuelAt(c,q,()=>true)).code,'replayed');
  assert.deepEqual(await typed.readTypedRefuelReceipt(c,mine,q.operationKey),result.receipt);
  assert.equal(await typed.readTypedRefuelReceipt(c,other,q.operationKey),null);
  assert.equal((await typed.typedRefuelAt(c,terms(mine,{type:'Plus',operationKey:'typedrefuel:other'}),()=>true)).code,'ineligible');
  assert.equal((await typed.typedRefuelAt(c,terms(old,{operationKey:'typedrefuel:unknown'}),()=>true)).code,'unknownContents');
  assert.equal((await typed.typedRefuelAt(c,terms(mine,{policyVersion:'bad',operationKey:'typedrefuel:version'}),()=>true)).code,'ineligible');
  assert.equal((await typed.typedRefuelAt(c,terms(mine,{quantityMl:5000,expectedCost:'105',operationKey:'typedrefuel:full'}),()=>true)).code,'capacity');
  assert.equal((await typed.typedRefuelAt(c,terms(other,{operationKey:'typedrefuel:poor'}),()=>true)).code,'insufficient');
  await assert.rejects(c.query("UPDATE regal_vehicle_fuel SET remaining_ml=1600 WHERE vehicle_id=$1",[mine.vehicleId]));
  await fuel.consume(c,{...mine,operationKey:'fuel:burn',requestedMl:100});
  await assert.rejects(c.query("UPDATE regal_vehicle_fuel SET remaining_ml=1500 WHERE vehicle_id=$1",[mine.vehicleId]));
  await assert.rejects(c.query('UPDATE regal_typed_refuels SET applied=false WHERE operation_key=$1',[q.operationKey]));
  assert.equal(await readCash(c,mine.owner,mine.characterId),'79');
  assert.equal((await contents.readTypedContents(c,mine)).remainingMl,1400);
  assert.deepEqual(await typed.readTypedRefuelReceipt(c,mine,q.operationKey),result.receipt);
});
test('revocation after debit, receipt or volume rolls back everything',async t=>{
  const {c,mine}=await fixture(t);
  for(const boundary of ['INSERT INTO regal_cash_ledger','INSERT INTO regal_typed_refuels','UPDATE regal_vehicle_fuel']){
    let live=true,reached=false;const db={tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes(boundary)){live=false;reached=true;}return r;}}))};
    assert.equal((await typed.typedRefuelAt(db,terms(mine),()=>live)).code,'denied');assert.ok(reached);
    assert.equal(await readCash(c,mine.owner,mine.characterId),'100');
    assert.equal((await contents.readTypedContents(c,mine)).remainingMl,500);
    assert.equal(await typed.readTypedRefuelReceipt(c,mine,'typedrefuel:fixture'),null);
  }
});
test('payable factory requires typed policy and exact current durable type; one-shot guarded pay',async t=>{
  const {createTypedPaymentQuotes}=require('../packages/rp/vehicles/typed-fuel-quotes');
  const {c,mine,old}=await fixture(t),p={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let d={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
  const config={catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture',
    fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'||type==='Plus'?'21':null}))}],
    models:[{model:'sultan',name:'Fixture',manufacturerLogoKey:'fixture',recommendedFuel:'Regular'}]},
    locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],policy:{version:'fixture-v1',models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Regular','Plus']}],
    stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'},{type:'Plus',pricePerLitre:'21'}]}]},readDriver:()=>d,db:c};
  const quotes=createTypedPaymentQuotes(config);
  assert.equal((await quotes.issue(p,'Plus',1000)).code,'ineligible');
  d={...d,vehicleId:old.vehicleId};assert.equal((await quotes.issue(p,'Regular',1000)).code,'ineligible');d={...d,vehicleId:mine.vehicleId};
  const q=await quotes.issue(p,'Regular',1000);assert.equal(q.code,'quoted');assert.equal(q.purchaseEnabled,true);
  assert.equal((await quotes.pay(p,q.quoteId)).code,'applied');assert.equal((await quotes.pay(p,q.quoteId)).code,'unknown');
  assert.equal((await typed.readTypedRefuelReceipt(c,mine,'typedrefuel:station:'+q.quoteId)).cost,'21');
});
