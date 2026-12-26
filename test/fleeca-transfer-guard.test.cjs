'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const w=(extra={})=>({policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing',usageBasis:'principal',
  periodId:'p1',startTick:'10',endTick:'20',observedTick:'10',...extra});
const q=(a,z,key,extra={})=>({...a,senderAccountNumber:'1',recipientCharacterId:z.characterId,recipientAccountNumber:'2',
  operationKey:'bank:transfer:'+key,amount:'10',fee:'2',...extra});
async function fixture(t,managed=false){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareCardOpening(c);if(managed)await b.prepareManagedTransferUsage(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id};
  const opening=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const p of [a,z]){
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'110'});
    await b.openWithCard(c,opening,{...p,branchId:'fixture',operationKey:'bank:open:'+p.owner,...b.quoteOpening(opening,'standard')});
    await b.moveCash(c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'100'});
  }
  if(managed)assert.equal((await b.enrollManagedTransferUsage(c,a,w())).code,'enrolled');
  return {c,a,z};
}
test('guarded transfer requires exact sender account and explicit recipient/fee, historical recovery only exact owned sender',async t=>{
  const {c,a,z}=await fixture(t),request=q(a,z,'first'),live=()=>true;
  const poison={query(){assert.fail('unexpected SQL');},tx(){assert.fail('unexpected SQL');}};
  assert.deepEqual(await b.transferAt(poison,request,()=>false),{code:'denied'});
  assert.deepEqual(await b.transferAt(poison,request,()=>1),{code:'denied'});
  assert.deepEqual(await b.transferAt(poison,{...request,fee:undefined},live),{code:'invalid'});
  assert.deepEqual(await b.transferAt(poison,{...request,senderAccountNumber:'01'},live),{code:'invalid'});
  assert.deepEqual(await b.transferAt(c,{...request,senderAccountNumber:'2'},live),{code:'conflict'});
  const first=await b.transferAt(c,request,live);
  assert.deepEqual(first,{code:'applied',receipt:{recipient:{accountNumber:'2',characterId:z.characterId,name:'Борис Иванов'},
    amount:'10',fee:'2',debited:'12',bankAfter:'88'}});
  assert.equal((await b.readAccount(c,a)).balance,'88');assert.equal((await b.readAccount(c,z)).balance,'110');
  assert.deepEqual(await b.transferAt(c,request,live),{code:'replayed',receipt:first.receipt});
  assert.equal((await b.transferAt(c,q(a,z,'next',{amount:'5',fee:'1'}),live)).code,'applied');
  assert.deepEqual(await b.readTransferReceipt(c,request),first.receipt);
  for(const changed of [{...z},{owner:'bob'},{senderAccountNumber:'2'},{recipientAccountNumber:'1'},
    {recipientCharacterId:a.characterId},{amount:'11'},{fee:'1'},{operationKey:'bank:transfer:missing'}])
    assert.equal(await b.readTransferReceipt(c,{...request,...changed}),null);
  assert.equal(await b.readTransferReceipt(poison,{...request,fee:'00'}),null);
  assert.deepEqual(await b.readTransferReceiptAt(c,request,live),{code:'settled',receipt:first.receipt});
  assert.deepEqual(await b.readTransferReceiptAt(poison,request,()=>false),{code:'denied'});
  assert.equal((await b.readAccount(c,a)).balance,'82');
});
test('guarded tracked transfer revocation rolls back both accounts, receipt and managed usage mark',async t=>{
  const {c,a,z}=await fixture(t,true),request=q(a,z,'tracked');
  assert.deepEqual(await b.transferAt(c,request,()=>true),{code:'usage_required'});
  for(const breakAt of ['sender','recipient','mark']){
    let live=true;
    const db={tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
      const row=await t.query(sql,args);
      if(breakAt==='mark'&&sql.startsWith('INSERT INTO regal_bank_transfer_usage_marks')||
        sql.startsWith('UPDATE regal_bank_accounts SET balance=')&&args[0]===(breakAt==='sender'?'1':breakAt==='recipient'?'2':'none'))live=false;
      return row;
    }}))};
    assert.deepEqual(await b.transferAt(db,request,()=>live,w()),{code:'denied'});
    assert.equal((await b.readAccount(c,a)).balance,'100');assert.equal((await b.readAccount(c,z)).balance,'100');
    assert.equal(await b.readTransferReceipt(c,request,w()),null);
    assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedPrincipal,'0');
  }
  const result=await b.transferAt(c,request,()=>true,w());
  assert.equal(result.code,'applied');
  assert.deepEqual(await b.readTransferReceipt(c,request,w()),result.receipt);
  assert.equal(await b.readTransferReceipt(c,request,w({observedTick:'11'})),null);
  assert.equal(await b.readTransferReceipt(c,request,w({policyVersion:'other'})),null);
  assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedPrincipal,'10');
  assert.equal((await b.readAccount(c,a)).balance,'88');
});
test('post-COMMIT loss is unknown, exact recovery proves original without mutation and stale recovery returns unknown',async t=>{
  const {c,a,z}=await fixture(t,true),request=q(a,z,'unknown');let live=true;
  const db={tx:async fn=>{await c.tx(fn);throw Error('fixture lost commit response');}};
  assert.deepEqual(await b.transferAt(db,request,()=>live,w()),{code:'unknown'});
  const recovered=await b.readTransferReceiptAt(c,request,()=>live,w());
  assert.equal(recovered.code,'settled');assert.equal(recovered.receipt.debited,'12');
  const stale={query:async(...args)=>{const row=await c.query(...args);live=false;return row;}};
  assert.deepEqual(await b.readTransferReceiptAt(stale,request,()=>live,w()),{code:'unknown'});
  assert.equal((await b.readAccount(c,a)).balance,'88');assert.equal((await b.readAccount(c,z)).balance,'110');
  assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedCount,'1');
});
test('final callback guard prevents COMMIT after all successful transfer SQL',async t=>{
  const {c,a,z}=await fixture(t);let checks=0;
  assert.equal((await b.transferAt(c,q(a,z,'reference'),()=>{checks++;return true;})).code,'applied');
  const finalCheck=checks-1;let observed=0;
  const request=q(a,z,'final');
  assert.deepEqual(await b.transferAt(c,request,()=>++observed<finalCheck),{code:'denied'});
  assert.equal(observed,finalCheck);
  assert.equal(await b.readTransferReceipt(c,request),null);
  assert.equal((await b.readAccount(c,a)).balance,'88');assert.equal((await b.readAccount(c,z)).balance,'110');
});
test('durable reservation blocks fresh and legacy attempts, lost commit recovers only exact original',async t=>{
  const {c,a,z}=await fixture(t,true),request=q(a,z,'intent'),live=()=>true;
  await b.prepareTransferIntents(c);
  const reserved=await b.reserveTransferIntent(c,request,live,w());
  assert.equal(reserved.code,'reserved');
  assert.equal((await b.reserveTransferIntent(c,q(a,z,'other'),live,w())).code,'recoveryRequired');
  assert.equal((await b.transfer(c,request,w())).code,'recoveryRequired');
  assert.equal((await b.transferAt(c,q(a,z,'other'),live,w())).code,'recoveryRequired');
  assert.equal((await b.readPendingTransferIntent(c,a)).operationKey,request.operationKey);
  assert.equal(await b.readPendingTransferIntent(c,{...a,owner:z.owner}),null);
  assert.equal((await b.recoverTransferIntent(c,request,live,w())).code,'unknown');
  assert.equal((await b.settleTransferIntent(c,{...request,fee:'3'},reserved.attemptToken,live,w())).code,'recoveryRequired');
  let commits=0;const lost={tx:async fn=>{const result=await c.tx(fn);if(++commits===2)throw Error('lost commit');return result;}};
  assert.equal((await b.settleTransferIntent(lost,request,reserved.attemptToken,live,w())).code,'unknown');
  assert.equal((await b.recoverTransferIntent(c,request,live,w())).code,'settled');
  assert.equal((await b.recoverTransferIntent(c,request,live,w({observedTick:'11'}))).code,'unknown');
  assert.equal((await b.settleTransferIntent(c,request,reserved.attemptToken,live,w())).code,'conflict');
  assert.equal((await b.readAccount(c,a)).balance,'88');
  assert.equal((await b.readAccount(c,z)).balance,'110');
  assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedCount,'1');
});
test('durable pending survives revocation with no receipt and no release or retry',async t=>{
  const {c,a,z}=await fixture(t),request=q(a,z,'pending');
  await b.prepareTransferIntents(c);
  const reserved=await b.reserveTransferIntent(c,request,()=>true);
  let live=true;
  const revoked={tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
    const row=await t.query(sql,args);
    if(sql.startsWith('UPDATE regal_bank_accounts SET balance='))live=false;
    return row;
  }}))};
  assert.equal((await b.settleTransferIntent(revoked,request,reserved.attemptToken,()=>live)).code,'denied');
  assert.equal((await b.readAccount(c,a)).balance,'100');
  assert.equal((await b.readAccount(c,z)).balance,'100');
  assert.equal((await b.recoverTransferIntent(c,request,()=>true)).code,'unknown');
  assert.equal((await b.reserveTransferIntent(c,q(a,z,'new'),()=>true)).code,'recoveryRequired');
  assert.equal((await b.readPendingTransferIntent(c,a)).operationKey,request.operationKey);
  await assert.rejects(c.query("UPDATE regal_bank_transfer_intents SET state='reserved' WHERE operation_key=$1",[request.operationKey]),/invalid transfer intent transition/);
  await assert.rejects(c.query("DELETE FROM regal_bank_transfer_intents WHERE operation_key=$1",[request.operationKey]),/cannot be deleted/);
  await assert.rejects(c.query("UPDATE regal_bank_transfer_intents SET terms='{}'::jsonb WHERE operation_key=$1",[request.operationKey]),/immutable/);
});
test('unknown claim COMMIT consumes original token before debit and never retries',async t=>{
  const {c,a,z}=await fixture(t),request=q(a,z,'claim-lost'),live=()=>true;
  await b.prepareTransferIntents(c);
  const reserved=await b.reserveTransferIntent(c,request,live);
  const lost={tx:async fn=>{await c.tx(fn);throw Error('lost claim COMMIT');}};
  assert.equal((await b.settleTransferIntent(lost,request,reserved.attemptToken,live)).code,'unknown');
  assert.equal((await b.settleTransferIntent(c,request,reserved.attemptToken,live)).code,'recoveryRequired');
  assert.equal((await b.recoverTransferIntent(c,request,live)).code,'unknown');
  assert.equal((await b.readAccount(c,a)).balance,'100');
});
