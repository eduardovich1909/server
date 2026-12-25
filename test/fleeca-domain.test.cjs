'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {readCash,applyCash}=require('../packages/rp/economy/cash');
const bank=()=>require('../packages/rp/economy/fleeca');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);
  const a=new Store(c);
  // Character IDs need not be account opening order.
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const bob=await a.create('bob','first','Борис','Денисов');
  return {c,alice:{owner:'alice',characterId:alice.id},alt:{owner:'alice',characterId:alt.id},bob:{owner:'bob',characterId:bob.id}};
}
const open=(claim,key)=>({...claim,branchId:'fixture-branch',operationKey:'bank:open:'+key});
const move=(claim,key,kind,amount)=>({...claim,operationKey:'bank:cash:'+key,kind,amount});
const credit=(c,p,amount)=>applyCash(c,{...p,operationKey:'test:credit:'+p.characterId,source:'fixture:credit',delta:amount});
test('explicit opening only, committed sequential numbers independent of static ID, rollback does not consume number',async t=>{
  const {c,alice,bob,alt}=await fixture(t),b=bank();
  await b.prepareFleeca(c);await b.prepareFleeca(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=59')).rows.length,1);
  assert.deepEqual(await b.readAccount(c,bob),{kind:'unopened'});
  assert.equal(await b.readAccount(c,{...bob,owner:'alice'}),null);
  const qb=open(bob,'first');
  assert.deepEqual(await b.openAccount(c,qb),{code:'opened',accountNumber:'1'});
  assert.deepEqual(await b.openAccount(c,qb),{code:'replayed',accountNumber:'1'});
  assert.deepEqual(await b.openAccount(c,open(bob,'again')),{code:'exists',accountNumber:'1'});
  assert.deepEqual(await b.openAccount(c,{...qb,branchId:'different'}),{code:'conflict'});
  assert.deepEqual(await b.openAccount(c,open(alice,'first')),{code:'conflict'});
  assert.deepEqual(await b.openAccount(c,{...open(alice,'second'),owner:'bob'}),{code:'denied'});
  await assert.rejects(c.tx(async tx=>{
    assert.equal((await b.openInTransaction(tx,open(alice,'second'))).accountNumber,'2');
    throw Error('fixture rollback');
  }),/fixture rollback/);
  assert.deepEqual(await b.readAccount(c,alice),{kind:'unopened'});
  assert.deepEqual(await b.openAccount(c,open(alt,'third')),{code:'opened',accountNumber:'2'});
  assert.deepEqual(await b.openAccount(c,open(alice,'second')),{code:'opened',accountNumber:'3'});
  assert.deepEqual(await b.readAccount(c,alice),{kind:'account',accountNumber:'3',balance:'0'});
  assert.deepEqual(await b.readAccount(c,bob),{kind:'account',accountNumber:'1',balance:'0'});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'0');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
});
test('cash deposit and withdrawal are atomic exact historical receipts, no cross-character or unowned money',async t=>{
  const {c,alice,bob,alt}=await fixture(t),b=bank();await b.prepareFleeca(c);
  assert.deepEqual(await b.moveCash(c,move(alice,'no-account','deposit','10')),{code:'unopened'});
  await b.openAccount(c,open(alice,'a'));await b.openAccount(c,open(bob,'b'));
  await credit(c,alice,'100');
  const d=move(alice,'d','deposit','30');
  const r={kind:'deposit',amount:'30',accountNumber:'1',bankAfter:'30',cashAfter:'70'};
  assert.deepEqual(await b.moveCash(c,d),{code:'applied',receipt:r});
  assert.deepEqual(await b.moveCash(c,move(alice,'w','withdraw','20')),{code:'applied',receipt:{kind:'withdraw',amount:'20',accountNumber:'1',bankAfter:'10',cashAfter:'90'}});
  assert.deepEqual(await b.moveCash(c,d),{code:'replayed',receipt:r});
  assert.equal(await readCash(c,alice.owner,alice.characterId),'90');
  assert.deepEqual(await b.readAccount(c,alice),{kind:'account',accountNumber:'1',balance:'10'});
  for(const other of [{...d,amount:'31'},{...d,kind:'withdraw'},{...d,...bob}])assert.deepEqual(await b.moveCash(c,other),{code:'conflict'});
  assert.deepEqual(await b.moveCash(c,{...d,owner:'bob'}),{code:'denied'});
  assert.deepEqual(await b.moveCash(c,{...d,...alt}),{code:'unopened'});
  assert.deepEqual(await b.moveCash(c,move(alice,'too-big','withdraw','11')),{code:'insufficient'});
  assert.deepEqual(await b.moveCash(c,move(alice,'too-big2','deposit','91')),{code:'insufficient'});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,2);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source IN ('bank:deposit','bank:withdraw')")).rows[0].n,2);
});
test('malformed, overflow, transaction rollback and orphan cash receipt cannot mint bank money',async t=>{
  const {c,alice}=await fixture(t),b=bank();await b.prepareFleeca(c);
  const poison={tx(){throw Error('invalid reached SQL');},query(){throw Error('invalid reached SQL');}};
  for(const x of [{amount:'0'},{amount:'01'},{amount:'1.0'},{amount:1},{amount:'-1'},{amount:'9007199254740992'},
    {amount:'1\n'},{kind:'credit'},{operationKey:'bank:cash:bad\n'},{characterId:'1\n'}])
    assert.deepEqual(await b.moveCash(poison,{...move(alice,'invalid','deposit','1'),...x}),{code:'invalid'});
  assert.deepEqual(await b.openAccount(poison,{...open(alice,'invalid'),branchId:'bad id'}),{code:'invalid'});
  assert.equal(await b.readAccount(poison,{...alice,characterId:'01'}),null);
  await b.openAccount(c,open(alice,'a'));await credit(c,alice,'9007199254740991');
  const first=move(alice,'max','deposit','9007199254740991');
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,params)=>{
    if(sql.startsWith('UPDATE regal_bank_accounts SET balance='))throw Error('fixture bank failure');
    return t.query(sql,params);
  }}))};
  await assert.rejects(b.moveCash(fault,first),/fixture bank failure/);
  assert.equal(await readCash(c,alice.owner,alice.characterId),'9007199254740991');
  assert.deepEqual(await b.readAccount(c,alice),{kind:'account',accountNumber:'1',balance:'0'});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
  assert.equal((await b.moveCash(c,first)).code,'applied');
  await applyCash(c,{...alice,operationKey:'fixture:second-credit',source:'fixture:credit',delta:'9007199254740991'});
  assert.deepEqual(await b.moveCash(c,move(alice,'overflow-bank','deposit','1')),{code:'overflow'});
  assert.deepEqual(await b.moveCash(c,move(alice,'overflow-cash','withdraw','1')),{code:'overflow'});
  const orphan=move(alice,'orphan','withdraw','1');
  await applyCash(c,{...alice,operationKey:'fixture:debit',source:'fixture:debit',delta:'-1'});
  await applyCash(c,{...alice,operationKey:orphan.operationKey,source:'bank:withdraw',delta:'1'});
  assert.deepEqual(await b.moveCash(c,orphan),{code:'conflict'});
  assert.deepEqual(await b.readAccount(c,alice),{kind:'account',accountNumber:'1',balance:'9007199254740991'});
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,1);
});
