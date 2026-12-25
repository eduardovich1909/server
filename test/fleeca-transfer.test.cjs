'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);const a=new Store(c);
  const alice={owner:'alice',characterId:(await a.create('alice','a','Анна','Зорина')).id};
  const bob={owner:'bob',characterId:(await a.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await a.create('alice','alt','Лена','Зорина')).id};
  await b.prepareTransfers(c);
  for(const p of [bob,alice]){
    await b.openAccount(c,{...p,branchId:'fixture',operationKey:'bank:open:'+p.characterId});
    await applyCash(c,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'100'});
    await b.moveCash(c,{...p,operationKey:'bank:cash:'+p.characterId,kind:'deposit',amount:'80'});
  }
  return {c,alice,bob,alt};
}
const quote=(a,b,key='first')=>({...a,operationKey:'bank:transfer:'+key,recipientCharacterId:b.characterId,recipientAccountNumber:'1',amount:'30',fee:'2'});
test('recipient is minimal and verified by account number or static ID, only an owned opened sender, no self or automatic opening',async t=>{
  const {c,alice,bob,alt}=await fixture(t);await b.prepareTransfers(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=60')).rows.length,1);
  const recipient={accountNumber:'1',characterId:bob.characterId,name:'Борис Денисов'};
  assert.deepEqual(await b.resolveRecipient(c,alice,{kind:'account',value:'1'}),{code:'ready',recipient});
  assert.deepEqual(await b.resolveRecipient(c,alice,{kind:'character',value:bob.characterId}),{code:'ready',recipient});
  for(const [sender,selector] of [[alice,{kind:'account',value:'2'}],[alice,{kind:'character',value:alt.characterId}],
    [{...alice,owner:'bob'},{kind:'account',value:'1'}],[alt,{kind:'account',value:'1'}],[alice,{kind:'account',value:'999'}]])
    assert.deepEqual(await b.resolveRecipient(c,sender,selector),{code:'unavailable'});
  for(const selector of [{kind:'phone',value:'1'},{kind:'account',value:'01'},{kind:'account',value:'9223372036854775808'},
    {kind:'character',value:'2147483648'},{kind:'account',value:'1\n'}])
    assert.deepEqual(await b.resolveRecipient(c,alice,selector),{code:'invalid'});
});
test('atomic debit amount plus explicit fee, credit exact amount; exact historical receipt and changed scope or terms cannot replay',async t=>{
  const {c,alice,bob,alt}=await fixture(t),q=quote(alice,bob);
  const receipt={recipient:{accountNumber:'1',characterId:bob.characterId,name:'Борис Денисов'},amount:'30',fee:'2',debited:'32',bankAfter:'48'};
  assert.deepEqual(await b.transfer(c,q),{code:'applied',receipt});
  assert.equal((await b.readAccount(c,bob)).balance,'110');assert.equal((await b.readAccount(c,alice)).balance,'48');
  const second=await b.transfer(c,{...q,operationKey:'bank:transfer:second',amount:'1',fee:'0'});
  assert.equal(second.code,'applied');
  assert.deepEqual(await b.transfer(c,q),{code:'replayed',receipt});
  for(const change of [{amount:'31'},{fee:'3'},{recipientAccountNumber:'2'},{recipientCharacterId:alt.characterId}])
    assert.deepEqual(await b.transfer(c,{...q,...change}),{code:'conflict'});
  assert.deepEqual(await b.transfer(c,{...q,owner:'bob'}),{code:'denied'});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'20');assert.equal(await readCash(c,bob.owner,bob.characterId),'20');
  assert.equal((await b.readAccount(c,bob)).balance,'111');assert.equal((await b.readAccount(c,alice)).balance,'47');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_transfers')).rows[0].n,2);
});
test('invalid, denied, mismatched recipient, self, insufficient, overflow and mid-transaction failure do not mutate',async t=>{
  const {c,alice,bob,alt}=await fixture(t),q=quote(alice,bob);
  const poison={tx(){throw Error('invalid reached SQL');},query(){throw Error('invalid reached SQL');}};
  for(const change of [{fee:undefined},{fee:'00'},{fee:'-1'},{amount:'0'},{amount:1},{amount:'9007199254740991',fee:'1'},
    {recipientAccountNumber:'1\n'},{recipientCharacterId:'01'},{operationKey:'bank:transfer:'}])
    assert.deepEqual(await b.transfer(poison,{...q,...change}),{code:'invalid'});
  assert.deepEqual(await b.transfer(c,{...q,recipientAccountNumber:'2'}),{code:'unavailable'});
  assert.deepEqual(await b.transfer(c,{...q,recipientCharacterId:alice.characterId,recipientAccountNumber:'2'}),{code:'unavailable'});
  assert.deepEqual(await b.transfer(c,{...q,...alt}),{code:'unopened'});
  assert.deepEqual(await b.transfer(c,{...q,amount:'80'}),{code:'insufficient'});
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,params)=>{
    if(sql.startsWith('UPDATE regal_bank_accounts SET balance=')&&params[0]==='1')throw Error('fixture credit failure');
    return t.query(sql,params);
  }}))};
  await assert.rejects(b.transfer(fault,q),/fixture credit failure/);
  assert.equal((await b.readAccount(c,alice)).balance,'80');assert.equal((await b.readAccount(c,bob)).balance,'80');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_transfers')).rows[0].n,0);
  // Set a bound fixture, not a gameplay credit interface.
  await c.query('UPDATE regal_bank_accounts SET balance=9007199254740991 WHERE account_number=1');
  assert.deepEqual(await b.transfer(c,q),{code:'overflow'});
  assert.equal((await b.readAccount(c,alice)).balance,'80');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_transfers')).rows[0].n,0);
});
