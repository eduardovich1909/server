'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const window=(extra={})=>({policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing',usageBasis:'principal',
  periodId:'p1',startTick:'10',endTick:'20',observedTick:'11',...extra});
const q=(a,b,key,amount='10',fee='2')=>({...a,recipientAccountNumber:'2',recipientCharacterId:b.characterId,operationKey:'bank:transfer:'+key,amount,fee});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareTransfers(c);const s=new Store(c);
  const a={owner:'a',characterId:(await s.create('a','a','Анна','Зорина')).id},z={owner:'z',characterId:(await s.create('z','z','Борис','Иванов')).id};
  for(const p of [a,z]){
    await b.openAccount(c,{...p,branchId:'fixture',operationKey:'bank:open:'+p.owner});
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'100'});
    await b.moveCash(c,{...p,kind:'deposit',amount:'100',operationKey:'bank:cash:'+p.owner});
  }
  return {c,a,z};
}
test('legacy receipt is not historical usage; only explicit future transfer marks contribute once, partial coverage only',async t=>{
  const {c,a,z}=await fixture(t),old=q(a,z,'old'),request=q(a,z,'new');
  assert.equal((await b.transfer(c,old)).code,'applied');
  await b.prepareTransferUsage(c);await b.prepareTransferUsage(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=77')).rows.length,1);
  assert.equal(await b.readTrackedTransferUsage(c,a,window()),null);
  assert.deepEqual(await b.transfer(c,old,window()),{code:'usage_conflict'});
  assert.equal(await b.readTrackedTransferUsage(c,a,window()),null);
  const first=await b.transfer(c,request,window());assert.equal(first.code,'applied');
  assert.deepEqual(await b.transfer(c,request,window()),{code:'replayed',receipt:first.receipt});
  assert.deepEqual(await b.transfer(c,request,window({observedTick:'12'})),{code:'usage_conflict'});
  assert.equal((await b.transfer(c,q(a,z,'more','7','3'),window({observedTick:'19'}))).code,'applied');
  assert.equal((await b.transfer(c,q(a,z,'untracked','4','1'))).code,'applied');
  const actual=await b.readTrackedTransferUsage(c,a,window({observedTick:undefined}));
  assert.deepEqual(actual,{coverage:'partial',accountNumber:'1',policyVersion:'fixture-v1',timeBasis:'fixture-clock',
    usageScope:'fixture-outgoing',usageBasis:'principal',periodId:'p1',startTick:'10',endTick:'20',trackedPrincipal:'17',trackedCount:'2'});
  assert.equal(await b.readTrackedTransferUsage(c,z,window()),null);
  assert.equal(await b.readTrackedTransferUsage(c,{...a,owner:'z'},window()),null);
  assert.equal(await b.readTrackedTransferUsage(c,a,window({policyVersion:'v2'})),null);
  assert.equal((await b.readAccount(c,a)).balance,'61');
});
test('invalid metadata, overlapping/backdated or changed window and scope fail closed; no partial writes',async t=>{
  const {c,a,z}=await fixture(t);await b.prepareTransferUsage(c);
  const poison={tx(){throw Error('invalid reached SQL');},query(){throw Error('invalid reached SQL');}};
  for(const bad of [null,{}, ...[{observedTick:'20'},{observedTick:'9'},{startTick:'01'},{usageBasis:'count'},{policyVersion:'x\n'},
    {endTick:'9223372036854775808'},{periodId:undefined}].map(window)])
    assert.deepEqual(await b.transfer(poison,q(a,z,'bad'),bad),{code:'invalid'});
  assert.equal((await b.transfer(c,q(a,z,'first'),window())).code,'applied');
  for(const bad of [window({policyVersion:'v2'}),window({periodId:'overlap',startTick:'19',endTick:'30',observedTick:'19'}),
    window({periodId:'backdated',startTick:'0',endTick:'10',observedTick:'9'}),
    window({periodId:'new-clock',timeBasis:'other',startTick:'20',endTick:'30',observedTick:'20'}),
    window({observedTick:'10'})])
    assert.deepEqual(await b.transfer(c,q(a,z,'bad'),bad),{code:'usage_conflict'});
  const next=window({periodId:'p2',startTick:'20',endTick:'30',observedTick:'20',policyVersion:'v2'});
  assert.equal((await b.transfer(c,q(a,z,'next'),next)).code,'applied');
  assert.equal((await b.readTrackedTransferUsage(c,a,next)).trackedPrincipal,'10');
  assert.equal((await b.readAccount(c,a)).balance,'76');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_transfer_usage_marks')).rows[0].n,2);
});
test('failed mark and insufficient transfer roll back receipts, balances and new period',async t=>{
  const {c,a,z}=await fixture(t);await b.prepareTransferUsage(c);
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,args)=>{
    if(sql.startsWith('INSERT INTO regal_bank_transfer_usage_marks'))throw Error('fixture mark fault');
    return t.query(sql,args);
  }}))};
  await assert.rejects(b.transfer(fault,q(a,z,'fault'),window()),/fixture mark fault/);
  assert.equal((await b.readAccount(c,a)).balance,'100');
  assert.equal((await b.readAccount(c,z)).balance,'100');
  assert.equal(await b.readTrackedTransferUsage(c,a,window()),null);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_transfers')).rows[0].n,0);
  assert.deepEqual(await b.transfer(c,q(a,z,'poor','100','1'),window()),{code:'insufficient'});
  assert.equal(await b.readTrackedTransferUsage(c,a,window()),null);
});
