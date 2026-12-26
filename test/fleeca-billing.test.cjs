'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const terms=()=>({version:'billing-v1',timeBasis:'fixture-clock-v1',fees:{standard:'3',premium:'4',luxury:'5'}});
const window={periodId:'fixture-p1',startTick:'10',endTick:'20'};
const policy=()=>b.createBillingPolicy(terms());
const request=(p,pol=policy(),w=window)=>({...p,...b.quoteBillingPeriod(pol,'standard',w),observedTick:w.startTick});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  t.after(()=>db.close());
  await migrate(c);const store=new Store(c);
  const alice={owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id};
  const bob={owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id};
  const legacy={owner:'legacy',characterId:(await store.create('legacy','l','Лена','Зорина')).id};
  await b.prepareCardOpening(c);
  const opening=b.createOpeningPolicy({version:'opening-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const p of [alice,bob]){
    await applyCash(c,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'100'});
    assert.equal((await b.openWithCard(c,opening,{...p,operationKey:'bank:open:'+p.characterId,branchId:'fixture-branch',
      policyVersion:'opening-v1',tariff:'standard',initialFee:'10'})).code,'opened');
  }
  await b.openAccount(c,{...legacy,branchId:'fixture-branch',operationKey:'bank:open:legacy'});
  await b.prepareCardBilling(c);return {c,alice,bob,legacy};
}
test('billing quote requires trusted version, explicit time basis, all positive fees and exact bounded window',()=>{
  const raw=terms(),p=b.createBillingPolicy(raw);raw.fees.standard='999';
  const expected={policyVersion:'billing-v1',timeBasis:'fixture-clock-v1',tariff:'standard',serviceFee:'3',...window};
  assert.deepEqual(b.quoteBillingPeriod(p,'standard',window),expected);
  assert.equal(b.quoteBillingPeriod(raw,'standard',window),null);
  for(const bad of [{}, {...terms(),timeBasis:undefined},{...terms(),version:'bad\n'},{...terms(),fees:{standard:'3'}},
    {...terms(),fees:{...terms().fees,standard:'0'}},{...terms(),fees:{...terms().fees,standard:'9007199254740992'}}])
    assert.equal(b.createBillingPolicy(bad),null);
  for(const bad of [null,{...window,periodId:'x\n'},{...window,startTick:'01'},{...window,endTick:20},
    {...window,endTick:'10'},{...window,startTick:'-1'},{...window,endTick:'9223372036854775808'}])
    assert.equal(b.quoteBillingPeriod(p,'standard',bad),null);
  assert.equal(b.quoteBillingPeriod(p,'other',window),null);
});
test('migration preserves paid opening; owner scoped durable quote is never proof of payment or active status',async t=>{
  const {c,alice,bob,legacy}=await fixture(t);await b.prepareCardBilling(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=62')).rows.length,1);
  assert.deepEqual(await b.readCardBillingState(c,alice),{kind:'unconfigured',accountNumber:'1'});
  assert.equal(await b.readCardBillingState(c,{...alice,owner:'bob'}),null);
  assert.equal(await b.readCardBillingState(c,legacy),null);
  const p=policy(),q=request(alice,p);
  const state={kind:'quoted',accountNumber:'1',...b.quoteBillingPeriod(p,'standard',window)};
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,observedTick:'9'}),{code:'outside_window'});
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,observedTick:'20'}),{code:'outside_window'});
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,owner:'bob'}),{code:'denied'});
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,...legacy}),{code:'unissued'});
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,serviceFee:'4'}),{code:'quote_changed'});
  assert.deepEqual(await b.recordCardPeriod(c,p,q),{code:'recorded',state});
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,observedTick:'99'}),{code:'replayed',state});
  assert.deepEqual(await b.readCardBillingState(c,alice),state);
  assert.equal((await c.query('SELECT recorded_tick::text AS tick FROM regal_bank_card_periods')).rows[0].tick,'10');
  assert.deepEqual(await b.readCardBillingState(c,bob),{kind:'unconfigured',accountNumber:'2'});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'90');
  assert.equal((await b.readAccount(c,alice)).balance,'0');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,4);
});
test('period IDs, time basis, versioned terms and monotonic windows fail closed; an error rolls back policy and quote',async t=>{
  const {c,alice,bob}=await fixture(t),p=policy(),q=request(alice,p);
  const poison={tx(){throw Error('invalid reached SQL');},query(){throw Error('invalid reached SQL');}};
  assert.deepEqual(await b.recordCardPeriod(poison,null,q),{code:'invalid'});
  assert.deepEqual(await b.recordCardPeriod(poison,p,{...q,observedTick:'01'}),{code:'invalid'});
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,params)=>{
    if(sql.startsWith('INSERT INTO regal_bank_card_periods'))throw Error('fixture period failure');
    return t.query(sql,params);
  }}))};
  await assert.rejects(b.recordCardPeriod(fault,p,q),/fixture period failure/);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_billing_policies')).rows[0].n,0);
  assert.equal((await b.recordCardPeriod(c,p,q)).code,'recorded');
  assert.deepEqual(await b.recordCardPeriod(c,p,{...q,endTick:'21'}),{code:'conflict'});
  const next={periodId:'fixture-p2',startTick:'20',endTick:'29'};
  assert.deepEqual(await b.recordCardPeriod(c,p,request(alice,p,{...next,startTick:'19'})),{code:'window_conflict'});
  const changed=b.createBillingPolicy({...terms(),fees:{...terms().fees,premium:'9'}});
  assert.deepEqual(await b.recordCardPeriod(c,changed,request(bob,changed)),{code:'policy_conflict'});
  const newBasis=b.createBillingPolicy({...terms(),version:'billing-v2',timeBasis:'other-clock'});
  assert.deepEqual(await b.recordCardPeriod(c,newBasis,request(alice,newBasis,next)),{code:'window_conflict'});
  const v2=b.createBillingPolicy({...terms(),version:'billing-v2',fees:{...terms().fees,standard:'8'}});
  assert.equal((await b.recordCardPeriod(c,v2,request(alice,v2,next))).code,'recorded');
  assert.equal((await b.recordCardPeriod(c,v2,q)).code,'replayed');
  assert.equal((await b.readCardBillingState(c,alice)).periodId,next.periodId);
  assert.equal((await b.readCardBillingState(c,alice)).serviceFee,'8');
});

test('composite policy conflict at concurrent insert is arbitrated without accepting mismatched terms',async t=>{
  const {c,alice,bob}=await fixture(t),winner=policy();
  assert.equal((await b.recordCardPeriod(c,winner,request(alice,winner))).code,'recorded');
  // PGlite serializes connections. Model the actual PG CI interleaving at
  // the SQL boundary: the competing committed version has BOTH unique keys,
  // but a version-only arbiter may raise 23505 on the composite unique index.
  // All winner rows, exact reads and subsequent writes remain real PGlite.
  let attempts=0;
  const conflict={tx:fn=>c.tx(tx=>fn({query:(sql,params)=>{
    if(sql.startsWith('INSERT INTO regal_bank_billing_policies')){
      attempts++;
      if(params[0]===winner.version&&params[1]===winner.timeBasis&&!/ON CONFLICT DO NOTHING$/.test(sql)){
        const error=Error('duplicate key value violates unique constraint regal_bank_billing_policies_version_time_basis_key');
        error.code='23505';error.constraint='regal_bank_billing_policies_version_time_basis_key';throw error;
      }
    }
    return tx.query(sql,params);
  }}))};
  for(const contender of [
    b.createBillingPolicy({...terms(),fees:{...terms().fees,standard:'9'}}),
    b.createBillingPolicy({...terms(),timeBasis:'other-clock'}),
    b.createBillingPolicy({...terms(),fees:{...terms().fees,luxury:'9'}})
  ])assert.deepEqual(await b.recordCardPeriod(conflict,contender,request(bob,contender)),{code:'policy_conflict'});
  assert.deepEqual(await b.readCardBillingState(c,bob),{kind:'unconfigured',accountNumber:'2'});
  const equal=policy();
  assert.equal((await b.recordCardPeriod(conflict,equal,request(bob,equal))).code,'recorded');
  assert.equal(attempts,4);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_billing_policies')).rows[0].n,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_card_periods')).rows[0].n,2);
  for(const p of [alice,bob])assert.equal(await readCash(c,p.owner,p.characterId),'90');
});
