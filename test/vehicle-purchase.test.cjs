'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {preparePurchase,listOffers,purchase,purchaseAt}=require('../packages/rp/vehicles/purchase');
const {readCash,applyCash}=require('../packages/rp/economy/cash');
const {listOwned,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
async function fixture(t){
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await preparePurchase(c);await preparePurchase(c);
  const a=await new Store(c).create('alice','create-a','Ирина','Пряхина');
  const b=await new Store(c).create('bob','create-b','Игорь','Савинов');
  return {c,a:a.id,b:b.id};
}
const order=(id,key='purchase:fixture',model='blista',expectedPrice='65',owner='alice')=>({owner,characterId:id,orderKey:key,model,expectedPrice});
const credit=(c,id,owner='alice')=>applyCash(c,{owner,characterId:id,operationKey:'grant:'+owner,source:'fixture:grant',delta:'100'});
const offer=c=>c.query("INSERT INTO regal_vehicle_offers(model_key,price) VALUES('blista',65)");
test('only configured prices appear; absent, stale, malformed, unauthorized or unaffordable purchases do not debit',async t=>{
  const {c,a}=await fixture(t);
  assert.deepEqual(await listOffers(c),[]);
  assert.deepEqual(await purchase(c,order(a)),{code:'unavailable'});
  await offer(c);
  assert.deepEqual(await listOffers(c),[{model:'blista',label:'Blista',price:'65'}]);
  assert.deepEqual(await purchase(c,order(a,'purchase:fake','blista','65','bob')),{code:'denied'});
  for(const price of ['0','-1','1.5','065','9007199254740992',65])assert.deepEqual(await purchase(c,order(a,'purchase:fake','blista',price)),{code:'invalid'});
  assert.deepEqual(await purchase(c,order(a,'untrusted')),{code:'invalid'});
  assert.deepEqual(await purchase(c,order(a,'purchase:fake','blista','1')),{code:'priceChanged'});
  assert.deepEqual(await purchase(c,order(a)),{code:'insufficient'});
  assert.equal(await readCash(c,'alice',a),'0');
  assert.deepEqual(await listOwned(c,'alice',a),{vehicles:[],nextCursor:null});
});
test('successful purchase persists exact price and ownership; replay survives offer changes',async t=>{
  const {c,a,b}=await fixture(t);
  await offer(c);await credit(c,a);await credit(c,b,'bob');
  const first=await purchase(c,order(a));
  assert.equal(first.code,'purchased');
  assert.deepEqual(first.receipt,{vehicle:{id:first.receipt.vehicle.id,model:'blista',label:'Blista'},price:'65',balanceAfter:'35'});
  await c.query("UPDATE regal_vehicle_offers SET price=80 WHERE model_key='blista'");
  assert.deepEqual(await purchase(c,order(a)),{code:'replayed',receipt:first.receipt});
  assert.deepEqual(await purchase(c,order(a,'purchase:fixture','blista','80')),{code:'conflict'});
  assert.deepEqual(await purchase(c,order(b,'purchase:fixture','blista','65','bob')),{code:'conflict'});
  assert.equal(await readCash(c,'alice',a),'35');
  assert.equal(await readCash(c,'bob',b),'100');
  assert.equal((await listOwned(c,'alice',a)).vehicles.length,1);
});
test('preexisting acquisition and cash keys cannot create a partial charge or reuse an orphan receipt',async t=>{
  const {c,a}=await fixture(t);
  await offer(c);await credit(c,a);
  await recordAcquisition(c,{owner:'alice',characterId:a,acquisitionKey:'purchase:collision',model:'blista'});
  assert.deepEqual(await purchase(c,order(a,'purchase:collision')),{code:'conflict'});
  assert.equal(await readCash(c,'alice',a),'100');
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE operation_key='purchase:collision'")).rows[0].n,0);
  await applyCash(c,{owner:'alice',characterId:a,operationKey:'purchase:orphan',source:'vehicle:purchase',delta:'-65'});
  assert.deepEqual(await purchase(c,order(a,'purchase:orphan')),{code:'conflict'});
  assert.equal(await readCash(c,'alice',a),'35');
  assert.equal((await listOwned(c,'alice',a)).vehicles.length,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,0);
});

test('dealer disconnect before transaction completion rolls back debit, ownership and receipt',async t=>{
  const {c,a}=await fixture(t); await offer(c); await credit(c,a);
  const point={x:1,y:2,z:3,dimension:0};
  let player={position:{...point},dimension:0,health:100};
  const guarded={tx:fn=>c.tx(t=>fn({query:async(sql,params)=>{
    const result=await t.query(sql,params);
    if(sql.startsWith('INSERT INTO regal_vehicle_purchases'))player=null;
    return result;
  }}))};
  const input=order(a,'purchase:dealer-rollback');
  assert.deepEqual(await purchaseAt(guarded,input,point,()=>player),{code:'position'});
  assert.equal(await readCash(c,'alice',a),'100');
  assert.equal((await listOwned(c,'alice',a)).vehicles.length,0);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_vehicle_purchases WHERE order_key=$1",[input.orderKey])).rows[0].n,0);
  player={position:{...point},dimension:0,health:100};
  const paid=await purchaseAt(c,input,point,()=>player);
  assert.equal(paid.code,'purchased');
  assert.equal(await readCash(c,'alice',a),'35');
});

test('additive dealer receipt migration preserves historical purchase and restores unacknowledged visibility',async t=>{
  const {c,a}=await fixture(t); await offer(c); await credit(c,a);
  const key='purchase:dealer:'+'a'.repeat(32),paid=await purchase(c,order(a,key));assert.equal(paid.code,'purchased');
  // Disposable PGlite only: recreate pre-56 schema while preserving rows,
  // then exercise the actual additive forward migration twice.
  await c.query('ALTER TABLE regal_vehicle_purchases DROP COLUMN dealer_acknowledged_at');
  await c.query('DELETE FROM regal_migrations WHERE version=56');
  await preparePurchase(c);await preparePurchase(c);
  const {readPendingDealerReceipt,readDealerReceipt}=require('../packages/rp/vehicles/purchase');
  assert.deepEqual(await readPendingDealerReceipt(c,'alice',a),{code:'pendingReceipt',quoteId:'a'.repeat(32),receipt:paid.receipt});
  assert.deepEqual(await readDealerReceipt(c,'alice',a,'a'.repeat(32)),paid.receipt);assert.equal(await readCash(c,'alice',a),'35');
  assert.equal((await listOwned(c,'alice',a)).vehicles.length,1);assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_migrations WHERE version=56')).rows[0].n,1);
});
