'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {createCashMoveAvailability}=require('../packages/rp/economy/fleeca-cash-access');
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
  {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareCardBilling(c);const s=new Store(c);
  async function character(owner,name){return {owner,characterId:(await s.create(owner,owner,name,'Иванов')).id};}
  const paid=await character('paid','Иван'),legacy=await character('legacy','Петр'),empty=await character('empty','Федор');
  await applyCash(c,{...paid,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
  const p=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  await b.openWithCard(c,p,{...paid,operationKey:'bank:open:paid',branchId:'fixture-branch',...b.quoteOpening(p,'standard')});
  await b.openAccount(c,{...legacy,operationKey:'bank:open:legacy',branchId:'fixture-branch'});
  const player=()=>({position:{x:0,y:0,z:0},dimension:0,health:100,vehicle:null});
  const a=player(),l=player(),e=player(),identities=new Map([[a,paid],[l,legacy],[e,empty]]),npc={};
  let time={hour:10,minute:0},present=true;
  const make=(connection=c)=>createCashMoveAvailability({locations,db:connection,getSelectedIdentity:v=>identities.get(v),
    readGameTime:()=>time,readBranchNpc:()=>present?{entity:npc,position:{x:0,y:0,z:0},dimension:0}:null});
  return {c,paid,legacy,empty,a,l,e,identities,make,time:v=>{time=v;},present:v=>{present=v;}};
}
test('location/account availability is read-only and paid issuance or quoted period is not current card authority',async t=>{
  const f=await fixture(t),a=f.make();
  const result=await a.inspect(f.a,'fixture-branch');
  assert.deepEqual(result,{code:'card_access_unverified',siteId:'fixture-branch',kind:'branch',accountNumber:'1',tariff:'standard',operations:[]});
  assert.deepEqual(await a.inspect(f.l,'fixture-branch'),{code:'unissued',siteId:'fixture-branch',kind:'branch',operations:[]});
  assert.deepEqual(await a.inspect(f.e,'fixture-branch'),{code:'unopened',siteId:'fixture-branch',kind:'branch',operations:[]});
  const p=b.createBillingPolicy({version:'fixture-bill',timeBasis:'fixture-clock',fees:{standard:'2',premium:'3',luxury:'4'}});
  await b.recordCardPeriod(f.c,p,{...f.paid,...b.quoteBillingPeriod(p,'standard',{periodId:'p1',startTick:'0',endTick:'100'}),observedTick:'1'});
  assert.deepEqual(await a.inspect(f.a,'fixture-branch'),result);
  f.a.position.x=10;f.time({hour:23,minute:0});
  assert.deepEqual(await a.inspect(f.a,'fixture-atm'),{...result,siteId:'fixture-atm',kind:'atm'});
  assert.equal(a.pay,undefined);assert.equal(a.issue,undefined);
  assert.equal(await readCash(f.c,f.paid.owner,f.paid.characterId),'90');
  assert.equal((await b.readAccount(f.c,f.paid)).balance,'0');
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
});
test('closed branch, wrong site/dimension/identity, dead or mounted player never read SQL',async t=>{
  const f=await fixture(t),poison=f.make({query(){assert.fail('unexpected SQL');}});
  f.time({hour:13,minute:0});assert.deepEqual(await poison.inspect(f.a,'fixture-branch'),{code:'denied'});
  f.time({hour:10,minute:0});f.present(false);assert.deepEqual(await poison.inspect(f.a,'fixture-branch'),{code:'denied'});
  f.present(true);assert.deepEqual(await poison.inspect(f.a,'fixture-atm'),{code:'denied'});
  f.a.dimension=1;assert.deepEqual(await poison.inspect(f.a,'fixture-branch'),{code:'denied'});f.a.dimension=0;
  f.a.health=0;assert.deepEqual(await poison.inspect(f.a,'fixture-branch'),{code:'denied'});f.a.health=100;
  f.a.vehicle={};assert.deepEqual(await poison.inspect(f.a,'fixture-branch'),{code:'denied'});f.a.vehicle=null;
  assert.deepEqual(await poison.inspect(f.a,'fixture-branch',{owner:'legacy'}),{code:'invalid'});
  f.identities.set(f.a,{owner:'foreign',characterId:f.paid.characterId});
  assert.deepEqual(await f.make().inspect(f.a,'fixture-branch'),{code:'denied'});
});
test('lost context during read or overlapping selection cannot reveal old account data',async t=>{
  const f=await fixture(t);
  const db={query:async(...args)=>{const row=await f.c.query(...args);f.identities.set(f.a,{...f.paid});return row;}};
  assert.deepEqual(await f.make(db).inspect(f.a,'fixture-branch'),{code:'denied'});
  let release,enter;
  const gate=new Promise(r=>{release=r;}),entered=new Promise(r=>{enter=r;});
  const a=f.make({query:async(...args)=>{enter();await gate;return f.c.query(...args);}});
  const pending=a.inspect(f.a,'fixture-branch');await entered;
  assert.deepEqual(await a.inspect(f.a,'fixture-branch'),{code:'busy'});
  a.invalidate(f.a);release();assert.deepEqual(await pending,{code:'denied'});
  assert.deepEqual(await f.make({query(){throw Error('fixture failure');}}).inspect(f.a,'fixture-branch'),{code:'unavailable'});
});
test('unlinked or mismatched cash debit cannot prove paid issuance',async t=>{
  const f=await fixture(t);
  // Test-only fixture simulates a linked row whose cash journal is not an
  // actual bank opening fee. Referential integrity alone is not enough.
  await applyCash(f.c,{...f.legacy,operationKey:'fixture:legacy-credit',source:'fixture:credit',delta:'20'});
  await applyCash(f.c,{...f.legacy,operationKey:'bank:open:legacy',source:'fixture:wrong-source',delta:'-10'});
  await f.c.query('INSERT INTO regal_bank_card_openings(operation_key,account_number,character_id,tariff,policy_version,initial_fee) VALUES($1,$2,$3,$4,$5,$6)',
    ['bank:open:legacy','2',f.legacy.characterId,'standard','fixture-open','10']);
  assert.deepEqual(await f.make().inspect(f.l,'fixture-branch'),{code:'unissued',siteId:'fixture-branch',kind:'branch',operations:[]});
});
