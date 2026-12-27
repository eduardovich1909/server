'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {createNativeFleecaHost}=require('../packages/rp/economy/fleeca-native-host');
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
  {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
async function fixture(t){
  const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
  await migrate(c);await b.prepareOpeningIntents(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const z={owner:'bob',characterId:(await s.create('bob','b','Борис','Иванов')).id};
  await applyCash(c,{...a,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
  const native=(id,x=0)=>({id,position:{x,y:0,z:0},health:100,dimension:0,vehicle:null});
  const p=native(1),other=native(2),npc=native(5),players=new Map([[1,p],[2,other]]),peds=new Map([[5,npc]]);
  const identities=new Map([[p,a],[other,z]]),leases=new Map();
  const lease=(player,siteId='fixture-branch')=>{const l={identity:identities.get(player),siteId};leases.set(player,l);return l;};
  lease(p);lease(other);
  const handlers=new Map(),events={add:(name,fn)=>handlers.set(name,fn),remove:(name,fn)=>{if(handlers.get(name)===fn)handlers.delete(name);}};
  const pool=map=>({at:id=>map.get(id),exists:v=>map.get(v.id)===v});
  const mp={events,players:pool(players),peds:pool(peds)};
  let time={hour:10,minute:0},policy=b.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}}),consent=null,allowed=true,branch=npc;
  const config={locations,db:c,nativeReadAccepted:true,getSelectedIdentity:p=>identities.get(p),getAccessLease:p=>leases.get(p),
    canUseFleeca:()=>allowed,getBranchNpc:id=>id==='fixture-branch'?branch:null,readGameTime:()=>time,getPolicy:()=>policy,
    getOpeningConsent:()=>consent};
  const make=(over={})=>{const host=createNativeFleecaHost(mp,{...config,...over});t.after(()=>host.dispose());return host;};
  return {c,a,z,p,other,nativeNpc:npc,players,peds,identities,leases,lease,handlers,mp,config,make,time:v=>{time=v;},
    consent:v=>{consent=v;},allowed:v=>{allowed=v;},npc:v=>{branch=v;},policy:v=>{policy=v;}};
}
test('native host requires accepted contract, actual registry and NPC, explicit clock/lease and opening consent',async t=>{
  const f=await fixture(t);
  for(const changed of [{nativeReadAccepted:false},{getAccessLease:undefined},{getOpeningConsent:undefined},{getBranchNpc:undefined}])
    assert.throws(()=>createNativeFleecaHost(f.mp,{...f.config,...changed}),/Missing accepted native Fleeca contract/);
  const h=f.make();assert.throws(()=>f.make(),/Missing accepted native Fleeca contract/);
  assert.equal(f.handlers.size,7);
  assert.equal((await h.openBank(f.p,'fixture-branch')).code,'unopened');
  const invalid=await h.issueOpening(f.p,'fixture-branch','standard',{initialFee:'1'});assert.equal(invalid.code,'invalid');
  const quote=await h.issueOpening(f.p,'fixture-branch','standard');
  assert.equal(quote.code,'quoted');
  assert.equal((await h.payOpening(f.p,quote.operationKey)).code,'denied');
  f.consent({operationKey:quote.operationKey});
  assert.equal((await h.payOpening(f.other,quote.operationKey)).code,'denied');
  const paid=await h.payOpening(f.p,quote.operationKey);
  assert.equal(paid.code,'opened');assert.equal(paid.receipt.cashAfter,'90');
  assert.deepEqual(await h.payOpening(f.p,quote.operationKey),{code:'replayed',receipt:paid.receipt});
  const bank=await h.openBank(f.p,'fixture-branch');
  assert.equal(bank.code,'ready');assert.equal(bank.account.cardAccess,'unverified');assert.deepEqual(bank.operations,[]);
  f.p.position.x=10;f.lease(f.p,'fixture-atm');f.time({hour:23,minute:0});
  assert.equal((await h.openBank(f.p,'fixture-atm')).code,'ready');
  assert.equal((await h.issueOpening(f.p,'fixture-atm','standard')).code,'denied');
  assert.equal((await h.recoverOpening(f.p,quote.operationKey)).code,'settled');
  assert.equal((await h.recoverOpening(f.other,quote.operationKey)).code,'unknown');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'90');
});
test('native transition, lost lease, spoofed player/NPC, dead or moved context revokes and cannot reuse lease',async t=>{
  const f=await fixture(t),h=f.make();
  const quote=await h.issueOpening(f.p,'fixture-branch','standard');f.consent({operationKey:quote.operationKey});
  f.handlers.get('playerStartEnterVehicle')(f.p);f.handlers.get('playerExitVehicle')(f.p);
  assert.equal((await h.payOpening(f.p,quote.operationKey)).code,'denied');
  assert.equal((await h.issueOpening(f.p,'fixture-branch','standard')).code,'denied');
  f.lease(f.p);const second=await h.issueOpening(f.p,'fixture-branch','standard');f.consent({operationKey:second.operationKey});
  f.peds.set(5,{...f.nativeNpc});assert.equal((await h.payOpening(f.p,second.operationKey)).code,'denied');
  f.peds.set(5,f.nativeNpc);f.lease(f.p);
  const old=f.leases.get(f.p);f.lease(f.p);
  const third=await h.issueOpening(f.p,'fixture-branch','standard');assert.equal(third.code,'quoted');
  assert.equal(h.invalidateAccess(f.p,old),false);
  f.consent({operationKey:third.operationKey});
  f.identities.set(f.p,{...f.a});assert.equal((await h.payOpening(f.p,third.operationKey)).code,'denied');
  f.lease(f.p);f.p.health=0;assert.equal((await h.issueOpening(f.p,'fixture-branch','standard')).code,'denied');
  f.p.health=100;f.players.set(1,{...f.p});assert.equal((await h.issueOpening(f.p,'fixture-branch','standard')).code,'denied');
  f.players.set(1,f.p);f.lease(f.p);
  assert.equal((await h.issueOpening(f.p,'fixture-branch','standard')).code,'quoted');
  f.handlers.get('playerQuit')(f.p);f.lease(f.p);assert.equal((await h.issueOpening(f.p,'fixture-branch','standard')).code,'denied');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'100');
  h.dispose();assert.equal(f.handlers.size,0);assert.equal((await h.openBank(f.other,'fixture-branch')).code,'denied');
});
test('host revocation during SQL rolls back paid opening, lost context after COMMIT is recoverable only by current owner',async t=>{
  const f=await fixture(t);let mode='rollback';
  const db={query:(...args)=>f.c.query(...args),tx:async fn=>{
    let issued=false;
    const result=await f.c.tx(t=>fn({query:async(sql,args)=>{
      const row=await t.query(sql,args);
      if(sql.startsWith('INSERT INTO regal_bank_card_openings')){issued=true;if(mode==='rollback')f.handlers.get('playerDeath')(f.p);}
      return row;
    }}));
    if(mode==='commit'&&issued)f.handlers.get('playerStartEnterVehicle')(f.p);
    return result;
  }};
  const h=f.make({db}),first=await h.issueOpening(f.p,'fixture-branch','standard');
  f.consent({operationKey:first.operationKey});
  assert.equal((await h.payOpening(f.p,first.operationKey)).code,'denied');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'100');
  assert.deepEqual(await b.readAccount(f.c,f.a),{kind:'unopened'});
  f.handlers.get('playerSpawn')(f.p);f.lease(f.p);mode='commit';
  const second=await h.issueOpening(f.p,'fixture-branch','standard');f.consent({operationKey:second.operationKey});
  assert.equal((await h.payOpening(f.p,second.operationKey)).code,'unknown');
  f.handlers.get('playerEnterVehicle')(f.p);f.p.vehicle={};
  assert.equal((await h.recoverOpening(f.p,second.operationKey)).code,'settled');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'90');
});
test('consent proof replacement during debit revokes transaction and mode switching invalidates old quote',async t=>{
  const f=await fixture(t);let quoteKey;
  const db={query:(...args)=>f.c.query(...args),tx:fn=>f.c.tx(t=>fn({query:async(sql,args)=>{
    const row=await t.query(sql,args);
    if(sql.startsWith('INSERT INTO regal_cash_ledger'))f.consent({operationKey:quoteKey});
    return row;
  }}))};
  const h=f.make({db}),q=await h.issueOpening(f.p,'fixture-branch','standard');quoteKey=q.operationKey;
  f.consent({operationKey:quoteKey});
  assert.equal((await h.payOpening(f.p,quoteKey)).code,'denied');
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'100');
  assert.equal(await b.readCardOpeningReceipt(f.c,{...f.a,operationKey:quoteKey}),null);
  f.lease(f.p);const newer=await h.issueOpening(f.p,'fixture-branch','standard');
  assert.equal((await h.openBank(f.p,'fixture-branch')).code,'unopened');
  f.consent({operationKey:newer.operationKey});
  assert.equal((await h.payOpening(f.p,newer.operationKey)).code,'denied');
});
test('uncertain opening locks exact actor/key across lease and player replacement until exact receipt recovery',async t=>{
  const f=await fixture(t);
  const db={query:(...args)=>f.c.query(...args),tx:async fn=>{
    let issued=false;
    const result=await f.c.tx(t=>fn({query:async(sql,args)=>{
      const row=await t.query(sql,args);if(sql.startsWith('INSERT INTO regal_bank_card_openings'))issued=true;return row;
    }}));
    if(issued)throw Error('fixture lost COMMIT response');return result;
  }};
  const h=f.make({db}),first=await h.issueOpening(f.p,'fixture-branch','standard');f.consent({operationKey:first.operationKey});
  assert.equal((await h.payOpening(f.p,first.operationKey)).code,'unknown');
  h.invalidate(f.p);f.lease(f.p);
  assert.deepEqual(await h.issueOpening(f.p,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:first.operationKey});
  assert.equal((await h.openBank(f.p,'fixture-branch')).code,'ready'); // read only, not reconciliation
  assert.deepEqual(await h.issueOpening(f.p,'fixture-branch','premium'),{code:'recoveryRequired',operationKey:first.operationKey});
  const replacement={...f.p,id:3};f.players.set(3,replacement);f.identities.set(replacement,{...f.a});f.lease(replacement);
  assert.deepEqual(await h.issueOpening(replacement,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:first.operationKey});
  assert.deepEqual(await h.recoverOpening(replacement,'bank:open:'+'0'.repeat(32)),{code:'recoveryRequired',operationKey:first.operationKey});
  assert.equal((await h.recoverOpening(f.other,first.operationKey)).code,'unknown');
  h.dispose();
  const fresh=createNativeFleecaHost({...f.mp,events:{add(){},remove(){}}},f.config);t.after(()=>fresh.dispose());
  assert.deepEqual(await fresh.pendingOpening(replacement),{code:'recoveryRequired',operationKey:first.operationKey});
  assert.deepEqual(await fresh.issueOpening(replacement,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:first.operationKey});
  assert.equal((await fresh.recoverOpening(replacement,first.operationKey)).code,'settled');
  const second=await fresh.issueOpening(replacement,'fixture-branch','standard');assert.equal(second.code,'exists');
  // No actual second debit possible; exact historical success remains.
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'90');
  assert.equal((await f.c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='bank:open'")).rows[0].n,1);
});
test('absence of receipt after ambiguous error is not evidence of failure and lock survives host reinstall',async t=>{
  const f=await fixture(t);let txCount=0;
  const db={query:(...args)=>f.c.query(...args),tx:fn=>{if(++txCount===1)return f.c.tx(fn);throw Error('fixture unknown transport');}};
  const h=f.make({db}),quote=await h.issueOpening(f.p,'fixture-branch','standard');f.consent({operationKey:quote.operationKey});
  assert.equal((await h.payOpening(f.p,quote.operationKey)).code,'unknown');
  assert.equal((await h.recoverOpening(f.p,quote.operationKey)).code,'unknown');
  assert.deepEqual(await h.issueOpening(f.p,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:quote.operationKey});
  h.dispose();f.lease(f.p);
  const second=f.make();
  assert.deepEqual(await second.issueOpening(f.p,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:quote.operationKey});
  second.dispose();
  const events={add(){},remove(){}},fresh=createNativeFleecaHost({...f.mp,events},f.config);t.after(()=>fresh.dispose());
  assert.deepEqual(await fresh.pendingOpening(f.p),{code:'recoveryRequired',operationKey:quote.operationKey});
  assert.deepEqual(await fresh.issueOpening(f.p,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:quote.operationKey});
  assert.deepEqual(await fresh.recoverOpening(f.p,quote.operationKey),{code:'unknown'});
  assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'100');
  assert.deepEqual(await b.readAccount(f.c,f.a),{kind:'unopened'});
});
test('unresolved capacity fails closed instead of evicting an unknown intent',async t=>{
  const f=await fixture(t),db={query:(...args)=>f.c.query(...args),tx:()=>{throw Error('fixture transport');}};
  const h=f.make({db});let first;const store=new Store(f.c);
  for(let i=0;i<64;i++){
    const player={...f.p,id:100+i};
    f.players.set(player.id,player);const owner='fixture-'+i;f.identities.set(player,{owner,characterId:(await store.create(owner,'first','Иван','Тест'+'абвгдежзийклмнопрстуфхцчшщэюя'[Math.floor(i/26)]+'абвгдежзийклмнопрстуфхцчшщэюя'[i%26])).id});f.lease(player);
    const quote=await h.issueOpening(player,'fixture-branch','standard');
    assert.equal(quote.code,'quoted');f.consent({operationKey:quote.operationKey});
    assert.equal((await h.payOpening(player,quote.operationKey)).code,'unknown');
    if(i===0)first={player,operationKey:quote.operationKey};
  }
  assert.deepEqual(await h.issueOpening(f.p,'fixture-branch','standard'),{code:'busy'});
  assert.deepEqual(await h.issueOpening(first.player,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:first.operationKey});
});
test('A2 private presentation uses paid account and actual receipt history from native host, rejects revoked site',async t=>{
  const {createFleecaPresentation}=require('../packages/rp/economy/fleeca-presentation');
  const f=await fixture(t),h=f.make(),ui=createFleecaPresentation(h);
  await b.prepareTransfers(f.c);
  const policy=f.config.getPolicy();
  await applyCash(f.c,{...f.z,operationKey:'fixture:cash:bob',source:'fixture:credit',delta:'100'});
  for(const p of [f.a,f.z]){
    await b.openWithCard(f.c,policy,{...p,branchId:'fixture-branch',operationKey:'bank:open:'+p.owner,...b.quoteOpening(policy,'standard')});
    await b.moveCash(f.c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'50'});
  }
  await b.transfer(f.c,{...f.a,operationKey:'bank:transfer:present',recipientCharacterId:f.z.characterId,recipientAccountNumber:'2',amount:'10',fee:'2'});
  const view=await ui.open(f.p,'fixture-branch');
  assert.equal(view.view.balance,'38');assert.equal(view.view.payable,false);assert.equal(view.receipts.length,1);
  const historical=await ui.receipt(f.p,view.receipts[0].token);
  assert.deepEqual(historical.view,{kind:'receipt',balance:null,payable:false,amount:'10',fee:'2',total:'12',recipient:'Борис Иванов',account:'2'});
  const again=await ui.open(f.p,'fixture-branch');
  f.handlers.get('playerDeath')(f.p);
  assert.equal((await ui.receipt(f.p,again.receipts[0].token)).view.kind,'unknown');
});
test('private A2 binding requires exact native and focus leases, discovers original durable transfer, never resends',async t=>{
  const {createFleecaUiBinding}=require('../packages/rp/economy/fleeca-ui-binding');
  const f=await fixture(t),h=f.make();await b.prepareTransferIntents(f.c);
  const policy=f.config.getPolicy();
  await applyCash(f.c,{...f.z,operationKey:'fixture:cash:bob',source:'fixture:credit',delta:'100'});
  for(const p of [f.a,f.z]){
    await b.openWithCard(f.c,policy,{...p,branchId:'fixture-branch',operationKey:'bank:open:'+p.owner,...b.quoteOpening(policy,'standard')});
    await b.moveCash(f.c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'50'});
  }
  const request={...f.a,senderAccountNumber:'1',recipientCharacterId:f.z.characterId,recipientAccountNumber:'2',
    operationKey:'bank:transfer:binding',amount:'10',fee:'2'};
  const reservation=await b.reserveTransferIntent(f.c,request,()=>true);
  assert.equal(reservation.code,'reserved');
  let focus={},events=[];const config={host:h,player:f.p,siteId:'fixture-branch',focusLease:focus,getFocusLease:()=>focus,
    emit:(...a)=>events.push(a),uiAccepted:true};
  assert.throws(()=>createFleecaUiBinding({...config,uiAccepted:false}));
  const ui=createFleecaUiBinding(config);
  const generation=ui.open();assert.ok(generation);
  assert.deepEqual(events,[['regal:fleecaUI:bind',generation]]);
  assert.equal(await ui.ready('f'.repeat(32)),false);
  assert.equal(await ui.ready(generation),true);
  const view=()=>JSON.parse(events[events.length-1][2]);
  assert.equal(view().kind,'unknown');assert.equal(view().canRecover,true);assert.equal(view().payable,false);
  assert.ok(!JSON.stringify(events).includes(request.operationKey));assert.ok(!JSON.stringify(events).includes(reservation.attemptToken));
  assert.equal(await ui.command(generation,'pay',view().revision),false);
  assert.equal(await ui.command(generation,'recover',view().revision),true);
  assert.equal(view().kind,'unknown');assert.equal((await b.readAccount(f.c,f.a)).balance,'50');
  assert.equal((await b.settleTransferIntent(f.c,request,reservation.attemptToken,()=>true)).code,'applied');
  assert.equal(await ui.command(generation,'recover',view().revision),true);
  assert.equal(view().kind,'receipt');assert.equal(view().total,'12');assert.equal(view().balance,null);
  assert.equal(await ui.command(generation,'refresh',view().revision),true);
  assert.equal(view().kind,'unavailable');assert.equal(view().balance,'38');
  const choices=ui.history();assert.equal(choices.length,1);
  assert.equal(await ui.selectReceipt(generation,choices[0].token),true);
  assert.equal(view().kind,'receipt');
  assert.equal(await ui.selectReceipt(generation,choices[0].token),false);
  focus={};assert.equal(ui.check(),false);assert.deepEqual(events.at(-1),['regal:fleecaUI:invalidate',generation]);
  assert.equal(await ui.command(generation,'refresh',99),false);
  assert.equal((await b.readAccount(f.c,f.a)).balance,'38');
});
test('A2 ready in flight loses focus or selected identity without publishing stale read; exact revision only',async t=>{
  const {createFleecaUiBinding}=require('../packages/rp/economy/fleeca-ui-binding');
  const f=await fixture(t);
  let blocked=false,release,entered;
  const reached=new Promise(r=>{entered=r;});
  const db={tx:(...a)=>f.c.tx(...a),query:async(...a)=>{
    const result=await f.c.query(...a);
    if(blocked){blocked=false;await new Promise(r=>{release=r;entered();});}
    return result;
  }};
  const h=f.make({db});let focus={},events=[];
  const config=()=>({host:h,player:f.p,siteId:'fixture-branch',focusLease:focus,getFocusLease:()=>focus,
    emit:(...a)=>events.push(a),uiAccepted:true});
  const ui=createFleecaUiBinding(config()),g=ui.open();blocked=true;
  const loading=ui.ready(g);await reached;focus={};release();
  assert.equal(await loading,false);
  assert.deepEqual(events,[['regal:fleecaUI:bind',g],['regal:fleecaUI:invalidate',g]]);
  f.lease(f.p);events=[];const next=createFleecaUiBinding(config()),n=next.open();
  assert.equal(await next.ready(n),true);
  assert.equal(await next.command(n,'refresh',0),false);
  assert.equal(await next.command(g,'close',0),false);
  f.identities.set(f.p,f.z);f.lease(f.p);
  assert.equal(next.check(),false);assert.deepEqual(events.at(-1),['regal:fleecaUI:invalidate',n]);
  f.lease(f.p);events=[];const native=createFleecaUiBinding(config()),nativeGen=native.open();
  assert.equal(await native.ready(nativeGen),true);
  f.handlers.get('playerDeath')(f.p);
  assert.deepEqual(events.at(-1),['regal:fleecaUI:invalidate',nativeGen]);
  f.handlers.get('playerSpawn')(f.p);f.lease(f.p);events=[];
  const disposed=createFleecaUiBinding(config()),disposedGen=disposed.open();
  assert.equal(await disposed.ready(disposedGen),true);
  h.dispose();assert.deepEqual(events.at(-1),['regal:fleecaUI:invalidate',disposedGen]);
});
test('A2 cash quote pending discovery and exact historical deposit/withdraw recovery, no replay or fee inference',async t=>{
  const {createFleecaUiBinding}=require('../packages/rp/economy/fleeca-ui-binding');
  const f=await fixture(t),h=f.make();await b.prepareCashMoveIntents(f.c);await b.prepareTransfers(f.c);
  const policy=f.config.getPolicy();
  await b.openWithCard(f.c,policy,{...f.a,branchId:'fixture-branch',operationKey:'bank:open:paid',...b.quoteOpening(policy,'standard')});
  await b.moveCash(f.c,{...f.a,operationKey:'bank:cash:legacy',kind:'deposit',amount:'5'});
  const request={...f.a,accountNumber:'1',operationKey:'bank:cash:a2-deposit',kind:'deposit',amount:'20',fee:'0',tariff:'standard',
    openingOperationKey:'bank:open:paid',openingPolicyVersion:'fixture-v1',initialFee:'10',policyVersion:'fixture-cash',
    entitlementProofId:'fixture-current',siteId:'fixture-branch',siteKind:'branch',maxAmount:'30',limitBasis:'single-operation'};
  let release,entered;const gate=new Promise(r=>{release=r;}),reached=new Promise(r=>{entered=r;});
  let txCount=0;
  const paused={tx:async fn=>{if(++txCount===2){entered();await gate;}return f.c.tx(fn);}};
  const settling=b.settleCashMoveIntent(paused,request,()=>true);await reached;
  const focus={},events=[];const config={host:h,player:f.p,siteId:'fixture-branch',focusLease:focus,getFocusLease:()=>focus,
    emit:(...a)=>events.push(a),uiAccepted:true};
  const ui=createFleecaUiBinding(config),g=ui.open();assert.equal(await ui.ready(g),true);
  const view=()=>JSON.parse(events.at(-1)[2]);
  assert.equal(view().kind,'unknown');assert.equal(view().operation,'deposit');assert.equal(view().canRecover,true);
  assert.equal(await ui.command(g,'recover',view().revision),true);assert.equal(view().kind,'unknown');
  assert.equal((await b.readAccount(f.c,f.a)).balance,'5');
  assert.ok(!JSON.stringify(events).includes(request.operationKey));
  release();assert.equal((await settling).code,'applied');
  assert.equal((await b.recoverCashMoveIntent(f.c,{...request,amount:'21'},()=>true)).code,'unknown');
  assert.equal((await b.recoverCashMoveIntent(f.c,{...request,...f.z},()=>true)).code,'unknown');
  assert.equal(await ui.command(g,'recover',view().revision),true);
  assert.deepEqual(view(),{kind:'receipt',balance:null,payable:false,operation:'deposit',amount:'20',fee:'0',total:'20',account:'1',revision:3});
  assert.equal(await ui.command(g,'refresh',view().revision),true);
  assert.equal(view().balance,'25');
  const first=ui.history();assert.equal(first.length,1);assert.equal(first[0].operation,'deposit');
  assert.equal(await ui.selectReceipt(g,first[0].token),true);assert.equal(view().operation,'deposit');assert.equal(view().balance,null);
  assert.equal((await b.settleCashMoveIntent(f.c,{...request,operationKey:'bank:cash:a2-withdraw',kind:'withdraw',amount:'4'},()=>true)).code,'applied');
  assert.equal(await ui.command(g,'refresh',view().revision),true);
  assert.equal(ui.history().length,2);
  const withdrawal=ui.history().find(r=>r.operation==='withdraw');
  assert.equal(await ui.selectReceipt(g,withdrawal.token),true);assert.equal(view().operation,'withdraw');assert.equal(view().amount,'4');
  assert.equal(view().fee,'0');assert.equal(view().balance,null);assert.equal(view().payable,false);
  assert.equal((await b.readAccount(f.c,f.a)).balance,'21');assert.equal(await readCash(f.c,f.a.owner,f.a.characterId),'69');
});
test('A2 simultaneous cash and transfer pending choices remain distinct, scoped and read-only',async t=>{
  const {createFleecaUiBinding}=require('../packages/rp/economy/fleeca-ui-binding');
  const f=await fixture(t),h=f.make();await b.prepareCashMoveIntents(f.c);await b.prepareTransferIntents(f.c);
  const policy=f.config.getPolicy();
  await applyCash(f.c,{...f.z,operationKey:'fixture:cash:bob',source:'fixture:credit',delta:'100'});
  for(const p of [f.a,f.z]){
    await b.openWithCard(f.c,policy,{...p,branchId:'fixture-branch',operationKey:'bank:open:'+p.owner,...b.quoteOpening(policy,'standard')});
    await b.moveCash(f.c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'20'});
  }
  const cash={...f.a,accountNumber:'1',operationKey:'bank:cash:dual',kind:'withdraw',amount:'5',fee:'0',tariff:'standard',
    openingOperationKey:'bank:open:alice',openingPolicyVersion:'fixture-v1',initialFee:'10',policyVersion:'fixture-cash',
    entitlementProofId:'fixture-current',siteId:'fixture-branch',siteKind:'branch',maxAmount:'30',limitBasis:'single-operation'};
  const lost={tx:async fn=>{await f.c.tx(fn);throw Error('lost reservation response');}};
  assert.equal((await b.settleCashMoveIntent(lost,cash,()=>true)).code,'unknown');
  const transfer={...f.a,senderAccountNumber:'1',recipientCharacterId:f.z.characterId,recipientAccountNumber:'2',
    operationKey:'bank:transfer:dual',amount:'3',fee:'1'};
  assert.equal((await b.reserveTransferIntent(f.c,transfer,()=>true)).code,'reserved');
  const focus={},events=[],ui=createFleecaUiBinding({host:h,player:f.p,siteId:'fixture-branch',focusLease:focus,getFocusLease:()=>focus,
    emit:(...a)=>events.push(a),uiAccepted:true});
  const g=ui.open();assert.equal(await ui.ready(g),true);
  const view=()=>JSON.parse(events.at(-1)[2]);
  const choices=ui.pendingOperations();assert.deepEqual(choices.map(x=>x.operation),['withdraw','transfer']);
  assert.equal(view().operation,'withdraw');assert.equal(ui.selectPending('0'.repeat(32),choices[1].token),false);
  assert.equal(ui.selectPending(g,choices[1].token),true);assert.equal(view().operation,undefined);
  assert.equal(await ui.command(g,'recover',view().revision),true);assert.equal(view().kind,'unknown');
  assert.equal(ui.selectPending(g,choices[0].token),true);assert.equal(view().operation,'withdraw');
  assert.equal(await ui.command(g,'recover',view().revision),true);assert.equal(view().kind,'unknown');
  assert.equal((await b.readAccount(f.c,f.a)).balance,'20');
  assert.ok(!JSON.stringify(events).includes(cash.operationKey));assert.ok(!JSON.stringify(events).includes(transfer.operationKey));
});

test('A2 exact observed receipt survives later incoming transfers displacing it from first page',async t=>{
 const {createFleecaUiBinding}=require('../packages/rp/economy/fleeca-ui-binding');
 const f=await fixture(t),h=f.make(),policy=f.config.getPolicy();
 await b.prepareTransfers(f.c);await applyCash(f.c,{...f.z,operationKey:'fixture:cash:bob',source:'fixture:credit',delta:'100'});
 for(const p of [f.a,f.z]){
  await b.openWithCard(f.c,policy,{...p,branchId:'fixture-branch',operationKey:'bank:open:'+p.owner,...b.quoteOpening(policy,'standard')});
  await b.moveCash(f.c,{...p,operationKey:'bank:cash:'+p.owner,kind:'deposit',amount:'50'});
 }
 const key='bank:transfer:original-observed';
 assert.equal((await b.transfer(f.c,{...f.a,operationKey:key,recipientCharacterId:f.z.characterId,recipientAccountNumber:'2',amount:'10',fee:'2'})).code,'applied');
 const focus={},events=[],ui=createFleecaUiBinding({host:h,player:f.p,siteId:'fixture-branch',focusLease:focus,getFocusLease:()=>focus,emit:(...a)=>events.push(a),uiAccepted:true});
 const g=ui.open();assert.ok(g);assert.equal(await ui.ready(g),true);
 const choices=ui.history();assert.equal(choices.length,1);assert.ok(!JSON.stringify(choices).includes(key));
 for(let i=0;i<25;i++)assert.equal((await b.transfer(f.c,{...f.z,operationKey:'bank:transfer:later-'+i,recipientCharacterId:f.a.characterId,recipientAccountNumber:'1',amount:'1',fee:'0'})).code,'applied');
 assert.equal(await ui.selectReceipt(g,choices[0].token),true);
 const view=JSON.parse(events.at(-1)[2]);
 assert.equal(view.kind,'receipt');assert.equal(view.amount,'10');assert.equal(view.fee,'2');assert.equal(view.balance,null);assert.equal(view.payable,false);
 assert.equal(await ui.selectReceipt(g,choices[0].token),false);
 assert.equal((await b.readAccount(f.c,f.a)).balance,'63');
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_bank_transfers')).rows[0].n,26);
});
