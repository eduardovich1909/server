'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const d=require('../packages/rp/economy/fleeca-term-deposits');
const rule=(extra={})=>({minPrincipal:'1',maxPrincipal:'50',durationTicks:'20',rateNumerator:'3',rateDenominator:'10',rateBasis:'simple-at-maturity',rounding:'half-up',...extra});
const policy=(extra={})=>d.createTermDepositPolicy({version:'fixture-v1',timeBasis:'fixture-clock',fundingSource:'bank-account',tiers:{start:rule(extra),growth:rule(extra),capital:rule(extra)}});
const clk=tick=>()=>({timeBasis:'fixture-clock',tick});
const claim=(a,key='b',extra={})=>({...a,accountNumber:'1',depositKey:'bank:term:'+'a'.repeat(32),operationKey:'bank:mature:'+key.repeat(32),
  settlementMode:'principal-only-interest-pending',timeBasis:'fixture-clock',observedTick:'120',...extra});
async function fixture(t,terms={}){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await d.prepareMaturePrincipalReturns(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id};
  const opening=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const v of [a,z]){
    await applyCash(c,{...v,operationKey:'fixture:'+v.owner,source:'fixture:credit',delta:'110'});
    await b.openWithCard(c,opening,{...v,operationKey:'bank:open:'+v.owner,branchId:'fixture',...b.quoteOpening(opening,'standard')});
    await b.moveCash(c,{...v,operationKey:'bank:cash:'+v.owner,kind:'deposit',amount:'100'});
  }
  const p=policy(terms),q=d.quoteTermDeposit(p,{...a,accountNumber:'1',operationKey:'bank:term:'+'a'.repeat(32),tier:'start',principal:'15',timeBasis:'fixture-clock',observedTick:'100'});
  assert.equal((await d.placeTermDepositAt(c,p,q,()=>true,clk('100'))).code,'applied');
  return {c,a,z,p,q};
}
test('maturity and exact stored policy required; only principal returned, exact interest estimate remains unsettled',async t=>{
  const {c,a,z,p,q}=await fixture(t);
  assert.equal(await d.quoteMaturePrincipalReturn(c,p,claim(a,'b',{observedTick:'119'})),null);
  assert.equal(await d.quoteMaturePrincipalReturn(c,p,claim(a,'b',{timeBasis:'other'})),null);
  assert.equal(await d.quoteMaturePrincipalReturn(c,p,claim(a,'b',{settlementMode:'full-payout'})),null);
  assert.equal(await d.quoteMaturePrincipalReturn(c,policy({rateNumerator:'4'}),claim(a)),null);
  assert.equal(await d.quoteMaturePrincipalReturn(c,p,claim(z)),null);
  const quote=await d.quoteMaturePrincipalReturn(c,p,claim(a));
  assert.equal(quote.principal,'15');assert.equal(quote.interestEstimate,'5');assert.equal(quote.bankCredit,'15');
  assert.equal(quote.interestSettlement,'unsettled');assert.ok(Object.isFrozen(quote));
  const poison={tx(){assert.fail('unexpected SQL');}};
  assert.deepEqual(await d.returnMaturePrincipalAt(poison,p,{...quote},()=>true,clk('120')),{code:'invalid'});
  assert.deepEqual(await d.returnMaturePrincipalAt(poison,p,quote,()=>false,clk('120')),{code:'denied'});
  assert.deepEqual(await d.returnMaturePrincipalAt(poison,p,quote,()=>true,clk('119')),{code:'denied'});
  const before=await d.readTermDepositPosition(c,a,q.operationKey);assert.equal(before.state,'principal-held');
  const result=await d.returnMaturePrincipalAt(c,p,quote,()=>true,clk('120'));
  assert.equal(result.code,'applied');assert.equal(result.receipt.bankAfter,'100');assert.equal(result.receipt.interestEstimate,'5');
  assert.equal(result.receipt.interestSettlement,'unsettled');assert.equal(result.receipt.state,'principal-returned-interest-unsettled');
  assert.equal((await b.readAccount(c,a)).balance,'100');assert.equal(await readCash(c,a.owner,a.characterId),'0');
  assert.deepEqual(await d.returnMaturePrincipalAt(c,p,quote,()=>true,clk('120')),{code:'replayed',receipt:result.receipt});
  assert.deepEqual(await d.readMaturePrincipalReceipt(c,a,quote.operationKey),result.receipt);
  assert.equal(await d.readMaturePrincipalReceipt(c,z,quote.operationKey),null);
  const after=await d.readTermDepositPosition(c,a,q.operationKey);
  assert.equal(after.state,'principal-returned-interest-unsettled');assert.deepEqual(after.returnReceipt,result.receipt);
  const second=await d.quoteMaturePrincipalReturn(c,p,claim(a,'c',{observedTick:'121'}));
  assert.deepEqual(await d.returnMaturePrincipalAt(c,p,second,()=>true,clk('121')),{code:'already_returned'});
  assert.equal((await b.readAccount(c,a)).balance,'100');
});
test('exact integer rounding of stored ratio and late maturity, no interest credit',async t=>{
  for(const [rounding,expected] of [['floor','4'],['ceil','5'],['half-up','5']]){
    const {c,a,p}=await fixture(t,{rounding});
    const quote=await d.quoteMaturePrincipalReturn(c,p,claim(a,'b',{observedTick:'999'}));
    assert.equal(quote.interestEstimate,expected);assert.equal(quote.bankCredit,'15');
  }
});
test('revoked maturity transaction rolls back return and lost COMMIT is owner-scoped recoverable once',async t=>{
  const {c,a,p}=await fixture(t),quote=await d.quoteMaturePrincipalReturn(c,p,claim(a));let live=true,mode='rollback';
  const db={tx:async fn=>{
    const result=await c.tx(t=>fn({query:async(sql,args)=>{
      const row=await t.query(sql,args);
      if(mode==='rollback'&&sql.startsWith('UPDATE regal_bank_accounts SET balance='))live=false;return row;
    }}));
    if(mode==='commit')live=false;
    return result;
  }};
  assert.deepEqual(await d.returnMaturePrincipalAt(db,p,quote,()=>live,clk('120')),{code:'denied'});
  assert.equal((await b.readAccount(c,a)).balance,'85');assert.equal(await d.readMaturePrincipalReceipt(c,a,quote.operationKey),null);
  assert.equal((await d.readTermDepositPosition(c,a,quote.depositKey)).state,'principal-held');
  mode='commit';live=true;
  assert.deepEqual(await d.returnMaturePrincipalAt(db,p,quote,()=>live,clk('120')),{code:'unknown'});
  assert.equal((await d.readMaturePrincipalReceipt(c,a,quote.operationKey)).bankAfter,'100');
  assert.equal((await b.readAccount(c,a)).balance,'100');
  const overflow=await fixture(t);
  await overflow.c.query('UPDATE regal_bank_accounts SET balance=9007199254740990 WHERE account_number=1');
  const q2=await d.quoteMaturePrincipalReturn(overflow.c,overflow.p,claim(overflow.a));
  assert.deepEqual(await d.returnMaturePrincipalAt(overflow.c,overflow.p,q2,()=>true,clk('120')),{code:'overflow'});
  assert.equal(await d.readMaturePrincipalReceipt(overflow.c,overflow.a,q2.operationKey),null);
});
test('large exact interest estimate is never credited; direct mismatched/early return receipt rejected',async t=>{
  const {c,a,p,q}=await fixture(t,{rateNumerator:'9007199254740991',rateDenominator:'1',rounding:'floor'});
  const quote=await d.quoteMaturePrincipalReturn(c,p,claim(a));
  assert.equal(quote.interestEstimate,(15n*9007199254740991n).toString());
  const insert='INSERT INTO regal_bank_term_principal_returns(operation_key,deposit_key,account_number,character_id,return_tick,principal,interest_estimate,bank_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8)';
  await assert.rejects(c.query(insert,['bank:mature:'+'c'.repeat(32),q.operationKey,'1',a.characterId,'119','15',quote.interestEstimate,'100']),/exact mature escrow/i);
  await assert.rejects(c.query(insert,['bank:mature:'+'c'.repeat(32),q.operationKey,'1',a.characterId,'120','15','0','100']),/interest evidence mismatch/i);
  assert.equal((await d.returnMaturePrincipalAt(c,p,quote,()=>true,clk('120'))).code,'applied');
  assert.equal((await b.readAccount(c,a)).balance,'100');
  assert.equal((await d.readMaturePrincipalReceipt(c,a,quote.operationKey)).interestEstimate,quote.interestEstimate);
});
