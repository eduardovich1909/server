'use strict';
// Exercise the REAL characters/database.js opt-in synchronous COMMIT guard
// using a pg-driver double and a disposable in-memory PostgreSQL engine.
// No game, actual pg server, external DB or live money is involved.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca'),d=require('../packages/rp/economy/fleeca-term-deposits');
const terms={minPrincipal:'1',maxPrincipal:'50',durationTicks:'20',rateNumerator:'1',rateDenominator:'10',
  rateBasis:'simple-at-maturity',rounding:'floor'};
const clock=tick=>()=>({timeBasis:'fixture-clock',tick});
const q=(p,key,extra={})=>({...p,accountNumber:'1',operationKey:'bank:cash:'+key,kind:'withdraw',amount:'10',...extra});
const transfer=(p,z,key)=>({...p,senderAccountNumber:'1',recipientCharacterId:z.characterId,recipientAccountNumber:'2',
  operationKey:'bank:transfer:'+key,amount:'10',fee:'2'});
const cashIntent=(p,key)=>({...q(p,key),tariff:'standard',openingOperationKey:'bank:open:alice',openingPolicyVersion:'fixture-open',
  initialFee:'10',policyVersion:'fixture-cash',entitlementProofId:'fixture-current',siteId:'fixture-branch',siteKind:'branch',
  fee:'0',maxAmount:'30',limitBasis:'single-operation'});
async function fixture(t){
  const db=new PGlite(),root=path.join(__dirname,'../packages/rp/characters'),mod={exports:{}};
  const queries=[],released=[];let hook=null,armed=false,crossings=0,live=true,hookAfterCommit=false;
  const revoke=()=>{live=false;crossings++;};
  const client={get query(){
    if(armed&&!hookAfterCommit){armed=false;hook=null;revoke();}
    return async(sql,...args)=>{
      queries.push(sql);const out=await db.query(sql,...args);
      if(hook&&hook(sql,args[0]))armed=true;
      if(sql==='COMMIT'&&armed&&hookAfterCommit){armed=false;hook=null;hookAfterCommit=false;revoke();}
      return out;
    };
  },release:discard=>released.push(discard)};
  class Pool{on(){}async connect(){return client;}query(...args){return db.query(...args);}end(){return db.close();}}
  vm.runInNewContext(fs.readFileSync(path.join(root,'database.js'),'utf8'),{module:mod,exports:mod.exports,
    require:k=>k==='pg'?{Pool}:k==='./store'?{Store,migrate:async()=>{}}:k==='./domain'?require(path.join(root,'domain')):require(k),console:{error(){}}});
  const adapter=mod.exports.connect('postgres://fixture@127.0.0.1/regal_test',{bind:'127.0.0.1',announce:false,port:22005});
  t.after(()=>adapter.close());
  const s=await adapter.store(),c=s.connection;
  await d.prepareMaturePrincipalReturns(c);await b.prepareTransferIntents(c);await b.prepareCashMoveIntents(c);await b.prepareOpeningIntents(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id},
    z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id},
    o={owner:'other',characterId:(await s.create('other','o','Олег','Север')).id};
  const p=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  for(const x of [a,z,o]){
    await applyCash(c,{...x,operationKey:'fixture:'+x.owner,source:'fixture:credit',delta:'110'});
    if(x===o)continue;
    assert.equal((await b.openWithCard(c,p,{...x,operationKey:'bank:open:'+x.owner,branchId:'fixture-branch',...b.quoteOpening(p,'standard')})).code,'opened');
    assert.equal((await b.moveCash(c,{...x,operationKey:'bank:cash:'+x.owner,kind:'deposit',amount:'100'})).code,'applied');
  }
  const policy=d.createTermDepositPolicy({version:'fixture-v1',timeBasis:'fixture-clock',fundingSource:'bank-account',tiers:{start:terms,growth:terms,capital:terms}});
  return {c,a,z,o,p,policy,current:()=>live,arm(match,after=false){assert.equal(hook,null);live=true;hook=match;hookAfterCommit=after;},
    restore(){live=true;},crossed(result,expected='ROLLBACK'){assert.equal(crossings,result);assert.equal(queries.at(-1),expected);assert.equal(released.at(-1),false);},
    count:async(table,key)=>(await c.query('SELECT count(*)::int AS n FROM '+table+' WHERE operation_key=$1',[key])).rows[0].n};
}
const match=prefix=>sql=>sql.startsWith(prefix);
const term=(f,key='a')=>d.quoteTermDeposit(f.policy,{...f.a,accountNumber:'1',operationKey:'bank:term:'+key.repeat(32),tier:'start',
  principal:'15',timeBasis:'fixture-clock',observedTick:'100'});
const mature=(f,deposit,key='b')=>d.quoteMaturePrincipalReturn(f.c,f.policy,{...f.a,accountNumber:'1',depositKey:deposit.operationKey,
  operationKey:'bank:mature:'+key.repeat(32),settlementMode:'principal-only-interest-pending',timeBasis:'fixture-clock',observedTick:'120'});
const balance=async(f,p=f.a)=>(await b.readAccount(f.c,p)).balance;
test('cash withdrawal revoked after callback but before COMMIT never changes the two ledgers or balances',async t=>{
  const f=await fixture(t),p=q(f.a,'boundary');
  f.arm(match('UPDATE regal_bank_accounts SET balance='));
  const r=await b.moveCashAt(f.c,p,f.current);assert.equal(await balance(f),'100');assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'0');
  assert.equal(await b.readCashMoveReceipt(f.c,p),null);assert.equal(await f.count('regal_cash_ledger',p.operationKey),0);
  assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await b.moveCashAt(f.c,p,f.current)).code,'applied');assert.equal(await balance(f),'90');
  assert.equal((await b.moveCashAt(f.c,p,f.current)).code,'replayed');assert.equal(await balance(f),'90');
});
test('cash intent revoked at reservation COMMIT does not leave a phantom blocked account',async t=>{
  const f=await fixture(t),p=cashIntent(f.a,'reservation');
  f.arm(match('INSERT INTO regal_bank_cash_move_intents'));
  const r=await b.settleCashMoveIntent(f.c,p,f.current);assert.equal(await b.readPendingCashMoveIntent(f.c,f.a),null);
  assert.equal(await balance(f),'100');assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await b.settleCashMoveIntent(f.c,p,f.current)).code,'applied');
  assert.equal((await b.recoverCashMoveIntent(f.c,p,f.current)).code,'settled');assert.equal(await balance(f),'90');
});
test('cash intent revoked at debit COMMIT rolls back both ledgers while preserving the original durable reservation',async t=>{
  const f=await fixture(t),p=cashIntent(f.a,'debit');
  f.arm(match('UPDATE regal_bank_cash_move_intents SET settled_key='));
  const r=await b.settleCashMoveIntent(f.c,p,f.current);assert.equal(await balance(f),'100');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'0');assert.equal(await b.readCashMoveReceipt(f.c,q(f.a,'debit')),null);
  assert.equal((await b.readPendingCashMoveIntent(f.c,f.a)).operationKey,p.operationKey);assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await b.recoverCashMoveIntent(f.c,p,f.current)).code,'unknown');
  assert.equal((await b.settleCashMoveIntent(f.c,cashIntent(f.a,'next'),f.current)).code,'recoveryRequired');
  assert.equal(await balance(f),'100');
});
test('transfer revoked at COMMIT rolls back both accounts and receipt; fresh guarded request applies once',async t=>{
  const f=await fixture(t),p=transfer(f.a,f.z,'boundary');
  f.arm((sql,args)=>sql.startsWith('UPDATE regal_bank_accounts SET balance=')&&args[0]==='2');
  const r=await b.transferAt(f.c,p,f.current);assert.equal(await balance(f),'100');assert.equal(await balance(f,f.z),'100');
  assert.equal(await b.readTransferReceipt(f.c,p),null);assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await b.transferAt(f.c,p,f.current)).code,'applied');
  assert.equal((await b.transferAt(f.c,p,f.current)).code,'replayed');
  assert.equal(await balance(f),'88');assert.equal(await balance(f,f.z),'110');
});
test('transfer claim revoked at COMMIT remains reserved, while revoked payment keeps a consumed claim without debit',async t=>{
  const f=await fixture(t),p=transfer(f.a,f.z,'claim');
  const r=await b.reserveTransferIntent(f.c,p,f.current);assert.equal(r.code,'reserved');
  const state=async()=> (await f.c.query('SELECT state FROM regal_bank_transfer_intents WHERE operation_key=$1',[p.operationKey])).rows[0].state;
  f.arm(match("UPDATE regal_bank_transfer_intents SET state='attempting'"));
  const claim=await b.settleTransferIntent(f.c,p,r.attemptToken,f.current);assert.equal(await state(),'reserved');
  assert.equal(claim.code,'denied');f.crossed(1);f.restore();
  f.arm(match("UPDATE regal_bank_transfer_intents SET state='settled'"));
  const pay=await b.settleTransferIntent(f.c,p,r.attemptToken,f.current);assert.equal(await state(),'attempting');assert.equal(pay.code,'denied');
  assert.equal(await balance(f),'100');assert.equal(await balance(f,f.z),'100');assert.equal(await b.readTransferReceipt(f.c,p),null);f.crossed(2);
  f.restore();assert.equal((await b.recoverTransferIntent(f.c,p,f.current)).code,'unknown');
  assert.equal((await b.settleTransferIntent(f.c,p,r.attemptToken,f.current)).code,'recoveryRequired');
});
test('paid card opening revoked at COMMIT rolls back account number, paid issuance and cash',async t=>{
  const f=await fixture(t),p={...f.o,operationKey:'bank:open:'+'c'.repeat(32),branchId:'fixture-branch',...b.quoteOpening(f.p,'standard')};
  const r=await b.reserveOpeningIntent(f.c,p);assert.equal(r.code,'reserved');
  f.arm(match('INSERT INTO regal_bank_card_openings'));
  const opened=await b.openWithCardAt(f.c,f.p,p,f.current,r.attemptToken);
  assert.equal((await b.readAccount(f.c,f.o)).kind,'unopened');assert.equal(await readCash(f.c,f.o.owner,f.o.characterId),'110');
  assert.equal(await b.readCardOpeningReceipt(f.c,p),null);assert.equal(await f.count('regal_cash_ledger',p.operationKey),0);
  assert.equal(opened.code,'denied');f.crossed(1);
  f.restore();const fresh=await b.openWithCardAt(f.c,f.p,p,f.current,r.attemptToken);
  assert.equal(fresh.receipt.accountNumber,'3');assert.equal(await readCash(f.c,f.o.owner,f.o.characterId),'100');
  assert.equal((await b.reconcileOpeningIntent(f.c,f.o,p.operationKey)).code,'settled');
});
test('term placement revoked at COMMIT leaves neither principal debit nor escrow',async t=>{
  const f=await fixture(t),p=term(f);
  f.arm(match('UPDATE regal_bank_accounts SET balance='));
  const r=await d.placeTermDepositAt(f.c,f.policy,p,f.current,clock('100'));assert.equal(await balance(f),'100');
  assert.equal(await d.readTermDepositReceipt(f.c,f.a,p.operationKey),null);assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await d.placeTermDepositAt(f.c,f.policy,p,f.current,clock('100'))).code,'applied');
  assert.equal(await balance(f),'85');
});
test('mature principal credit revoked at COMMIT leaves original escrow held and no return receipt',async t=>{
  const f=await fixture(t),p=term(f);
  assert.equal((await d.placeTermDepositAt(f.c,f.policy,p,f.current,clock('100'))).code,'applied');
  const m=await mature(f,p);
  f.arm(match('UPDATE regal_bank_accounts SET balance='));
  const r=await d.returnMaturePrincipalAt(f.c,f.policy,m,f.current,clock('120'));
  assert.equal(await balance(f),'85');assert.equal((await d.readTermDepositPosition(f.c,f.a,p.operationKey)).state,'principal-held');
  assert.equal(await d.readMaturePrincipalReceipt(f.c,f.a,m.operationKey),null);assert.equal(r.code,'denied');f.crossed(1);
  f.restore();assert.equal((await d.returnMaturePrincipalAt(f.c,f.policy,m,f.current,clock('120'))).code,'applied');
  assert.equal(await balance(f),'100');
});
test('revocation AFTER genuine COMMIT stays unknown and read-only recovery preserves actual payment',async t=>{
  const f=await fixture(t),p=q(f.a,'committed');
  f.arm(match('UPDATE regal_bank_accounts SET balance='),true);
  const r=await b.moveCashAt(f.c,p,f.current);assert.equal(r.code,'unknown');assert.equal(await balance(f),'90');f.crossed(1,'COMMIT');
  f.restore();assert.equal((await b.readCashMoveReceiptAt(f.c,p,f.current)).code,'settled');
  assert.equal(await balance(f),'90');assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'10');
});
