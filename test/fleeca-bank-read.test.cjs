'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {createBankReadSession}=require('../packages/rp/economy/fleeca-bank-read');
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
  {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareCardOpening(c);const s=new Store(c);
  async function char(owner,name){return {owner,characterId:(await s.create(owner,owner,name,'Иванов')).id};}
  const a=await char('alice','Анна'),z=await char('bob','Борис'),legacy=await char('legacy','Илья'),empty=await char('empty','Петр');
  const p=b.createOpeningPolicy({version:'opening-fixture',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const v of [a,z]){
    await applyCash(c,{...v,operationKey:'fixture:'+v.owner,source:'fixture:credit',delta:'100'});
    await b.openWithCard(c,p,{...v,operationKey:'bank:open:'+v.owner,branchId:'fixture-branch',...b.quoteOpening(p,'standard')});
  }
  await b.openAccount(c,{...legacy,branchId:'fixture-branch',operationKey:'bank:open:legacy'});
  const player=()=>({position:{x:0,y:0,z:0},health:100,dimension:0,vehicle:null});
  const pa=player(),pz=player(),pl=player(),pe=player(),identities=new Map([[pa,a],[pz,z],[pl,legacy],[pe,empty]]),npc={};
  let time={hour:10,minute:0};
  const make=(connection=c)=>createBankReadSession({locations,db:connection,getSelectedIdentity:p=>identities.get(p),
    readGameTime:()=>time,readBranchNpc:()=>({entity:npc,position:{x:0,y:0,z:0},dimension:0})});
  return {c,a,z,legacy,empty,pa,pz,pl,pe,identities,make,time:v=>{time=v;}};
}
const move=(c,p,key,kind,amount)=>b.moveCash(c,{...p,operationKey:'bank:cash:'+key,kind,amount});
const transfer=(c,p,r,account,key,amount,fee)=>b.transfer(c,{...p,recipientCharacterId:r.characterId,recipientAccountNumber:account,operationKey:'bank:transfer:'+key,amount,fee});
test('private snapshot distinguishes unopened, unissued and real paid owned account; no card rights or write surface',async t=>{
  const f=await fixture(t),s=f.make();
  assert.deepEqual(await s.open(f.pe,'fixture-branch'),{code:'unopened',siteId:'fixture-branch',kind:'branch',operations:[]});
  assert.deepEqual(await s.open(f.pl,'fixture-branch'),{code:'unissued',siteId:'fixture-branch',kind:'branch',operations:[]});
  const emptyPaid=await s.open(f.pa,'fixture-branch');
  assert.equal(emptyPaid.code,'ready');assert.equal(emptyPaid.account.bankBalance,'0');assert.deepEqual(emptyPaid.history,[]);assert.equal(emptyPaid.nextToken,null);
  assert.equal((await move(f.c,f.a,'deposit','deposit','30')).code,'applied');
  assert.equal((await move(f.c,f.a,'withdraw','withdraw','5')).code,'applied');
  assert.equal((await move(f.c,f.z,'bob-deposit','deposit','20')).code,'applied');
  assert.equal((await transfer(f.c,f.a,f.z,'2','sent','7','2')).code,'applied');
  assert.equal((await transfer(f.c,f.z,f.a,'1','received','3','1')).code,'applied');
  await applyCash(f.c,{...f.a,operationKey:'bank:cash:orphan',source:'bank:deposit',delta:'-1'});
  const result=await s.open(f.pa,'fixture-branch');
  assert.equal(result.code,'ready');
  assert.deepEqual(result.account,{accountNumber:'1',tariff:'standard',bankBalance:'19',cashBalance:'64',cardAccess:'unverified',settlementAllowed:false});
  assert.deepEqual(result.operations,[]);assert.equal(result.nextToken,null);
  assert.equal(result.history.length,4);
  const by=Object.fromEntries(result.history.map(x=>[x.kind,x]));
  assert.equal(by.deposit.amount,'30');assert.equal(by.deposit.bankAfter,'30');assert.equal(by.deposit.fee,null);
  assert.equal(by.withdraw.amount,'5');assert.equal(by.withdraw.bankAfter,'25');
  assert.equal(by['transfer-out'].amount,'7');assert.equal(by['transfer-out'].fee,'2');assert.equal(by['transfer-out'].counterpartyAccountNumber,'2');
  assert.equal(by['transfer-out'].counterpartyName,'Борис Иванов');
  assert.equal(by['transfer-in'].amount,'3');assert.equal(by['transfer-in'].fee,null);assert.equal(by['transfer-in'].counterpartyAccountNumber,'2');
  assert.equal(by['transfer-in'].counterpartyName,null);assert.equal(by['transfer-in'].bankAfter,'19');
  assert.ok(result.history.every(x=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(x.recordedAt)));
  assert.equal(s.pay,undefined);assert.equal(s.transfer,undefined);
  f.pa.position.x=10;f.time({hour:23,minute:0});
  assert.equal((await s.open(f.pa,'fixture-atm')).code,'ready');
  assert.equal((await s.open(f.pa,'fixture-branch')).code,'denied');
});
test('bounded keyset pages use exact opaque token, stable tie ordering and no foreign/replayed cursor',async t=>{
  const f=await fixture(t);
  for(let i=0;i<28;i++)assert.equal((await move(f.c,f.a,'row'+String(i).padStart(2,'0'),'deposit','1')).code,'applied');
  // Explicit fixture ties verify ordering independent of millisecond precision.
  await f.c.query("UPDATE regal_bank_ledger SET recorded_at='2020-01-01 00:00:00.123456+00'");
  const s=f.make(),first=await s.open(f.pa,'fixture-branch');
  assert.equal(first.history.length,25);assert.match(first.nextToken,/^[0-9a-f]{32}$/);
  assert.equal(first.history[0].receiptKey,'bank:cash:row27');assert.equal(first.history[24].receiptKey,'bank:cash:row03');
  assert.equal(first.history[0].recordedAt,'2020-01-01T00:00:00.123456Z');
  assert.deepEqual(await s.page(f.pz,first.nextToken),{code:'denied'});
  assert.deepEqual(await s.page(f.pa,'0'.repeat(32)),{code:'denied'});
  const second=await s.page(f.pa,first.nextToken);
  assert.equal(second.code,'ready');assert.equal(second.nextToken,null);
  assert.deepEqual(second.history.map(x=>x.receiptKey),['bank:cash:row02','bank:cash:row01','bank:cash:row00']);
  assert.deepEqual(await s.page(f.pa,first.nextToken),{code:'denied'});
  assert.equal(new Set([...first.history,...second.history].map(x=>x.receiptKey)).size,28);
  const refresh=await s.open(f.pa,'fixture-branch');
  f.pa.position.x=10;assert.deepEqual(await s.page(f.pa,refresh.nextToken),{code:'denied'});
  const atm=await s.open(f.pa,'fixture-atm');assert.equal(atm.code,'ready');
  assert.equal((await s.page(f.pa,atm.nextToken)).history.length,3);
});
test('invalid native scope, pending read and stale selection fail closed, no stale balance or receipt leakage',async t=>{
  const f=await fixture(t),poison=f.make({query(){assert.fail('unexpected SQL');}});
  f.time({hour:13,minute:0});assert.deepEqual(await poison.open(f.pa,'fixture-branch'),{code:'denied'});
  f.time({hour:10,minute:0});assert.deepEqual(await poison.open(f.pa,'fixture-atm'),{code:'denied'});
  assert.deepEqual(await poison.open(f.pa,'fixture-branch',{owner:'bob'}),{code:'invalid'});
  let release,enter;const gate=new Promise(r=>{release=r;}),entered=new Promise(r=>{enter=r;});
  const s=f.make({query:async(...args)=>{enter();await gate;return f.c.query(...args);}});
  const pending=s.open(f.pa,'fixture-branch');await entered;
  assert.deepEqual(await s.open(f.pa,'fixture-branch'),{code:'pending'});
  f.identities.set(f.pa,{...f.a});release();
  assert.deepEqual(await pending,{code:'unknown'});
  assert.deepEqual(await f.make({query(){throw Error('fixture read failure');}}).open(f.pa,'fixture-branch'),{code:'unavailable'});
  f.identities.set(f.pa,{owner:'bob',characterId:f.a.characterId});
  assert.deepEqual(await f.make().open(f.pa,'fixture-branch'),{code:'denied'});
});

test('exact selected receipt is once-only, owner/page bound and denies missing or revoked read',async t=>{
 const f=await fixture(t);
 assert.equal((await move(f.c,f.a,'history-a','deposit','40')).code,'applied');
 assert.equal((await move(f.c,f.z,'history-b','deposit','20')).code,'applied');
 assert.equal((await transfer(f.c,f.a,f.z,'2','history-send','5','1')).code,'applied');
 const key='bank:transfer:history-send',s=f.make(),first=await s.open(f.pa,'fixture-branch');
 assert.ok(first.history.some(x=>x.receiptKey===key));
 assert.deepEqual(await s.receipt(f.pz,key),{code:'denied'});
 assert.deepEqual(await s.receipt(f.pa,'bank:cash:history-b'),{code:'denied'});
 const exact=await s.receipt(f.pa,key);assert.equal(exact.code,'ready');assert.equal(exact.history.length,1);assert.equal(exact.history[0].fee,'1');
 assert.deepEqual(await s.receipt(f.pa,key),{code:'denied'});
 await s.open(f.pa,'fixture-branch');
 let pause=false;const revoked=f.make({query:async(...a)=>{const r=await f.c.query(...a);if(pause&&a[0].startsWith('WITH owned'))f.identities.set(f.pa,{...f.a});return r;}});
 await revoked.open(f.pa,'fixture-branch');pause=true;
 assert.deepEqual(await revoked.receipt(f.pa,key),{code:'unknown'});
 f.identities.set(f.pa,f.a);
 const missing=f.make();await missing.open(f.pa,'fixture-branch');
 // Disposable pre-intent fixture only: prove absent exact row cannot be
 // replaced by another current receipt or inferred from the account balance.
 await f.c.query('DELETE FROM regal_bank_transfers WHERE operation_key=$1',[key]);
 assert.deepEqual(await missing.receipt(f.pa,key),{code:'unknown'});
 const cash='bank:cash:history-a',cashView=await missing.open(f.pa,'fixture-branch');assert.ok(cashView.history.some(x=>x.receiptKey===cash));
 await f.c.query("UPDATE regal_cash_ledger SET source='fixture:contradiction' WHERE operation_key=$1",[cash]);
 assert.deepEqual(await missing.receipt(f.pa,cash),{code:'unknown'});
});
