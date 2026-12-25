'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const request=(a,key,kind='deposit',amount='10')=>({...a,accountNumber:'1',operationKey:'bank:cash:'+key,kind,amount});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareFleeca(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id};
  for(const p of [a,z]){
    await b.openAccount(c,{...p,branchId:'fixture',operationKey:'bank:open:'+p.owner});
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'100'});
  }
  return {c,a,z};
}
test('guarded cash movement uses exact account/key/kind/amount, historical receipt scoped to both linked journals',async t=>{
  const {c,a,z}=await fixture(t),q=request(a,'deposit'),live=()=>true;
  const poison={tx(){assert.fail('unexpected SQL');},query(){assert.fail('unexpected SQL');}};
  assert.deepEqual(await b.moveCashAt(poison,q,()=>false),{code:'denied'});
  assert.deepEqual(await b.moveCashAt(poison,q,()=>1),{code:'denied'});
  assert.deepEqual(await b.moveCashAt(poison,q,()=>{throw Error('fixture guard');}),{code:'denied'});
  assert.deepEqual(await b.moveCashAt(poison,q,null),{code:'invalid'});
  assert.deepEqual(await b.moveCashAt(poison,{...q,accountNumber:'01'},live),{code:'invalid'});
  assert.deepEqual(await b.moveCashAt(poison,{...q,fee:'1'},live),{code:'invalid'});
  assert.deepEqual(await b.moveCashAt(c,{...q,accountNumber:'2'},live),{code:'conflict'});
  const first=await b.moveCashAt(c,q,live);
  assert.deepEqual(first,{code:'applied',receipt:{kind:'deposit',amount:'10',accountNumber:'1',bankAfter:'10',cashAfter:'90'}});
  const second=await b.moveCashAt(c,request(a,'withdraw','withdraw','4'),live);
  assert.deepEqual(second,{code:'applied',receipt:{kind:'withdraw',amount:'4',accountNumber:'1',bankAfter:'6',cashAfter:'94'}});
  assert.deepEqual(await b.moveCashAt(c,q,live),{code:'replayed',receipt:first.receipt});
  assert.deepEqual(await b.readCashMoveReceipt(c,q),first.receipt);
  assert.deepEqual(await b.readCashMoveReceipt(c,request(a,'withdraw','withdraw','4')),second.receipt);
  for(const change of [{...z},{owner:'bob'},{kind:'withdraw'},{amount:'11'},{accountNumber:'2'},{operationKey:'bank:cash:missing'}])
    assert.equal(await b.readCashMoveReceipt(c,{...q,...change}),null);
  assert.equal(await b.readCashMoveReceipt(poison,{...q,amount:'01'}),null);
  assert.deepEqual(await b.readCashMoveReceiptAt(c,q,live),{code:'settled',receipt:first.receipt});
  assert.deepEqual(await b.readCashMoveReceiptAt(poison,q,()=>false),{code:'denied'});
  assert.equal(await readCash(c,a.owner,a.characterId),'94');
  assert.equal((await b.readAccount(c,a)).balance,'6');
});
test('revoking after nested cash SQL, bank receipt or final update rolls back both journals and balances',async t=>{
  const {c,a}=await fixture(t);
  for(const prefix of ['INSERT INTO regal_cash_ledger','INSERT INTO regal_bank_ledger','UPDATE regal_bank_accounts SET balance=']){
    let live=true;
    const db={tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
      const r=await t.query(sql,args);if(sql.startsWith(prefix))live=false;return r;
    }}))};
    const q=request(a,'rollback');
    assert.deepEqual(await b.moveCashAt(db,q,()=>live),{code:'denied'});
    assert.equal(await b.readCashMoveReceipt(c,q),null);
    assert.equal((await b.readAccount(c,a)).balance,'0');
    assert.equal(await readCash(c,a.owner,a.characterId),'100');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,2);
  }
  assert.equal((await b.moveCashAt(c,request(a,'rollback'),()=>true)).code,'applied');
});
test('commit uncertainty and stale recovery are not failure or success; exact recovery never replays payment',async t=>{
  const {c,a}=await fixture(t);let live=true,mode='context';
  const db={tx:async fn=>{
    const result=await c.tx(fn);
    if(mode==='context')live=false;else throw Error('fixture lost commit response');
    return result;
  }};
  const first=request(a,'commit');
  assert.deepEqual(await b.moveCashAt(db,first,()=>live),{code:'unknown'});
  live=true;
  const receipt=await b.readCashMoveReceiptAt(c,first,()=>live);
  assert.equal(receipt.code,'settled');assert.equal(receipt.receipt.bankAfter,'10');
  mode='exception';
  const second=request(a,'commit2','withdraw','3');
  assert.deepEqual(await b.moveCashAt(db,second,()=>live),{code:'unknown'});
  const settled=await b.readCashMoveReceiptAt(c,second,()=>live);
  assert.equal(settled.receipt.bankAfter,'7');
  const stale={query:async(...args)=>{const result=await c.query(...args);live=false;return result;}};
  assert.deepEqual(await b.readCashMoveReceiptAt(stale,second,()=>live),{code:'unknown'});
  assert.equal(await readCash(c,a.owner,a.characterId),'93');
  assert.equal((await b.readAccount(c,a)).balance,'7');
});
test('final callback guard, orphan cash ledger and altered receipt cannot authorize movement',async t=>{
  const {c,a}=await fixture(t);let calls=0;
  assert.equal((await b.moveCashAt(c,request(a,'reference'),()=>{calls++;return true;})).code,'applied');
  const finalCheck=calls-1;let observed=0;
  const q=request(a,'final-boundary');
  assert.deepEqual(await b.moveCashAt(c,q,()=>++observed<finalCheck),{code:'denied'});
  assert.equal(observed,finalCheck);
  assert.equal(await b.readCashMoveReceipt(c,q),null);
  assert.equal((await b.readAccount(c,a)).balance,'10');
  const orphan=request(a,'orphan');
  await applyCash(c,{...a,operationKey:orphan.operationKey,source:'bank:deposit',delta:'-10'});
  assert.equal(await b.readCashMoveReceipt(c,orphan),null);
  assert.deepEqual(await b.moveCashAt(c,orphan,()=>true),{code:'conflict'});
  assert.equal((await b.readAccount(c,a)).balance,'10');
  assert.equal(await readCash(c,a.owner,a.characterId),'80');
  assert.deepEqual(await b.moveCashAt(c,{...request(a,'reference'),amount:'11'},()=>true),{code:'conflict'});
});
