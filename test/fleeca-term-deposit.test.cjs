'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const d=require('../packages/rp/economy/fleeca-term-deposits');
const tier=(extra={})=>({minPrincipal:'5',maxPrincipal:'50',durationTicks:'20',rateNumerator:'1',rateDenominator:'10',
  rateBasis:'simple-at-maturity',rounding:'floor',...extra});
const terms=(extra={})=>({version:'fixture-v1',timeBasis:'fixture-clock',fundingSource:'bank-account',
  tiers:{start:tier(extra),growth:tier(extra),capital:tier(extra)}});
const q=(a,key='a',extra={})=>({...a,accountNumber:'1',operationKey:'bank:term:'+key.repeat(32),tier:'start',principal:'10',
  timeBasis:'fixture-clock',observedTick:'100',...extra});
const clock=()=>({timeBasis:'fixture-clock',tick:'100'});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await d.prepareTermDeposits(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id};
  const opening=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const p of [a,z]){
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'110'});
    await b.openWithCard(c,opening,{...p,operationKey:'bank:open:'+p.owner,branchId:'fixture',...b.quoteOpening(opening,'standard')});
    await b.moveCash(c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'100'});
  }
  return {c,a,z};
}
test('three explicit amount/duration/rate tiers, exact canonical maturity and no default or fake interest',()=>{
  const raw=terms(),p=d.createTermDepositPolicy(raw);assert.ok(p);assert.ok(Object.isFrozen(p.tiers.start));raw.tiers.start.minPrincipal='99';
  const owner={owner:'alice',characterId:'1'};
  const quote=d.quoteTermDeposit(p,q(owner));assert.equal(quote.maturityTick,'120');assert.equal(quote.principal,'10');
  assert.equal(quote.fundingSource,'bank-account');assert.equal(quote.rateNumerator,'1');assert.equal(quote.interestPayout,undefined);
  for(const bad of [null,{}, {...terms(),version:'bad\n'},{...terms(),fundingSource:'cash'},{...terms(),timeBasis:undefined},
    {...terms(),tiers:{start:tier()}},...[
      {minPrincipal:'0'},{maxPrincipal:'4'},{durationTicks:'0'},{durationTicks:'01'},{rateNumerator:'0'},
      {rateDenominator:undefined},{rateBasis:undefined},{rounding:'guess'}
    ].map(terms)])assert.equal(d.createTermDepositPolicy(bad),null);
  for(const bad of [q(owner,'a',{tier:'other'}),q(owner,'a',{principal:'4'}),q(owner,'a',{principal:'51'}),
    q(owner,'a',{observedTick:'9223372036854775800'}),q(owner,'a',{timeBasis:'other'}),q(owner,'a',{accountNumber:'01'})])
    assert.equal(d.quoteTermDeposit(p,bad),null);
  assert.equal(d.quoteTermDeposit(raw,q(owner)),null);
});
test('only approved exact trusted quote+current explicit clock can fund principal; exact replay and owner-scoped maturity receipt',async t=>{
  const {c,a,z}=await fixture(t),p=d.createTermDepositPolicy(terms()),quote=d.quoteTermDeposit(p,q(a));
  const poison={tx(){assert.fail('unexpected SQL');},query(){assert.fail('unexpected SQL');}};
  assert.deepEqual(await d.placeTermDepositAt(poison,p,{...quote},()=>true,clock),{code:'invalid'});
  assert.deepEqual(await d.placeTermDepositAt(poison,p,quote,()=>false,clock),{code:'denied'});
  assert.deepEqual(await d.placeTermDepositAt(poison,p,quote,()=>1,clock),{code:'denied'});
  assert.deepEqual(await d.placeTermDepositAt(poison,p,quote,()=>true,()=>({timeBasis:'fixture-clock',tick:'101'})),{code:'denied'});
  assert.deepEqual(await d.placeTermDepositAt(c,p,d.quoteTermDeposit(p,q(a,'c',{accountNumber:'2'})),()=>true,clock),{code:'conflict'});
  const first=await d.placeTermDepositAt(c,p,quote,()=>true,clock);assert.equal(first.code,'applied');
  assert.equal(first.receipt.principal,'10');assert.equal(first.receipt.maturityTick,'120');assert.equal(first.receipt.bankAfter,'90');
  assert.equal(first.receipt.state,'principal-held');assert.equal(first.receipt.fundingSource,'bank-account');assert.equal(first.receipt.interestPayout,undefined);
  assert.deepEqual(await d.placeTermDepositAt(c,p,quote,()=>true,clock),{code:'replayed',receipt:first.receipt});
  assert.deepEqual(await d.readTermDepositReceipt(c,a,quote.operationKey),first.receipt);
  assert.equal(await d.readTermDepositReceipt(c,z,quote.operationKey),null);
  assert.equal(await d.readTermDepositReceipt(c,{...a,owner:'foreign'},quote.operationKey),null);
  assert.deepEqual(await d.placeTermDepositAt(c,p,d.quoteTermDeposit(p,q(a,'a',{principal:'11'})),()=>true,clock),{code:'conflict'});
  const change=d.createTermDepositPolicy(terms({rateNumerator:'2'}));
  assert.deepEqual(await d.placeTermDepositAt(c,change,d.quoteTermDeposit(change,q(a,'b')),()=>true,clock),{code:'policy_conflict'});
  assert.equal((await b.readAccount(c,a)).balance,'90');
  assert.equal(await readCash(c,a.owner,a.characterId),'0');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_term_deposits')).rows[0].n,1);
});
test('revocation rolls back debit and receipt, lost commitment is recoverable and no automatic payout',async t=>{
  const {c,a}=await fixture(t),p=d.createTermDepositPolicy(terms()),quote=d.quoteTermDeposit(p,q(a));
  let live=true,mode='rollback';
  const db={tx:async fn=>{
    const result=await c.tx(t=>fn({query:async(sql,args)=>{
      const row=await t.query(sql,args);
      if(mode==='rollback'&&sql.startsWith('UPDATE regal_bank_accounts SET balance='))live=false;
      return row;
    }}));
    if(mode==='commit')live=false;return result;
  }};
  assert.deepEqual(await d.placeTermDepositAt(db,p,quote,()=>live,clock),{code:'denied'});
  assert.equal((await b.readAccount(c,a)).balance,'100');assert.equal(await d.readTermDepositReceipt(c,a,quote.operationKey),null);
  mode='commit';live=true;
  assert.deepEqual(await d.placeTermDepositAt(db,p,quote,()=>live,clock),{code:'unknown'});
  const receipt=await d.readTermDepositReceipt(c,a,quote.operationKey);
  assert.equal(receipt.maturityTick,'120');assert.equal(receipt.bankAfter,'90');
  assert.equal((await b.readAccount(c,a)).balance,'90');
  assert.equal(d.redeem,undefined);assert.equal(d.payout,undefined);
});
