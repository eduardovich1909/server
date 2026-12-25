'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const d=require('../packages/rp/economy/fleeca-term-deposits');
const {createTermDepositReadSession}=require('../packages/rp/economy/fleeca-term-portfolio');
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
  {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
const rule={minPrincipal:'1',maxPrincipal:'50',durationTicks:'20',rateNumerator:'3',rateDenominator:'10',rateBasis:'simple-at-maturity',rounding:'half-up'};
const policy=(version='fixture-term',timeBasis='fixture-term-clock')=>d.createTermDepositPolicy({version,timeBasis,fundingSource:'bank-account',tiers:{start:rule,growth:rule,capital:rule}});
const key=i=>'bank:term:'+i.toString(16).padStart(32,'0');
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await d.prepareMaturePrincipalReturns(c);const s=new Store(c);
  async function char(owner,given){return {owner,characterId:(await s.create(owner,owner,given,'Иванов')).id};}
  const a=await char('alice','Анна'),z=await char('bob','Борис'),legacy=await char('legacy','Илья'),empty=await char('empty','Петр');
  const opening=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const p of [a,z]){
    await applyCash(c,{...p,operationKey:'fixture:'+p.owner,source:'fixture:credit',delta:'110'});
    await b.openWithCard(c,opening,{...p,operationKey:'bank:open:'+p.owner,branchId:'fixture-branch',...b.quoteOpening(opening,'standard')});
    await b.moveCash(c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'100'});
  }
  await b.openAccount(c,{...legacy,operationKey:'bank:open:legacy',branchId:'fixture-branch'});
  const player=()=>({health:100,dimension:0,position:{x:0,y:0,z:0},vehicle:null});
  const pa=player(),pz=player(),pl=player(),pe=player(),identities=new Map([[pa,a],[pz,z],[pl,legacy],[pe,empty]]),npc={},source={};
  let clock={source,timeBasis:'fixture-term-clock',tick:'120'},game={hour:10,minute:0};
  const make=(connection=c)=>createTermDepositReadSession({locations,db:connection,getSelectedIdentity:p=>identities.get(p),
    readGameTime:()=>game,readBranchNpc:()=>({entity:npc,position:{x:0,y:0,z:0},dimension:0}),readTermClock:()=>clock});
  const place=async(p,accountNumber,i,principal,start,pol=policy(),tier='start')=>{
    const q=d.quoteTermDeposit(pol,{...p,accountNumber,operationKey:key(i),tier,principal,timeBasis:pol.timeBasis,observedTick:start});
    const result=await d.placeTermDepositAt(c,pol,q,()=>true,()=>({timeBasis:pol.timeBasis,tick:start}));
    assert.equal(result.code,'applied');return q;
  };
  return {c,a,z,legacy,empty,pa,pz,pl,pe,identities,source,make,place,clock:v=>{clock=v;},game:v=>{game=v;}};
}
test('owned portfolio distinguishes held maturity and actual return, exact linked receipts and unknown clock',async t=>{
  const f=await fixture(t),p=policy();
  await f.place(f.a,'1',1,'10','100',p);
  await f.place(f.a,'1',2,'15','110',p,'growth');
  const returned=await f.place(f.a,'1',3,'15','90',p,'capital');
  await f.place(f.a,'1',4,'5','100',policy('other-version','other-clock'));
  await f.place(f.z,'2',5,'10','100',p);
  const q=await d.quoteMaturePrincipalReturn(f.c,p,{...f.a,accountNumber:'1',depositKey:returned.operationKey,operationKey:'bank:mature:'+'a'.repeat(32),
    settlementMode:'principal-only-interest-pending',timeBasis:'fixture-term-clock',observedTick:'120'});
  assert.equal((await d.returnMaturePrincipalAt(f.c,p,q,()=>true,()=>({timeBasis:'fixture-term-clock',tick:'120'}))).code,'applied');
  const s=f.make();
  assert.deepEqual(await s.open(f.pe,'fixture-branch'),{code:'unopened',siteId:'fixture-branch',kind:'branch',operations:[]});
  assert.deepEqual(await s.open(f.pl,'fixture-branch'),{code:'unissued',siteId:'fixture-branch',kind:'branch',operations:[]});
  const page=await s.open(f.pa,'fixture-branch');assert.equal(page.code,'ready');assert.equal(page.accountNumber,'1');
  assert.equal(page.cardAccess,'unverified');assert.equal(page.settlementAllowed,false);assert.deepEqual(page.operations,[]);
  assert.equal(page.positions.length,4);assert.equal(page.nextToken,null);
  const by=Object.fromEntries(page.positions.map(v=>[v.placementReceipt.operationKey,v]));
  assert.equal(by[key(1)].state,'principal-held');assert.equal(by[key(1)].maturityStatus,'matured');
  assert.equal(by[key(2)].maturityStatus,'not-matured');assert.equal(by[key(2)].placementReceipt.principal,'15');
  assert.equal(by[key(3)].state,'principal-returned-interest-unsettled');assert.equal(by[key(3)].maturityStatus,'returned');
  assert.equal(by[key(3)].returnReceipt.interestEstimate,'5');assert.equal(by[key(3)].returnReceipt.interestSettlement,'unsettled');
  assert.equal(by[key(3)].returnReceipt.bankCredit,'15');assert.equal(by[key(4)].maturityStatus,'unknown');
  assert.equal(by[key(1)].returnReceipt,null);
  assert.equal(by[key(1)].observedTick,'120');assert.equal(by[key(4)].observedTick,null);
  f.clock({source:f.source,timeBasis:'fixture-term-clock',tick:'99'});
  const beforePlacement=await s.open(f.pa,'fixture-branch');
  assert.equal(beforePlacement.positions.find(v=>v.placementReceipt.operationKey===key(1)).maturityStatus,'unknown');
  f.clock(null);const without=await s.open(f.pa,'fixture-branch');
  assert.ok(without.positions.filter(v=>v.state==='principal-held').every(v=>v.maturityStatus==='unknown'&&v.observedTick===null));
  assert.equal(without.positions.find(v=>v.state==='principal-returned-interest-unsettled').returnReceipt.interestEstimate,'5');
  assert.equal((await b.readAccount(f.c,f.a)).balance,'70');assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'0');
  assert.equal(s.pay,undefined);
});
test('bounded opaque keyset pages on immutable deposit keys, no invented cross-clock chronology, foreign cursor or replay',async t=>{
  const f=await fixture(t),p=policy();
  for(let i=1;i<=28;i++)await f.place(f.a,'1',i,'1','100',p);
  const s=f.make(),first=await s.open(f.pa,'fixture-branch');
  assert.equal(first.positions.length,25);assert.match(first.nextToken,/^[0-9a-f]{32}$/);
  assert.equal(first.positions[0].placementReceipt.operationKey,key(1));assert.equal(first.positions[24].placementReceipt.operationKey,key(25));
  assert.equal((await s.page(f.pz,first.nextToken)).code,'denied');
  assert.equal((await s.page(f.pa,'0'.repeat(32))).code,'denied');
  const second=await s.page(f.pa,first.nextToken);
  assert.deepEqual(second.positions.map(v=>v.placementReceipt.operationKey),[key(26),key(27),key(28)]);assert.equal(second.nextToken,null);
  assert.equal((await s.page(f.pa,first.nextToken)).code,'denied');
  const refresh=await s.open(f.pa,'fixture-branch');f.pa.position.x=10;
  assert.equal((await s.page(f.pa,refresh.nextToken)).code,'denied');
  f.game({hour:23,minute:0});const atm=await s.open(f.pa,'fixture-atm');assert.equal(atm.code,'ready');
  assert.equal((await s.page(f.pa,atm.nextToken)).positions.length,3);
});
test('stale selected identity invalidates read, clock regression/source change only withholds maturity, bounded pending',async t=>{
  const f=await fixture(t);await f.place(f.a,'1',1,'5','100');
  const poison=f.make({query(){assert.fail('unexpected SQL');}});
  f.game({hour:13,minute:0});assert.equal((await poison.open(f.pa,'fixture-branch')).code,'denied');
  f.game({hour:10,minute:0});assert.equal((await poison.open(f.pa,'fixture-atm')).code,'denied');
  const changed=f.make({query:async(...args)=>{const row=await f.c.query(...args);f.clock({source:{},timeBasis:'fixture-term-clock',tick:'120'});return row;}});
  assert.equal((await changed.open(f.pa,'fixture-branch')).positions[0].maturityStatus,'unknown');
  f.clock({source:f.source,timeBasis:'fixture-term-clock',tick:'120'});
  const regressed=f.make({query:async(...args)=>{const row=await f.c.query(...args);f.clock({source:f.source,timeBasis:'fixture-term-clock',tick:'119'});return row;}});
  assert.equal((await regressed.open(f.pa,'fixture-branch')).positions[0].maturityStatus,'unknown');
  let release,enter;const gate=new Promise(r=>{release=r;}),entered=new Promise(r=>{enter=r;});
  const s=f.make({query:async(...args)=>{enter();await gate;return f.c.query(...args);}});
  const pending=s.open(f.pa,'fixture-branch');await entered;
  assert.equal((await s.open(f.pa,'fixture-branch')).code,'pending');
  f.identities.set(f.pa,{...f.a});release();assert.deepEqual(await pending,{code:'unknown'});
  assert.deepEqual(await f.make({query(){throw Error('fixture failure');}}).open(f.pa,'fixture-branch'),{code:'unavailable'});
});
