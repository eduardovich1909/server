'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash'),{preparePurchase,purchase}=require('../packages/rp/vehicles/purchase');
const {install}=require('../packages/rp/economy/cash-snapshot');
const NS='regal:cash:',root=path.join(__dirname,'../packages/rp');
const env={REGAL_CASH_HUD_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal_test'};
const config={bind:'127.0.0.1',announce:false,port:22005};
function bus(){
 const events=new Map(),output=[],contexts=new Map();let now=100000;
 const mp={events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(){}},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:()=>101};
 const player=(owner,id)=>{const p={id:contexts.size+1,rgscId:owner,dimension:0,spawn(){},outputChatBox(){},call(n,args){output.push([p,n,...args]);}};if(id)contexts.set(p,Object.freeze({owner,characterId:id}));return p;};
 return {mp,events,output,contexts,player,now:()=>now,advance:ms=>now+=ms,fire:async(p,n,...a)=>{for(const fn of events.get(n)||[])await fn(p,...a);}};
}
const result=(b,p)=>b.output.filter(a=>a[0]===p&&a[1]===NS+'result').map(a=>[a[2],JSON.parse(a[3])]);
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};
 await migrate(c);const store=new Store(c);
 const a=(await store.create('alice','create-a','Анна','Север')).id,b=(await store.create('bob','create-b','Игорь','Савинов')).id;
 return {c,store,a,b};
}
function adapter(b,getStore,overrides={}){
 return install(b.mp,{env,config,getStore,getIdentity:p=>b.contexts.get(p),now:b.now,...overrides});
}
test('real boot installs only on explicit private non-QA profile without touching DB',()=>{
 for(const [e,conf,expected] of [[env,config,true],[{...env,REGAL_CASH_HUD_ENABLED:'0'},config,false],[{...env,REGAL_AUTH_ENABLED:'0'},config,false],[{...env,REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal'},config,false],[{...env,REGAL_TEST_DATABASE_URL:undefined,REGAL_QA_DATABASE_URL:'x'},config,false],[env,{...config,announce:true},false]]){
  const b=bus();
  vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp:b.mp,process:{env:e},console:{warn(){},error(){}},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
   if(k==='./characters/database')return {connect:()=>assert.fail('DB opened at boot')};
   return require(path.join(root,k));
  },setInterval:()=>1,clearInterval(){}});
  assert.equal(b.events.has(NS+'request'),expected);
 }
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_CASH_HUD_ENABLED,true);
});
test('cash snapshot uses actual SQL zero, confirmed credit and purchase; no client-supplied identity or mutation',async t=>{
 const {c,store,a,b:id}=await fixture(t),b=bus();let loads=0;adapter(b,async()=>{loads++;return store;});
 const p=b.player('alice',a),q=b.player('bob',id),wrong=b.player('bob',a),guest=b.player('guest');
 for(const args of [[],[1],[''],['a'.repeat(65)],['a','bob'],['a',id,'999']])await b.fire(p,NS+'request',...args);
 await b.fire(guest,NS+'request','guest');assert.equal(loads,0);
 await b.fire(p,NS+'request','first');assert.deepEqual(result(b,p),[['first',{kind:'balance',amount:'0'}]]);
 await b.fire(p,NS+'request','spam');assert.equal(result(b,p).length,1);
 await b.fire(q,NS+'request','bob');assert.deepEqual(result(b,q),[['bob',{kind:'balance',amount:'0'}]]);
 await b.fire(wrong,NS+'request','wrong');assert.deepEqual(result(b,wrong),[['wrong',{kind:'unavailable'}]]);
 await applyCash(c,{owner:'alice',characterId:a,operationKey:'job:earned',source:'job:payout',delta:'1000'});
 b.advance(5000);await b.fire(p,NS+'request','earned');assert.deepEqual(result(b,p).at(-1),['earned',{kind:'balance',amount:'1000'}]);
 await preparePurchase(c);await c.query("INSERT INTO regal_vehicle_offers VALUES('blista',100)");
 assert.equal((await purchase(c,{owner:'alice',characterId:a,orderKey:'purchase:fixture',model:'blista',expectedPrice:'100'})).code,'purchased');
 b.advance(5000);await b.fire(p,NS+'request','paid');assert.deepEqual(result(b,p).at(-1),['paid',{kind:'balance',amount:'900'}]);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,2);
 assert.equal(loads,1);
});
test('stable selected identity prevents ABA, pending read cannot leak after disconnect, reconnect is bounded',async t=>{
 const {c,store,a}=await fixture(t),b=bus(),p=b.player('alice',a);
 let release,started;const began=new Promise(r=>started=r),hold=new Promise(r=>release=r);
 const wrapped={connection:{...c,query:async(...args)=>{if(args[0].startsWith('SELECT COALESCE')){started();await hold;}return c.query(...args);}}};
 adapter(b,()=>wrapped);
 const waiting=b.fire(p,NS+'request','stale');await began;
 b.contexts.set(p,Object.freeze({owner:'alice',characterId:a}));
 await b.fire(p,NS+'request','duplicate');await b.fire(p,'playerQuit');
 const q=b.player('alice',a);await b.fire(q,NS+'request','reconnect-busy');assert.equal(result(b,q).length,0);
 release();await waiting;assert.equal(result(b,p).length,0);
 await b.fire(p,NS+'request','retired');assert.equal(result(b,p).length,0);
 await b.fire(q,NS+'request','reconnect');assert.deepEqual(result(b,q),[['reconnect',{kind:'balance',amount:'0'}]]);
});
test('global pending bound, shared prepare failure is sanitized and later retry works',async t=>{
 const {store,a}=await fixture(t),b=bus();let release,loads=0;
 const gate=new Promise(r=>release=r);adapter(b,async()=>{loads++;if(loads===1){await gate;throw Error('SECRET');}return store;});
 const players=Array.from({length:5},(_,i)=>b.player('alice',String(i+1)));
 const pending=players.map((p,i)=>b.fire(p,NS+'request','r'+i));
 release();await Promise.all(pending);assert.equal(loads,1);
 assert.equal(players.flatMap(p=>result(b,p)).length,4);
 assert.ok(players.slice(0,4).every(p=>result(b,p)[0][1].kind==='unavailable'));
 assert.equal(result(b,players[4]).length,0);
 b.advance(5000);const p=b.player('alice',a);await b.fire(p,NS+'request','retry');assert.deepEqual(result(b,p),[['retry',{kind:'balance',amount:'0'}]]);
});
test('actual character selection issues a stable frozen identity; new session with same character is distinct',async t=>{
 const {store,a}=await fixture(t),b=bus(),p=b.player('alice');
 const flow=require('../packages/rp/characters/session').install(b.mp,()=>store,()=>{},b.now,()=> 'alice');
 install(b.mp,{env,config,getStore:()=>store,getIdentity:flow.selectedIdentity,now:b.now});
 flow.ready(p);await b.fire(p,NS+'request','before');assert.deepEqual(result(b,p),[]);
 await b.fire(p,'regal:characters:select','select',a);
 const identity=flow.selectedIdentity(p);assert.ok(Object.isFrozen(identity));assert.equal(flow.selectedIdentity(p),identity);
 assert.deepEqual(identity,{owner:'alice',characterId:a});
 await b.fire(p,NS+'request','selected');assert.deepEqual(result(b,p),[['selected',{kind:'balance',amount:'0'}]]);
 await b.fire(p,'playerQuit');assert.equal(flow.selectedIdentity(p),null);
 const q=b.player('alice');flow.ready(q);await b.fire(q,'regal:characters:select','again',a);
 assert.notEqual(flow.selectedIdentity(q),identity);assert.deepEqual(flow.selectedIdentity(q),identity);
 await b.fire(q,NS+'request','again');assert.deepEqual(result(b,q),[['again',{kind:'balance',amount:'0'}]]);
});
test('late read is discarded; invalid balance and SQL exceptions are not a zero or raw error',async t=>{
 const {c,a}=await fixture(t),b=bus(),p=b.player('alice',a);let mode='late';
 adapter(b,()=>({connection:{...c,query:async(...args)=>{
  if(args[0].startsWith('SELECT COALESCE')){
   if(mode==='late'){b.advance(8000);return {rows:[{amount:'1'}]};}
   if(mode==='invalid')return {rows:[{amount:'9007199254740992'}]};
   if(mode==='error')throw Error('SECRET');
   return {rows:[{amount:'9007199254740991'}]};
  }
  return c.query(...args);
 }}}));
 await b.fire(p,NS+'request','late');assert.deepEqual(result(b,p),[]);
 mode='invalid';await b.fire(p,NS+'request','invalid');assert.deepEqual(result(b,p).at(-1),['invalid',{kind:'unavailable'}]);
 mode='error';b.advance(5000);await b.fire(p,NS+'request','error');assert.deepEqual(result(b,p).at(-1),['error',{kind:'unavailable'}]);
 mode='max';b.advance(5000);await b.fire(p,NS+'request','max');assert.deepEqual(result(b,p).at(-1),['max',{kind:'balance',amount:'9007199254740991'}]);
});
test('actual authenticated boot, generated native HUD and CEF display real balance',async t=>{
 const {c,store,a}=await fixture(t);
 await preparePurchase(c);await applyCash(c,{owner:'alice',characterId:a,operationKey:'job:earned',source:'job:payout',delta:'1000'});
 await c.query("INSERT INTO regal_vehicle_offers VALUES('blista',100)");
 async function connect(enabled){
  const b=bus(),p=b.player('6062');p.health=100;p.position={x:0,y:0,z:30};p.vehicle=null;p.isTypingInTextChat=false;
  const handlers=new Map(),remote=[],browsers=[],timers=new Map();let seq=0,paused=false;
  const emit=(n,...args)=>{for(const cb of handlers.get(n)||[])cb(...args);};
  class Clock extends Date{static now(){return b.now();}}
  const original=p.call.bind(p);p.call=(n,args)=>{original(n,args);emit(n,...args);};
  vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp:b.mp,process:{env:{...env,REGAL_CASH_HUD_ENABLED:enabled?'1':'0'}},Date:Clock,console:{warn(){},error(){}},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(config)};if(k==='path')return path;
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   if(k==='./accounts/store')return {loader:()=>async()=>({login:async()=> 'alice'})};
   const real=require(path.join(root,k));
   if(k==='./economy/cash-snapshot')return {...real,install:(m,o)=>real.install(m,{...o,now:b.now})};
   return real;
  },setInterval:()=>1,clearInterval(){}});
  // Real client and server Player contracts differ: health is a server
  // property; the RAGE client local entity exposes getHealth/isDead.
  const local={position:p.position,dimension:p.dimension,vehicle:null,isTypingInTextChat:false,getHealth:()=>200,isDead:()=>false};
  assert.equal(local.health,undefined);
  const native={players:{local},events:{add(n,f){handlers.set(n,[...(handlers.get(n)||[]),f]);},callRemote(...args){remote.push(args);}},
   gui:{cursor:{visible:false,show(_,v){this.visible=v;}},chat:{push(){}}},game:{ui:{isPauseMenuActive:()=>paused}},
   browsers:{new(url){const cef={},nodes={};if(url.includes('/hud/'))vm.runInNewContext(fs.readFileSync(path.join(root,'../../client_packages/regal/hud/app.js'),'utf8'),{document:{getElementById:id=>nodes[id]??={hidden:true,textContent:'',value:0,dataset:{},style:{},setAttribute(){}}},mp:{events:{add:(n,f)=>cef[n]=f}}});const browser={url,nodes,calls:[],destroy(){this.destroyed=true;},call(...args){this.calls.push(args);cef[args[0]]?.(...args.slice(1));}};browsers.push(browser);return browser;}},keys:{bind(){}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'../../client_packages/index.js'),'utf8'),{mp:native,Date:Clock,setTimeout:()=>++seq,clearTimeout(){},setInterval(fn){timers.set(++seq,fn);return seq;},clearInterval(i){timers.delete(i);}});
  const drain=async()=>{while(remote.length){const [n,...args]=remote.shift();await b.fire(p,n,...args);}};
  const tick=async(ms=100)=>{b.advance(ms);emit('render');for(const fn of timers.values())fn();await drain();};
  await b.fire(p,'playerReady');await b.fire(p,'regal:auth:submit','login','fixture','fixture-pass-123');
  emit('regal:ui:ready');await drain();await b.fire(p,'regal:characters:select','select',a);
  const state=JSON.parse(b.output.filter(x=>x[1]==='regal:characters:state').at(-1)[2]);assert.equal(state.cashHud,enabled?true:undefined);
  await tick();const hud=browsers.find(x=>x.url.includes('/hud/'));assert.ok(hud);
  assert.equal(b.output.filter(x=>x[1]===NS+'result').length,0);
  emit('browserDomReady',hud);await tick();await tick();
  return {b,p,emit,tick,remote,hud,pause:v=>paused=v,cash:()=>JSON.parse(hud.calls.filter(x=>x[0]==='regal:hud:context').at(-1)[1]).cash};
 }
 const f=await connect(true);assert.equal(f.cash(),'1000');assert.equal(f.hud.nodes['cash-value'].textContent,'$ 1\u202f000');
 assert.equal((await purchase(c,{owner:'alice',characterId:a,orderKey:'purchase:native-fixture',model:'blista',expectedPrice:'100'})).code,'purchased');
 await f.tick(6000);await f.tick();assert.equal(f.cash(),'900');assert.equal(f.hud.nodes['cash-value'].textContent,'$ 900');
 f.pause(true);await f.tick(6000);assert.equal(f.cash(),undefined);assert.equal(f.hud.nodes['cash-row'].hidden,true);
 const count=f.b.output.filter(x=>x[1]===NS+'result').length;await f.tick(6000);assert.equal(f.b.output.filter(x=>x[1]===NS+'result').length,count);
 f.pause(false);await f.tick();await f.tick();assert.equal(f.cash(),'900');assert.equal(f.hud.nodes['cash-value'].textContent,'$ 900');
 f.emit('browserLoadingFailed',f.hud);assert.equal(f.hud.destroyed,true);await f.b.fire(f.p,'playerQuit');
 const q=await connect(true);assert.equal(q.cash(),'900');
 const off=await connect(false);await off.tick(60000);assert.equal(off.cash(),undefined);assert.equal(off.hud.nodes['cash-row'].hidden,true);assert.equal(off.b.output.filter(x=>x[1]===NS+'result').length,0);
});

const qaEnv={REGAL_AUTH_ENABLED:'1',REGAL_QA_CASH_HUD_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',
 REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'a'.repeat(40),
 REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)};
const qaConfig={...config,port:22105};
test('dedicated QA cash HUD requires exact explicit isolated proof, not an ordinary flag',()=>{
 const {enabled}=require('../packages/rp/economy/cash-snapshot');
 assert.equal(enabled(qaEnv,qaConfig),true);
 for(const patch of [{REGAL_QA_CASH_HUD_ENABLED:'0',REGAL_CASH_HUD_ENABLED:'1'},{REGAL_QA_BUILD_SHA:undefined},
  {REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},{REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL},{REGAL_AUTH_ENABLED:'0'},
  {REGAL_QA_DATABASE_URL:env.REGAL_TEST_DATABASE_URL}])assert.equal(enabled({...qaEnv,...patch},qaConfig),false);
 assert.equal(enabled(qaEnv,config),false);
});
test('QA selected capability and real scoped cash read allow only approved account, discard revoked read',async t=>{
 const {c,store}=await fixture(t),b=bus();
 const a=(await store.create('account:7','qa-a','Анна','Море')).id;
 const other=(await store.create('account:8','qa-b','Игорь','Море')).id;
 await require('../packages/rp/economy/cash').prepareCash(c);
 await applyCash(c,{owner:'account:7',characterId:a,operationKey:'qa:actual-receipt',source:'job:payout',delta:'91'});
 const {options}=require('../packages/rp/qa/features'),policy=options(qaEnv,qaConfig,'cash');
 let loads=0,revoke=false,p;
 const flow=require('../packages/rp/characters/session').install(b.mp,()=>store,()=>{},b.now,x=>x.rgscId,
  {cashHudAvailable:player=>policy.allows(flow.selectedIdentity(player)?.owner)});
 assert.equal(install(b.mp,{env:qaEnv,config:qaConfig,getStore:()=>{loads++;return {connection:{...c,query:async(...args)=>{
  const rows=await c.query(...args);if(revoke&&args[0].startsWith('SELECT COALESCE'))await b.fire(p,'playerQuit');return rows;
 }}}},getIdentity:flow.selectedIdentity,now:b.now}),true);
 p=b.player('account:7');const q=b.player('account:8');
 for(const [actor,id] of [[p,a],[q,other]]){
  flow.ready(actor);await b.fire(actor,'regal:characters:select','selected',id);
  const selected=JSON.parse(b.output.filter(x=>x[0]===actor&&x[1]==='regal:characters:state').at(-1)[2]);
  assert.equal(selected.cashHud,actor===p?true:undefined);
 }
 await b.fire(q,NS+'request','unlisted');assert.equal(loads,0);assert.deepEqual(result(b,q),[]);
 await b.fire(p,NS+'request','allowed');assert.deepEqual(result(b,p),[['allowed',{kind:'balance',amount:'91'}]]);
 b.advance(5000);revoke=true;await b.fire(p,NS+'request','revoked');
 assert.deepEqual(result(b,p),[['allowed',{kind:'balance',amount:'91'}]]);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
});
