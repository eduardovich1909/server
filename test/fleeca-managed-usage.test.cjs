'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const w=(extra={})=>({policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing',usageBasis:'principal',
  periodId:'managed',startTick:'20',endTick:'40',observedTick:'20',...extra});
const q=(a,z,key,amount='10',fee='2')=>({...a,recipientCharacterId:z.characterId,recipientAccountNumber:'2',operationKey:'bank:transfer:'+key,amount,fee});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareTransferUsage(c);const s=new Store(c);
  const a={owner:'a',characterId:(await s.create('a','a','Анна','Зорина')).id},z={owner:'z',characterId:(await s.create('z','z','Борис','Иванов')).id};
  for(const p of [a,z]){
    await b.openAccount(c,{...p,branchId:'fixture',operationKey:'bank:open:'+p.owner});
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'100'});
    await b.moveCash(c,{...p,kind:'deposit',amount:'100',operationKey:'bank:cash:'+p.owner});
  }
  await b.prepareManagedTransferUsage(c);return {c,a,z};
}
test('managed future enrollment starts from actual committed baseline, no historical or fee authority',async t=>{
  const {c,a,z}=await fixture(t);
  await b.prepareManagedTransferUsage(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=80')).rows.length,1);
  const old=q(a,z,'old');assert.equal((await b.transfer(c,old)).code,'applied');
  assert.equal(await b.readManagedTransferUsage(c,a,w()),null);
  assert.deepEqual(await b.enrollManagedTransferUsage(c,a,w({observedTick:'21'})),{code:'invalid'});
  assert.deepEqual(await b.enrollManagedTransferUsage(c,{...a,owner:'z'},w()),{code:'denied'});
  assert.equal((await b.enrollManagedTransferUsage(c,a,w())).code,'enrolled');
  assert.equal((await b.enrollManagedTransferUsage(c,a,w())).code,'replayed');
  assert.deepEqual(await b.enrollManagedTransferUsage(c,a,w({periodId:'other'})),{code:'conflict'});
  const first=await b.readManagedTransferUsage(c,a,w());
  assert.equal(first.coverage,'managed-since-enrollment');assert.equal(first.clockVerified,false);
  assert.equal(first.settlementAllowed,false);assert.equal(first.baselineCount,'1');assert.equal(first.baselinePrincipal,'10');
  assert.equal(first.trackedCount,'0');assert.equal(first.trackedPrincipal,'0');assert.equal(first.status,'active');
  assert.equal(await b.readTrackedTransferUsage(c,a,w()),null);
  assert.equal(await b.readManagedTransferUsage(c,{...a,owner:'z'},w()),null);
  assert.equal((await b.transfer(c,old)).code,'replayed');
  assert.deepEqual(await b.transfer(c,q(a,z,'missing')),{code:'usage_required'});
  assert.deepEqual(await b.transfer(c,q(a,z,'wrong'),w({periodId:'different'})),{code:'usage_conflict'});
  const applied=await b.transfer(c,q(a,z,'new'),w());assert.equal(applied.code,'applied');
  assert.equal((await b.transfer(c,q(a,z,'new'),w())).code,'replayed');
  const now=await b.readManagedTransferUsage(c,a,w());
  assert.equal(now.trackedPrincipal,'10');assert.equal(now.trackedCount,'1');
  assert.equal((await b.readTrackedTransferUsage(c,a,w())).coverage,'partial');
  assert.equal((await b.readAccount(c,a)).balance,'76');
});
test('partial period cannot be enrolled and active guard blocks direct untracked receipt; closed period cannot be backfilled',async t=>{
  const {c,a,z}=await fixture(t);
  assert.equal((await b.transfer(c,q(a,z,'partial'),w({periodId:'p1',startTick:'10',endTick:'20',observedTick:'11'}))).code,'applied');
  assert.deepEqual(await b.enrollManagedTransferUsage(c,a,w({periodId:'p1',startTick:'10',endTick:'20',observedTick:'10'})),{code:'conflict'});
  assert.equal((await b.enrollManagedTransferUsage(c,a,w())).code,'enrolled');
  await assert.rejects(c.query("UPDATE regal_bank_managed_usage SET baseline_count=999 WHERE account_number=1"),/immutable/i);
  await assert.rejects(c.query("UPDATE regal_bank_transfer_usage_periods SET policy_version='changed' WHERE account_number=1 AND period_id='managed'"),/immutable/i);
  await assert.rejects(c.query('DELETE FROM regal_bank_managed_usage WHERE account_number=1'),/cannot be deleted/i);
  await assert.rejects(c.tx(t=>t.query('INSERT INTO regal_bank_transfers(operation_key,sender_account,sender_character,recipient_account,recipient_character,recipient_name,amount,fee,sender_after,recipient_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    ['bank:transfer:direct','1',a.characterId,'2',z.characterId,'Fixture','1','1','86','113'])),/managed transfer usage/i);
  assert.equal((await b.transfer(c,q(a,z,'tracked'),w())).code,'applied');
  assert.deepEqual(await b.closeManagedTransferUsage(c,a,w({observedTick:'39'})),{code:'invalid'});
  assert.equal((await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}))).code,'closed');
  assert.equal((await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}))).code,'replayed');
  assert.equal((await b.transfer(c,q(a,z,'later'))).code,'applied');
  assert.deepEqual(await b.transfer(c,q(a,z,'backfill'),w()),{code:'usage_conflict'});
  const result=await b.readManagedTransferUsage(c,a,w());
  assert.equal(result.status,'closed');assert.equal(result.trackedCount,'1');assert.equal(result.trackedPrincipal,'10');
});
test('managed failed mark rolls back receipt and wallets, coverage remains true for the forward baseline',async t=>{
  const {c,a,z}=await fixture(t);await b.enrollManagedTransferUsage(c,a,w());
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,args)=>{
    if(sql.startsWith('INSERT INTO regal_bank_transfer_usage_marks'))throw Error('fixture mark failure');
    return t.query(sql,args);
  }}))};
  await assert.rejects(b.transfer(fault,q(a,z,'fault'),w()),/fixture mark failure/);
  assert.equal((await b.readAccount(c,a)).balance,'100');
  assert.equal((await b.readAccount(c,z)).balance,'100');
  const view=await b.readManagedTransferUsage(c,a,w());
  assert.equal(view.baselineCount,'0');assert.equal(view.trackedCount,'0');assert.equal(view.settlementAllowed,false);
  assert.equal((await b.transfer(c,q(a,z,'fault'),w())).code,'applied');
  assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedCount,'1');
});
