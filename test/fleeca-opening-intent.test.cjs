'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareOpeningIntents(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  await applyCash(c,{...a,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
  const policy=b.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
  const req=(key='a')=>({...a,operationKey:'bank:open:'+key.repeat(32),branchId:'fixture-branch',...b.quoteOpening(policy,'standard')});
  return {c,a,policy,req};
}
test('durable reserved intent blocks another key and same-key retry without original attempt proof',async t=>{
  const {c,a,policy,req}=await fixture(t);await b.prepareOpeningIntents(c);
  const q=req(),reserved=await b.reserveOpeningIntent(c,q);
  assert.equal(reserved.code,'reserved');assert.match(reserved.attemptToken,/^[0-9a-f]{32}$/);
  assert.deepEqual(await b.readPendingOpeningIntent(c,a),{operationKey:q.operationKey,branchId:q.branchId,tariff:q.tariff,policyVersion:q.policyVersion,initialFee:q.initialFee});
  assert.equal(await b.readPendingOpeningIntent(c,{...a,owner:'foreign'}),null);
  await assert.rejects(c.query("UPDATE regal_bank_opening_intents SET initial_fee=1 WHERE operation_key=$1",[q.operationKey]),/immutable/i);
  await assert.rejects(c.query("UPDATE regal_bank_opening_intents SET state='settled',settled_key=operation_key WHERE operation_key=$1",[q.operationKey]),/exact paid receipt/i);
  assert.deepEqual(await b.reserveOpeningIntent(c,req('b')),{code:'recoveryRequired',operationKey:q.operationKey});
  assert.deepEqual(await b.reserveOpeningIntent(c,q),{code:'recoveryRequired',operationKey:q.operationKey});
  assert.deepEqual(await b.openWithCard(c,policy,req('b')),{code:'recoveryRequired',operationKey:q.operationKey});
  assert.deepEqual(await b.openWithCard(c,policy,q),{code:'recoveryRequired',operationKey:q.operationKey});
  assert.deepEqual(await b.reconcileOpeningIntent(c,a,q.operationKey),{code:'unknown'});
  const result=await b.openWithCardAt(c,policy,q,()=>true,reserved.attemptToken);assert.equal(result.code,'opened');
  assert.deepEqual(await b.reserveOpeningIntent(c,req('b')),{code:'recoveryRequired',operationKey:q.operationKey});
  assert.deepEqual(await b.reconcileOpeningIntent(c,a,q.operationKey),{code:'settled',receipt:result.receipt});
  assert.deepEqual(await b.reconcileOpeningIntent(c,a,q.operationKey),{code:'settled',receipt:result.receipt});
  assert.equal(await b.readPendingOpeningIntent(c,a),null);
  assert.equal(await readCash(c,a.owner,a.characterId),'90');
  assert.equal((await b.reserveOpeningIntent(c,req('b'))).code,'exists');
});
test('known precommit refusal may close exact reservation only with original proof; unknown absent receipt remains pending',async t=>{
  const {c,a,policy,req}=await fixture(t),q=req(),r=await b.reserveOpeningIntent(c,q);
  assert.deepEqual(await b.openWithCardAt(c,policy,q,()=>false,r.attemptToken),{code:'denied'});
  assert.deepEqual(await b.releaseOpeningIntent(c,q,'0'.repeat(32),'denied'),{code:'unknown'});
  assert.deepEqual(await b.reconcileOpeningIntent(c,a,q.operationKey),{code:'unknown'});
  assert.deepEqual(await b.releaseOpeningIntent(c,q,r.attemptToken,'unknown'),{code:'invalid'});
  assert.equal((await b.releaseOpeningIntent(c,q,r.attemptToken,'denied')).code,'released');
  assert.equal(await b.readPendingOpeningIntent(c,a),null);
  assert.equal((await b.reserveOpeningIntent(c,req('b'))).code,'reserved');
  assert.equal(await readCash(c,a.owner,a.characterId),'100');
});
test('durable pending budget is bounded without evicting earlier uncertain intent',async t=>{
  const {c,a,req}=await fixture(t),s=new Store(c),first=req();
  assert.equal((await b.reserveOpeningIntent(c,first)).code,'reserved');
  for(let i=0;i<64;i++){
    const owner='budget-'+i,characterId=(await s.create(owner,'first','Иван','Тест'+'абвгдежзийклмнопрстуфхцчшщэюя'[Math.floor(i/26)]+'абвгдежзийклмнопрстуфхцчшщэюя'[i%26])).id;
    const q={...req(),owner,characterId,operationKey:'bank:open:'+(i+100).toString(16).padStart(32,'0')};
    assert.equal((await b.reserveOpeningIntent(c,q)).code,i===63?'busy':'reserved');
  }
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_bank_opening_intents WHERE state='pending'")).rows[0].n,64);
  assert.equal((await b.readPendingOpeningIntent(c,a)).operationKey,first.operationKey);
});
