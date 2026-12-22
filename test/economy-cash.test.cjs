'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {prepareCash,readCash,applyCash,applyInTransaction}=require('../packages/rp/economy/cash');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
async function fixture(t){
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareCash(c);await prepareCash(c);
  const a=await new Store(c).create('alice','create-a','Ирина','Пряхина');
  const b=await new Store(c).create('bob','create-b','Игорь','Савинов');
  return {c,a:a.id,b:b.id};
}
const operation=(id,change,key='job:fixture01',owner='alice',source='job:payout')=>({
  owner,characterId:id,operationKey:key,source,delta:change
});
test('cash starts empty, checks character ownership and applies a signed integral amount exactly once',async t=>{
  const {c,a,b}=await fixture(t);
  assert.equal(await readCash(c,'alice',a),'0');
  assert.equal(await readCash(c,'bob',a),null);
  assert.equal(await readCash(c,'alice','9999999999'),null);
  assert.deepEqual(await applyCash(c,operation(a,'100','bad-owner','bob')),{code:'denied'});
  for(const delta of ['0','00','1.5','+1','-0','9007199254740992','-9007199254740992',1,{},null]){
    assert.deepEqual(await applyCash(c,operation(a,delta)),{code:'invalid'});
  }
  assert.deepEqual(await applyCash(c,operation(a,'100')),{code:'applied',receipt:{delta:'100',source:'job:payout',balanceAfter:'100'}});
  assert.deepEqual(await applyCash(c,operation(a,'100')),{code:'replayed',receipt:{delta:'100',source:'job:payout',balanceAfter:'100'}});
  assert.deepEqual(await applyCash(c,operation(a,'101')),{code:'conflict'});
  assert.deepEqual(await applyCash(c,operation(a,'100','job:fixture01','alice','different')),{code:'conflict'});
  assert.deepEqual(await applyCash(c,operation(b,'100','job:fixture01','bob')),{code:'conflict'});
  assert.equal(await readCash(c,'bob',b),'0');
  const count=await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger');
  assert.equal(count.rows[0].n,1);
});
test('insufficient funds never create debt; overflow never wraps; replay is historical',async t=>{
  const {c,a}=await fixture(t);
  assert.deepEqual(await applyCash(c,operation(a,'-20','purchase:early')),{code:'insufficient'});
  await applyCash(c,operation(a,'50','reward:1'));
  const paid=await applyCash(c,operation(a,'-20','purchase:early','alice','vehicle:purchase'));
  assert.equal(paid.code,'applied');assert.equal(paid.receipt.balanceAfter,'30');
  assert.deepEqual(await applyCash(c,operation(a,'-31','purchase:another')),{code:'insufficient'});
  assert.equal(await readCash(c,'alice',a),'30');
  assert.equal((await applyCash(c,operation(a,'50','reward:1'))).receipt.balanceAfter,'50');
  assert.equal(await readCash(c,'alice',a),'30');
  assert.equal((await applyCash(c,operation(a,'9007199254740961','max'))).code,'applied');
  assert.equal(await readCash(c,'alice',a),'9007199254740991');
  assert.deepEqual(await applyCash(c,operation(a,'1','overflow')),{code:'overflow'});
  assert.equal(await readCash(c,'alice',a),'9007199254740991');
});
test('caller transaction rolls back balance and operation receipt together',async t=>{
  const {c,a}=await fixture(t);
  const key=operation(a,'100','work:retry');
  await assert.rejects(c.tx(async tx=>{
    assert.equal((await applyInTransaction(tx,key)).code,'applied');
    throw Error('later step failed');
  }),/later step failed/);
  assert.equal(await readCash(c,'alice',a),'0');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,0);
  assert.equal((await applyCash(c,key)).code,'applied');
  assert.equal(await readCash(c,'alice',a),'100');
});
test('cash and vehicle ownership compose in one transaction without partial state',async t=>{
  const {c,a}=await fixture(t);
  const {prepareOwnership,recordInTransaction,listOwned}=require('../packages/rp/vehicles/ownership');
  await prepareOwnership(c);
  await applyCash(c,operation(a,'100','fixture:grant'));
  const purchase=operation(a,'-65','fixture:purchase','alice','vehicle:purchase');
  const acquisition={owner:'alice',characterId:a,acquisitionKey:'fixture:purchase',model:'blista'};
  await assert.rejects(c.tx(async tx=>{
    assert.equal((await applyInTransaction(tx,purchase)).code,'applied');
    assert.equal((await recordInTransaction(tx,acquisition)).code,'recorded');
    throw Error('combined rollback');
  }),/combined rollback/);
  assert.equal(await readCash(c,'alice',a),'100');
  assert.deepEqual(await listOwned(c,'alice',a),{vehicles:[],nextCursor:null});
  await c.tx(async tx=>{
    assert.equal((await applyInTransaction(tx,purchase)).code,'applied');
    assert.equal((await recordInTransaction(tx,acquisition)).code,'recorded');
  });
  assert.equal(await readCash(c,'alice',a),'35');
  assert.equal((await listOwned(c,'alice',a)).vehicles.length,1);
});
