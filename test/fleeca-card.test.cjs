'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const policy=()=>b.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
const req=(p,key='first')=>({...p,operationKey:'bank:open:'+key,branchId:'fixture-branch',policyVersion:'fixture-v1',tariff:'standard',initialFee:'10'});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);const a=new Store(c);
  const alice={owner:'alice',characterId:(await a.create('alice','a','Анна','Зорина')).id};
  const bob={owner:'bob',characterId:(await a.create('bob','b','Борис','Денисов')).id};
  await b.prepareCardOpening(c);return {c,alice,bob};
}
const credit=(c,p,amount,key='credit')=>applyCash(c,{...p,operationKey:'fixture:'+key+':'+p.characterId,source:'fixture:credit',delta:amount});
test('opening policy must explicitly contain three positive fees and version; quote is immutable and no defaults',()=>{
  const values={version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}};
  const p=b.createOpeningPolicy(values);assert.ok(p);
  values.fees.standard='999';
  assert.deepEqual(b.quoteOpening(p,'standard'),{policyVersion:'fixture-v1',tariff:'standard',initialFee:'10'});
  assert.equal(b.quoteOpening(p,'unknown'),null);
  for(const x of [undefined,{}, {...values,version:'bad id'}, {...values,version:'x\n'},
    {...values,fees:{standard:'10',premium:'20'}}, {...values,fees:{...values.fees,standard:'0'}},
    {...values,fees:{...values.fees,standard:10}}, {...values,fees:{...values.fees,luxury:'9007199254740992'}}])
    assert.equal(b.createOpeningPolicy(x),null);
  assert.equal(b.quoteOpening(values,'standard'),null);
});
test('initial fee, account number and durable card issuance commit together, historical receipt only once',async t=>{
  const {c,alice,bob}=await fixture(t);await b.prepareCardOpening(c);const p=policy(),q=req(alice);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=61')).rows.length,1);
  assert.deepEqual(await b.openWithCard(c,p,q),{code:'insufficient'});
  assert.deepEqual(await b.readAccount(c,alice),{kind:'unopened'});
  assert.equal(await b.readInitialCard(c,alice),null);
  await credit(c,alice,'100');
  const receipt={accountNumber:'1',tariff:'standard',policyVersion:'fixture-v1',initialFee:'10',cashAfter:'90'};
  assert.deepEqual(await b.openWithCard(c,p,q),{code:'opened',receipt});
  await credit(c,alice,'5','later');
  assert.deepEqual(await b.openWithCard(c,p,q),{code:'replayed',receipt});
  const replacement=b.createOpeningPolicy({version:'fixture-v2',fees:{standard:'15',premium:'20',luxury:'30'}});
  assert.deepEqual(await b.openWithCard(c,replacement,q),{code:'replayed',receipt});
  assert.deepEqual(await b.readInitialCard(c,alice),{accountNumber:'1',tariff:'standard',policyVersion:'fixture-v1',initialFee:'10'});
  assert.equal(await b.readInitialCard(c,{...alice,owner:'bob'}),null);
  assert.deepEqual(await b.readAccount(c,alice),{kind:'account',accountNumber:'1',balance:'0'});
  for(const change of [{initialFee:'11'},{branchId:'other'},{tariff:'premium'},{policyVersion:'fixture-v2'}])
    assert.deepEqual(await b.openWithCard(c,p,{...q,...change}),{code:'conflict'});
  assert.deepEqual(await b.openWithCard(c,p,{...q,owner:'bob'}),{code:'denied'});
  assert.deepEqual(await b.openWithCard(c,p,req(alice,'second')),{code:'exists',accountNumber:'1'});
  assert.deepEqual(await b.openWithCard(c,p,{...q,...bob}),{code:'conflict'});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'95');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_card_openings')).rows[0].n,1);
});
test('bad quote, legacy/orphan key, and failure after payment do not consume money or account numbers',async t=>{
  const {c,alice,bob}=await fixture(t),p=policy(),q=req(alice);
  const poison={tx(){throw Error('invalid reached SQL');},query(){throw Error('invalid reached SQL');}};
  assert.deepEqual(await b.openWithCard(poison,null,q),{code:'invalid'});
  for(const change of [{initialFee:'0'},{initialFee:'01'},{initialFee:10},{operationKey:'bank:open:x\n'},{tariff:'other'}])
    assert.deepEqual(await b.openWithCard(poison,p,{...q,...change}),{code:'invalid'});
  assert.deepEqual(await b.openWithCard(c,p,{...q,initialFee:'11'}),{code:'quote_changed'});
  assert.deepEqual(await b.openWithCard(c,p,{...q,policyVersion:'fixture-v2'}),{code:'quote_changed'});
  await credit(c,alice,'100');
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,params)=>{
    if(sql.startsWith('INSERT INTO regal_bank_card_openings'))throw Error('fixture card failure');
    return t.query(sql,params);
  }}))};
  await assert.rejects(b.openWithCard(fault,p,q),/fixture card failure/);
  assert.equal(await readCash(c,alice.owner,alice.characterId),'100');
  assert.deepEqual(await b.readAccount(c,alice),{kind:'unopened'});
  await applyCash(c,{...alice,operationKey:q.operationKey,source:'bank:open',delta:'-10'});
  assert.deepEqual(await b.openWithCard(c,p,q),{code:'conflict'});
  assert.deepEqual(await b.readAccount(c,alice),{kind:'unopened'});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'90');
  assert.deepEqual(await b.openAccount(c,{...bob,branchId:'fixture-branch',operationKey:'bank:open:legacy'}),{code:'opened',accountNumber:'1'});
  assert.deepEqual(await b.openWithCard(c,p,req(bob,'legacy')),{code:'conflict'});
  assert.equal(await b.readInitialCard(c,bob),null);
  assert.equal((await b.openWithCard(c,p,req(alice,'good'))).receipt.accountNumber,'2');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_card_openings')).rows[0].n,1);
});
