'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const w=(extra={})=>({policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing',usageBasis:'principal',
  periodId:'p1',startTick:'20',endTick:'40',observedTick:'20',...extra});
const next=(extra={})=>w({periodId:'p2',policyVersion:'fixture-v2',startTick:'40',endTick:'60',observedTick:'40',...extra});
const q=(a,z,key,amount='10',fee='2')=>({...a,recipientCharacterId:z.characterId,recipientAccountNumber:'2',operationKey:'bank:transfer:'+key,amount,fee});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareManagedTransferUsage(c);const s=new Store(c);
  const a={owner:'a',characterId:(await s.create('a','a','Анна','Зорина')).id},z={owner:'z',characterId:(await s.create('z','z','Борис','Иванов')).id};
  for(const p of [a,z]){
    await b.openAccount(c,{...p,branchId:'fixture',operationKey:'bank:open:'+p.owner});
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'100'});
    await b.moveCash(c,{...p,kind:'deposit',amount:'100',operationKey:'bank:cash:'+p.owner});
  }
  await b.enrollManagedTransferUsage(c,a,w());
  await b.transfer(c,q(a,z,'first'),w());
  return {c,a,z};
}
test('renewal after migration preserves closed proof and exact retry with actual new baseline',async t=>{
  const {c,a,z}=await fixture(t);
  await b.prepareRenewableManagedTransferUsage(c);await b.prepareRenewableManagedTransferUsage(c);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=83')).rows.length,1);
  assert.deepEqual(await b.renewManagedTransferUsage(c,a,w(),next()),{code:'conflict'});
  assert.equal((await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}))).code,'closed');
  const old=await b.readManagedTransferUsage(c,a,w());assert.equal(old.trackedPrincipal,'10');
  // An actual committed untracked transfer in the gap is baseline, not fabricated usage.
  assert.equal((await b.transfer(c,q(a,z,'between','3','1'))).code,'applied');
  assert.equal((await b.renewManagedTransferUsage(c,a,w(),next())).code,'renewed');
  assert.equal((await b.renewManagedTransferUsage(c,a,w(),next())).code,'replayed');
  const fresh=await b.readManagedTransferUsage(c,a,next());
  assert.equal(fresh.baselineCount,'2');assert.equal(fresh.baselinePrincipal,'13');
  assert.equal(fresh.trackedCount,'0');assert.equal(fresh.clockVerified,false);assert.equal(fresh.settlementAllowed,false);
  assert.deepEqual(await b.readManagedTransferUsage(c,a,w()),old);
  assert.equal((await b.enrollManagedTransferUsage(c,a,w())).code,'replayed');
  assert.deepEqual(await b.enrollManagedTransferUsage(c,a,next()),{code:'conflict'});
  assert.equal((await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}))).code,'replayed');
  assert.deepEqual(await b.transfer(c,q(a,z,'missing')),{code:'usage_required'});
  assert.deepEqual(await b.transfer(c,q(a,z,'backdated'),w()),{code:'usage_conflict'});
  assert.equal((await b.transfer(c,q(a,z,'new','7','1'),next())).code,'applied');
  assert.equal((await b.readManagedTransferUsage(c,a,next())).trackedPrincipal,'7');
  assert.deepEqual(await b.readManagedTransferUsage(c,a,w()),old);
  assert.equal((await b.closeManagedTransferUsage(c,a,next({observedTick:'60'}))).code,'closed');
  const third=next({periodId:'p3',startTick:'60',endTick:'75',observedTick:'60'});
  assert.equal((await b.renewManagedTransferUsage(c,a,next(),third)).code,'renewed');
  assert.equal((await b.renewManagedTransferUsage(c,a,w(),next())).code,'replayed');
  assert.equal((await b.readManagedTransferUsage(c,a,third)).baselinePrincipal,'20');
  assert.equal((await b.readAccount(c,a)).balance,'76');
});
test('renewal rejects mismatched prior, clock/scope/gap/overlap, reused or partial window and identity',async t=>{
  const {c,a,z}=await fixture(t);await b.prepareRenewableManagedTransferUsage(c);
  await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}));
  for(const bad of [next({startTick:'39',observedTick:'39'}),next({startTick:'41',observedTick:'41'}),
    next({timeBasis:'other'}),next({usageScope:'other'}),next({observedTick:'41'}),next({periodId:'p1'}),next({policyVersion:undefined})])
    assert.deepEqual(await b.renewManagedTransferUsage(c,a,w(),bad),{code:'invalid'});
  assert.deepEqual(await b.renewManagedTransferUsage(c,{...a,owner:'z'},w(),next()),{code:'denied'});
  assert.deepEqual(await b.renewManagedTransferUsage(c,a,w({policyVersion:'other'}),next()),{code:'conflict'});
  assert.equal((await b.transfer(c,q(a,z,'partial'),next())).code,'applied');
  assert.deepEqual(await b.renewManagedTransferUsage(c,a,w(),next()),{code:'conflict'});
  assert.equal(await b.readManagedTransferUsage(c,a,next()),null);
  assert.equal((await b.readTrackedTransferUsage(c,a,next())).coverage,'partial');
});
test('failed renewal rolls back period and keeps prior closed proof, direct unmarked insert remains blocked after renewed',async t=>{
  const {c,a,z}=await fixture(t);await b.prepareRenewableManagedTransferUsage(c);
  await b.closeManagedTransferUsage(c,a,w({observedTick:'40'}));
  const fault={tx:fn=>c.tx(t=>fn({query:(sql,args)=>{
    if(sql.startsWith('INSERT INTO regal_bank_managed_usage'))throw Error('fixture renewal failure');
    return t.query(sql,args);
  }}))};
  await assert.rejects(b.renewManagedTransferUsage(fault,a,w(),next()),/fixture renewal failure/);
  assert.equal(await b.readManagedTransferUsage(c,a,next()),null);
  assert.equal((await c.query("SELECT count(*)::int AS n FROM regal_bank_transfer_usage_periods WHERE period_id='p2'")).rows[0].n,0);
  // Even a trusted SQL connection cannot forge a different baseline for a
  // directly inserted renewal; both period and enrollment roll back.
  await assert.rejects(c.tx(async t=>{
    await t.query('INSERT INTO regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,policy_version,time_basis,start_tick,end_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
      ['1','fixture-outgoing','p2','fixture-v2','fixture-clock','40','60']);
    await t.query('INSERT INTO regal_bank_managed_usage(account_number,usage_scope,period_id,start_tick,end_tick,baseline_count,baseline_principal,predecessor_period_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      ['1','fixture-outgoing','p2','40','60','0','0','p1']);
  }),/baseline mismatch/i);
  assert.equal((await b.renewManagedTransferUsage(c,a,w(),next())).code,'renewed');
  await assert.rejects(c.query("UPDATE regal_bank_managed_usage SET predecessor_period_id=NULL WHERE account_number=1 AND period_id='p2'"),/immutable/i);
  await assert.rejects(c.tx(t=>t.query('INSERT INTO regal_bank_transfers(operation_key,sender_account,sender_character,recipient_account,recipient_character,recipient_name,amount,fee,sender_after,recipient_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    ['bank:transfer:direct','1',a.characterId,'2',z.characterId,'Fixture','1','1','86','113'])),/managed transfer usage/i);
  assert.equal((await b.readManagedTransferUsage(c,a,w())).trackedCount,'1');
  assert.equal((await b.readManagedTransferUsage(c,a,next())).trackedCount,'0');
});
