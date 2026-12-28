'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install,NS}=require('../packages/rp/economy/fleeca-npc-bridge');
const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
const bank=require('../packages/rp/economy/fleeca'),{applyCash}=require('../packages/rp/economy/cash');
const locations=[{id:'branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},{id:'atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
function fixture(db){
 const p={id:1,health:100,position:{x:0,y:0,z:0},dimension:0,vehicle:null},npc={id:2,position:{x:0,y:0,z:0},dimension:0},events=new Map(),out=[],focus=new Map();
 const pool=o=>({at:id=>id===o.id?o:null,exists:x=>x===o});
 let identity=Object.freeze({owner:'alice',characterId:'1'}),time={hour:10,minute:0},now=1000;
 p.call=(n,args)=>out.push([n,...args]);
 const mp={players:pool(p),peds:pool(npc),events:{add:(n,f)=>events.set(n,[...(events.get(n)||[]),f]),remove:(n,f)=>{const rest=(events.get(n)||[]).filter(x=>x!==f);if(rest.length)events.set(n,rest);else events.delete(n);}}};
 const config={env:{REGAL_FLEECA_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},
 config:{bind:'127.0.0.1',announce:false,port:22005},locations,db,nativeReadAccepted:true,uiAccepted:true,
 getSelectedIdentity:x=>x===p?identity:null,getBranchNpc:id=>id==='branch'?npc:null,readGameTime:()=>time,
 acquireFocus:x=>{if(focus.has(x))return null;const l={};focus.set(x,l);return l;},getFocusLease:x=>focus.get(x),
 releaseFocus:(x,l)=>{if(focus.get(x)===l)focus.delete(x);},now:()=>now};
 return {p,npc,mp,config,events,out,focus,time:v=>time=v,advance:(n=6000)=>now+=n,now:()=>now,identity:v=>identity=v,
 fire:async(n,...args)=>{let result;for(const fn of events.get(n)||[])result=await fn(p,...args);return result;}};
}
test('missing trusted acceptance/profiles register no E transport or old command',()=>{
 const f=fixture({query:()=>assert.fail('SQL')});
 for(const patch of [{nativeReadAccepted:false},{uiAccepted:false},{locations:[]},{acquireFocus:undefined},
 {env:{...f.config.env,REGAL_FLEECA_READ_ENABLED:'0'}}])assert.equal(install(f.mp,{...f.config,...patch}),null);
 assert.equal(f.events.size,0);
});
test('registered nonce-only NPC interact opens approved read-only binding, exact generation and native revocation',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 await migrate(c);await bank.prepareOpeningIntents(c);const store=new Store(c),a=await store.create('alice','a','Анна','Море');
 await applyCash(c,{owner:'alice',characterId:a.id,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture',fees:{standard:'10',premium:'20',luxury:'30'}});
 // Genuine existing paid receipt, created by fixture only, not the bridge.
 const quote=bank.quoteOpening(policy,'standard');
 assert.equal((await bank.openWithCard(c,policy,{branchId:'branch',owner:'alice',characterId:a.id,operationKey:'bank:open:'+ 'a'.repeat(32),tariff:'standard',policyVersion:quote.policyVersion,initialFee:quote.initialFee})).code,'opened');
 const f=fixture(c);f.identity(Object.freeze({owner:'alice',characterId:a.id}));
 const bridge=install(f.mp,f.config);t.after(()=>bridge.dispose());
 assert.equal(typeof f.events.get(NS+'interact')[0],'function');
 assert.equal(await f.fire(NS+'interact','foreign'),false);assert.deepEqual(f.out,[]);
 const nonce=n=>n.toString(16).padStart(32,'0');
 f.p.position.x=10;assert.equal(await f.fire(NS+'interact',nonce(1)),false);assert.deepEqual(f.out.at(-1),[NS+'refused',nonce(1)]);
 f.p.position.x=0;f.time({hour:13,minute:1});assert.equal(await f.fire(NS+'interact',nonce(2)),false);
 f.time({hour:10,minute:0});f.advance();assert.equal(await f.fire(NS+'interact',nonce(3)),true);
 const generation=f.out.at(-1)[2];assert.deepEqual(f.out.at(-1),[NS+'admitted',nonce(3),generation]);
 assert.equal(await f.fire(NS+'ready',nonce(3),'0'.repeat(32)),false);
 assert.equal(await f.fire(NS+'ready',nonce(3),generation),true);
 const view=JSON.parse(f.out.at(-1)[3]);assert.equal(view.payable,false);assert.equal(view.balance,'0');
 assert.equal(await f.fire(NS+'command',nonce(3),generation,'pay',view.revision),false);
 f.p.position.x=100;bridge.pulse();assert.deepEqual(f.out.at(-1),[NS+'invalidate',nonce(3),generation]);assert.equal(f.focus.size,0);
 assert.equal(await f.fire(NS+'ready',nonce(3),generation),false);
 f.p.position.x=0;f.advance();assert.equal(await f.fire(NS+'interact',nonce(4)),true);
 const next=f.out.at(-1)[2];assert.notEqual(next,generation);
 await f.fire('playerDeath');assert.deepEqual(f.out.at(-1),[NS+'invalidate',nonce(4),next]);assert.equal(f.focus.size,0);
 assert.equal(await f.fire(NS+'interact',nonce(5)),false);
 await f.fire('playerSpawn');f.advance();assert.equal(await f.fire(NS+'interact',nonce(6)),true);
 f.advance();f.advance();f.advance();bridge.pulse();assert.equal(f.focus.size,0);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,2);
});

test('real Fleeca A2 renderer repeat recovery and immediate refresh pass through native owner and server rate gate',async t=>{
 const {createFleecaClientOwner}=require('../client_packages/regal/fleeca/native-client');
 const {readCash}=require('../packages/rp/economy/cash');
 const {runInNewContext}=require('node:vm'),{readFileSync}=require('node:fs');
 const db=new PGlite(),c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};t.after(()=>db.close());
 await migrate(c);await bank.prepareOpeningIntents(c);await bank.prepareCashMoveIntents(c);
 const a={owner:'alice',characterId:(await new Store(c).create('alice','a','Анна','Море')).id};
 await applyCash(c,{...a,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
 await bank.openWithCard(c,policy,{...a,branchId:'branch',operationKey:'bank:open:paid',...bank.quoteOpening(policy,'standard')});
 const request={...a,accountNumber:'1',operationKey:'bank:cash:rate-limit',kind:'deposit',amount:'20',fee:'0',tariff:'standard',
  openingOperationKey:'bank:open:paid',openingPolicyVersion:'fixture-v1',initialFee:'10',policyVersion:'fixture-cash',
  entitlementProofId:'fixture-current',siteId:'branch',siteKind:'branch',maxAmount:'30',limitBasis:'single-operation'};
 let release,reached,txCount=0;const waiting=new Promise(r=>{release=r;}),reserved=new Promise(r=>{reached=r;});
 const settling=bank.settleCashMoveIntent({tx:async fn=>{if(++txCount===2){reached();await waiting;}return c.tx(fn);}},request,()=>true);
 t.after(async()=>{release();await settling;});await reserved;
 const f=fixture(c);f.identity(Object.freeze(a));const bridge=install(f.mp,f.config);t.after(()=>bridge.dispose());assert.ok(bridge);
 const elements=new Map(),handlers=new Map(),requests=[],accepted=[],local={getHealth:()=>200,isDead:()=>false,vehicle:null,isTypingInTextChat:false};
 const $=id=>{if(!elements.has(id))elements.set(id,{textContent:'',disabled:false,hidden:true,style:{setProperty(){}},addEventListener(n,fn){this[n]=fn;}});return elements.get(id);};
 const cursor={visible:false,show(_,v){this.visible=v;}},selection={},availability={};let modal=null,opened,owner,generation,browser;
 const call=(name,...args)=>{requests.push([name,...args]);accepted.push(f.fire(name,...args));return true;};
 const flush=async()=>{while(accepted.length){const pending=accepted.splice(0);assert.ok((await Promise.all(pending)).every(v=>v===true),'server accepted every command');}};
 const mp={players:{local},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},browsers:{new(){
  browser={call(n,...args){handlers.get(n)?.(...args);},destroy(){this.destroyed=true;}};
  const cef={events:{add:(n,fn)=>handlers.set(n,fn)},trigger:(n,...args)=>{if(n.endsWith(':ready'))owner.ready(opened.lease,browser,...args);else owner.command(opened.lease,browser,...args);}};
  runInNewContext(readFileSync(require.resolve('../client_packages/regal/fleeca/app.js'),'utf8'),{document:{getElementById:$},innerWidth:1920,innerHeight:1080,addEventListener(){},window:{mp:cef},mp:cef});
  return browser;
 }}};
 owner=createFleecaClientOwner(mp,{clientUiAccepted:true,focusMenu:(n,v)=>{modal=v?n:null;},isMenuOpen:()=>modal!==null,ownsFocus:()=>modal==='fleeca',
  getSelectedGeneration:()=>selection,getAvailability:()=>availability,nextNonce:()=> '1'.repeat(32),requestAdmission:n=>call(NS+'interact',n),
  forwardReady:(...args)=>call(NS+'ready',...args),forwardCommand:(...args)=>call(NS+'command',...args),onRetire(){},now:f.now});t.after(()=>owner.dispose());
 const info=f.p.call;f.p.call=(name,args)=>{info(name,args);if(name===NS+'state')assert.equal(owner.deliver(opened.lease,browser,'regal:fleecaUI:state',args[1],args[2]),true);};
 const attempt=owner.interact(owner.interaction());await flush();generation=f.out.at(-1)[2];opened=owner.admit(attempt.nonce,generation);assert.ok(opened);
 assert.equal(owner.browserDomReady(browser),true);await flush();assert.equal($('title').textContent,'Результат неизвестен');assert.equal($('primary').disabled,false);
 $('primary').click();assert.equal($('primary').disabled,true);
 f.advance(1000);assert.equal(owner.pulse(),true);await flush();assert.equal($('primary').disabled,false);assert.equal($('title').textContent,'Результат неизвестен');
 release();assert.equal((await settling).code,'applied');
 // The next button is immediately available. On the old source, the next
 // click enters the bridge's literal 1-second limiter and is lost forever.
 $('primary').click();assert.equal($('primary').disabled,true);
 f.advance(999);assert.equal(owner.pulse(),true);assert.equal(requests.filter(x=>x[0]===NS+'command').length,1);
 f.advance(1);assert.equal(owner.pulse(),true);await flush();assert.equal($('title').textContent,'Пополнение выполнено');assert.equal($('primary').disabled,false);
 assert.equal($('amount').textContent,'$20');assert.equal($('balance').textContent,'Личный счёт · баланс —');
 $('primary').click();f.advance(1000);assert.equal(owner.pulse(),true);await flush();
 assert.equal($('balance').textContent,'Личный счёт · баланс $20');assert.equal($('primary').disabled,true);
 assert.equal(await readCash(c,a.owner,a.characterId),'70');assert.equal((await bank.readAccount(c,a)).balance,'20');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,3);
});
