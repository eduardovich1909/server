'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {createOpeningQuotes}=require('../packages/rp/economy/fleeca-opening-quotes');
const policy=(fee='10',version='fixture-v1')=>b.createOpeningPolicy({version,fees:{standard:fee,premium:'20',luxury:'30'}});
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
  {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
async function fixture(t){
  const db=new PGlite(),c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareCardOpening(c);const s=new Store(c);
  const alice={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const bob={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  for(const v of [alice,bob])await applyCash(c,{...v,operationKey:'fixture:'+v.characterId,source:'fixture:credit',delta:'100'});
  const player=()=>({position:{x:0,y:0,z:0},health:100,dimension:0,vehicle:null}),p=player(),other=player(),npc={};
  const identities=new Map([[p,alice],[other,bob]]);
  let terms=policy(),time={hour:10,minute:0};
  const make=(connection=c)=>createOpeningQuotes({locations,getSelectedIdentity:v=>identities.get(v),readGameTime:()=>time,
    readBranchNpc:()=>({entity:npc,position:{x:0,y:0,z:0},dimension:0}),getPolicy:()=>terms,db:connection});
  return {c,alice,bob,p,other,identities,make,policy:v=>{terms=v;},time:v=>{time=v;}};
}
test('exact trusted quote only at live branch, one-shot payment and scoped historical recovery',async t=>{
  const f=await fixture(t),q=f.make();
  f.p.position.x=10;assert.equal(q.issue(f.p,'fixture-atm','standard').code,'denied');
  f.p.position.x=0;assert.equal(q.issue(f.p,'fixture-branch','other').code,'invalid');
  assert.equal(q.issue(f.p,'fixture-branch','standard',{initialFee:'1'}).code,'invalid');
  const quote=q.issue(f.p,'fixture-branch','standard');
  assert.equal(quote.code,'quoted');assert.equal(quote.initialFee,'10');assert.equal(quote.policyVersion,'fixture-v1');
  assert.match(quote.operationKey,/^bank:open:[0-9a-f]{32}$/);
  assert.equal((await q.pay(f.other,quote.operationKey)).code,'denied');
  assert.equal((await q.pay(f.p,quote.operationKey,'1')).code,'invalid');
  const result=await q.pay(f.p,quote.operationKey);assert.equal(result.code,'opened');
  assert.equal(result.receipt.cashAfter,'90');
  assert.equal((await q.pay(f.p,quote.operationKey)).code,'unknown');
  f.p.position.x=100;f.time({hour:23,minute:0});
  assert.deepEqual(await q.recover(f.p,quote.operationKey),{code:'settled',receipt:result.receipt});
  assert.deepEqual(await q.recover(f.other,quote.operationKey),{code:'unknown'});
  assert.equal(await readCash(f.c,f.alice.owner,f.alice.characterId),'90');
  assert.equal((await f.c.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'1');
});
test('changed policy, identity, branch time and revoked quote fail closed',async t=>{
  const f=await fixture(t),q=f.make();
  const first=q.issue(f.p,'fixture-branch','standard');f.policy(policy('11','fixture-v2'));
  assert.equal((await q.pay(f.p,first.operationKey)).code,'denied');
  const second=q.issue(f.p,'fixture-branch','standard');f.identities.set(f.p,{...f.alice});
  assert.equal((await q.pay(f.p,second.operationKey)).code,'denied');
  const third=q.issue(f.p,'fixture-branch','standard');f.time({hour:13,minute:0});
  assert.equal((await q.pay(f.p,third.operationKey)).code,'denied');
  f.time({hour:14,minute:0});const fourth=q.issue(f.p,'fixture-branch','standard');q.invalidate(f.p);
  assert.equal((await q.pay(f.p,fourth.operationKey)).code,'denied');
  assert.equal(await readCash(f.c,f.alice.owner,f.alice.characterId),'100');
  assert.deepEqual(await b.readAccount(f.c,f.alice),{kind:'unopened'});
});
test('revocation after actual SQL rolls back account/counter/cash/card; after COMMIT is unknown and recoverable',async t=>{
  const f=await fixture(t);let mode='rollback';
  const db={query:(...a)=>f.c.query(...a),tx:async fn=>{
    const result=await f.c.tx(t=>fn({query:async(sql,args)=>{
      const result=await t.query(sql,args);
      if(mode==='rollback'&&sql.startsWith('INSERT INTO regal_bank_card_openings'))f.p.position.x=100;
      return result;
    }}));
    if(mode==='commit')f.p.position.x=100;
    return result;
  }};
  const q=f.make(db),first=q.issue(f.p,'fixture-branch','standard');
  assert.equal((await q.pay(f.p,first.operationKey)).code,'denied');
  assert.deepEqual(await b.readAccount(f.c,f.alice),{kind:'unopened'});
  assert.equal(await readCash(f.c,f.alice.owner,f.alice.characterId),'100');
  assert.equal((await f.c.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'0');
  assert.deepEqual(await q.recover(f.p,first.operationKey),{code:'unknown'});
  mode='commit';f.p.position.x=0;const second=q.issue(f.p,'fixture-branch','standard');
  assert.equal((await q.pay(f.p,second.operationKey)).code,'unknown');
  assert.equal((await q.recover(f.p,second.operationKey)).receipt.accountNumber,'1');
  assert.equal(await readCash(f.c,f.alice.owner,f.alice.characterId),'90');
});
test('concurrent claims and stale recovery cannot spend or reveal a historical receipt',async t=>{
  const f=await fixture(t);
  let release,entered;
  const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
  const db={query:(...a)=>f.c.query(...a),tx:async fn=>{entered();await gate;return f.c.tx(fn);}};
  const q=f.make(db),first=q.issue(f.p,'fixture-branch','standard'),pending=q.pay(f.p,first.operationKey);
  await started;
  assert.equal((await q.pay(f.p,first.operationKey)).code,'busy');
  assert.equal(q.issue(f.p,'fixture-branch','standard').code,'busy');
  release();assert.equal((await pending).code,'opened');
  const lost=f.make({tx:fn=>f.c.tx(fn),query:async(...args)=>{
    const result=await f.c.query(...args);f.identities.set(f.p,{...f.alice});return result;
  }});
  assert.deepEqual(await lost.recover(f.p,first.operationKey),{code:'unknown'});
  assert.equal(await readCash(f.c,f.alice.owner,f.alice.characterId),'90');
});
