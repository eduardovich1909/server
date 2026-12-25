'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {createCardEntitlementPolicy,createInitialCardEvidence,createCardAccessAssessment}=require('../packages/rp/economy/fleeca-card-entitlement');
const terms=(extra={})=>({version:'fixture-entitlement',timeBasis:'fixture-clock',evidenceSource:'fixture-observer',
  initialCoverage:'explicit-window',renewalCoverage:'unsupported',...extra});
const evidence=(p,extra={})=>({...p,policyVersion:'fixture-entitlement',timeBasis:'fixture-clock',evidenceSource:'fixture-observer',
  source:'paid-initial',accountNumber:'1',operationKey:'bank:open:paid',tariff:'standard',openingPolicyVersion:'fixture-open',initialFee:'10',
  windowId:'fixture-window',startTick:'10',endTick:'20',...extra});
test('policy and evidence require explicit trusted terms, initial-only exact receipt and canonical half-open declared window',()=>{
  const raw=terms(),p=createCardEntitlementPolicy(raw),identity={owner:'fixture',characterId:'1'};
  assert.ok(Object.isFrozen(p));raw.version='changed';assert.equal(p.version,'fixture-entitlement');
  for(const bad of [null,{},terms({version:'x\n'}),terms({timeBasis:undefined}),terms({evidenceSource:undefined}),
    terms({initialCoverage:undefined}),terms({renewalCoverage:'paid'})])assert.equal(createCardEntitlementPolicy(bad),null);
  const v=evidence(identity),e=createInitialCardEvidence(p,v);
  assert.ok(Object.isFrozen(e));v.initialFee='99';assert.equal(e.initialFee,'10');
  assert.equal(createInitialCardEvidence(raw,evidence(identity)),null);
  for(const bad of [null,{},...[
    {policyVersion:'other'},{timeBasis:'other'},{evidenceSource:'other'},{source:'paid-renewal'},{source:'quoted-period'},
    {tariff:'other'},{owner:''},{characterId:'01'},{accountNumber:'0'},{operationKey:'bank:cash:x'},
    {openingPolicyVersion:undefined},{initialFee:'0'},{initialFee:'9007199254740992'},{windowId:'x\n'},
    {startTick:'01'},{endTick:'10'},{endTick:'9223372036854775808'}].map(x=>evidence(identity,x))])
    assert.equal(createInitialCardEvidence(p,bad),null);
});
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareCardBilling(c);const s=new Store(c);
  const paid={owner:'paid',characterId:(await s.create('paid','a','Анна','Зорина')).id};
  const legacy={owner:'legacy',characterId:(await s.create('legacy','b','Борис','Иванов')).id};
  await applyCash(c,{...paid,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
  const opening=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  await b.openWithCard(c,opening,{...paid,operationKey:'bank:open:paid',branchId:'fixture',...b.quoteOpening(opening,'standard')});
  await b.openAccount(c,{...legacy,operationKey:'bank:open:legacy',branchId:'fixture'});
  const a={},z={},identities=new Map([[a,paid],[z,legacy]]);
  let policy=createCardEntitlementPolicy(terms()),proof=createInitialCardEvidence(policy,evidence(paid)),clock={timeBasis:'fixture-clock',tick:'10'};
  const make=(connection=c)=>createCardAccessAssessment({db:connection,getSelectedIdentity:p=>identities.get(p),
    getPolicy:()=>policy,readEvidence:()=>proof,readClock:()=>clock});
  return {c,paid,legacy,a,z,identities,make,policy:()=>policy,evidence:v=>{proof=v;},changePolicy:v=>{policy=v;},clock:v=>{clock=v;}};
}
test('actual paid initial issuance plus explicit declared window still never authorizes current card or renewal',async t=>{
  const f=await fixture(t),a=f.make();
  const first=await a.inspect(f.a);
  assert.deepEqual(first,{code:'assessed',accountNumber:'1',tariff:'standard',paidInitialVerified:true,renewalPaidVerified:false,
    currentCardAccess:'unverified',clockVerified:false,settlementAllowed:false,active:false,policyVersion:'fixture-entitlement',
    timeBasis:'fixture-clock',evidenceSource:'fixture-observer',windowId:'fixture-window',startTick:'10',endTick:'20',observedTick:'10',
    declaredWindowStatus:'inside',billingQuoteStatus:'unconfigured',operations:[]});
  const billing=b.createBillingPolicy({version:'fixture-bill',timeBasis:'fixture-clock',fees:{standard:'3',premium:'4',luxury:'5'}});
  await b.recordCardPeriod(f.c,billing,{...f.paid,...b.quoteBillingPeriod(billing,'standard',{periodId:'bill',startTick:'10',endTick:'30'}),observedTick:'10'});
  for(const [tick,status] of [['9','outside'],['10','inside'],['19','inside'],['20','outside']]){
    f.clock({timeBasis:'fixture-clock',tick});
    assert.deepEqual(await a.inspect(f.a),{...first,observedTick:tick,declaredWindowStatus:status,billingQuoteStatus:'quoted'});
  }
  assert.equal(a.authorize,undefined);assert.equal(a.pay,undefined);
  assert.equal(await readCash(f.c,f.paid.owner,f.paid.characterId),'90');
  assert.equal((await b.readAccount(f.c,f.paid)).balance,'0');
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
});
test('foreign, raw, renewal/quote-only or mismatched evidence and invalid clock never authorize or reveal receipt',async t=>{
  const f=await fixture(t),a=f.make(),p=f.policy(),raw=evidence(f.paid);
  assert.deepEqual(await a.inspect(f.z),{code:'unverified'});
  for(const bad of [null,raw,createInitialCardEvidence(p,{...raw,source:'paid-renewal'}),
    createInitialCardEvidence(p,{...raw,initialFee:'11'}),createInitialCardEvidence(p,{...raw,accountNumber:'2'}),
    createInitialCardEvidence(p,{...raw,operationKey:'bank:open:legacy'}),createInitialCardEvidence(p,evidence(f.legacy,{accountNumber:'2',operationKey:'bank:open:legacy'}))]){
    f.evidence(bad);assert.deepEqual(await a.inspect(f.a),{code:'unverified'});
  }
  f.evidence(createInitialCardEvidence(p,evidence(f.legacy,{accountNumber:'2',operationKey:'bank:open:legacy'})));
  assert.deepEqual(await a.inspect(f.z),{code:'unverified'});
  f.evidence(createInitialCardEvidence(p,raw));
  for(const clock of [null,{timeBasis:'other',tick:'10'},{timeBasis:'fixture-clock',tick:10},{timeBasis:'fixture-clock',tick:'01'}]){
    f.clock(clock);assert.deepEqual(await a.inspect(f.a),{code:'unverified'});
  }
  f.clock({timeBasis:'fixture-clock',tick:'10'});
  assert.deepEqual(await a.inspect(f.a,{owner:'legacy'}),{code:'invalid'});
  f.changePolicy(createCardEntitlementPolicy(terms()));assert.deepEqual(await a.inspect(f.a),{code:'unverified'});
});
test('read-only guard discards stale identity, evidence, clock or invalidated in-flight snapshot',async t=>{
  const f=await fixture(t),e=createInitialCardEvidence(f.policy(),evidence(f.paid));
  const db={query:async(...args)=>{const row=await f.c.query(...args);f.identities.set(f.a,{...f.paid});return row;}};
  assert.deepEqual(await f.make(db).inspect(f.a),{code:'denied'});
  f.evidence(e);
  const moved={query:async(...args)=>{const row=await f.c.query(...args);f.clock({timeBasis:'fixture-clock',tick:'9'});return row;}};
  assert.deepEqual(await f.make(moved).inspect(f.a),{code:'denied'});
  f.clock({timeBasis:'fixture-clock',tick:'10'});
  const advances={query:async(...args)=>{const row=await f.c.query(...args);f.clock({timeBasis:'fixture-clock',tick:'20'});return row;}};
  const outside=await f.make(advances).inspect(f.a);
  assert.equal(outside.declaredWindowStatus,'outside');assert.equal(outside.settlementAllowed,false);
  f.clock({timeBasis:'fixture-clock',tick:'10'});
  const replaced={query:async(...args)=>{const row=await f.c.query(...args);f.evidence(createInitialCardEvidence(f.policy(),evidence(f.paid)));return row;}};
  assert.deepEqual(await f.make(replaced).inspect(f.a),{code:'denied'});
  let release,enter;const gate=new Promise(r=>{release=r;}),entered=new Promise(r=>{enter=r;});
  const waiting=f.make({query:async(...args)=>{enter();await gate;return f.c.query(...args);}});
  const pending=waiting.inspect(f.a);await entered;
  assert.deepEqual(await waiting.inspect(f.a),{code:'busy'});
  waiting.invalidate(f.a);release();assert.deepEqual(await pending,{code:'denied'});
});
