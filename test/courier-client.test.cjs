'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const install=require('../client_packages/regal/courier-client');
const ns='regal:courier:';
const pickup={x:1,y:2,z:3,dimension:0};
const destination={x:101,y:2,z:3,dimension:0};
const job={jobId:'a'.repeat(32),routeId:'fixture',reward:'250',destination};
function fixture(){
  let time=10000,modal=false,arrival=false,remoteHook=()=>{};
  const events=new Map(),keys=new Map(),sent=[],blips=[];
  const player={nativeHealth:200,getHealth(){return this.nativeHealth;},isDead(){return this.nativeHealth<=0;},position:{...pickup},dimension:0,isTypingInTextChat:false};
  const mp={events:{add:(k,f)=>events.set(k,f),callRemote:(...a)=>{sent.push(a);remoteHook(...a);}},keys:{bind:(k,_release,f)=>keys.set(k,f)},
    players:{local:player},gui:{cursor:{visible:false},chat:{}},game:{ui:{isPauseMenuActive:()=>false}},Vector3:function(x,y,z){Object.assign(this,{x,y,z});},
    blips:{new:(_sprite,position,options)=>{const b={position,options,handle:1,route:false,dead:false,setRoute(v){this.route=v;},destroy(){this.dead=true;}};blips.push(b);return b;}}};
  const sample=install(mp,()=>modal,()=>arrival,()=>false,()=>time);
  const event=(k,...args)=>events.get(k)?.(...args);
  const answer=(data,key=sent.at(-1)?.[1])=>event(ns+'result',key,JSON.stringify(data));
  return {sample,player,sent,blips,event,answer,mp,remoteHook:fn=>remoteHook=fn,replaceLocal:()=>{mp.players.local={...mp.players.local};},restoreLocal:()=>{mp.players.local=player;},press:()=>keys.get(0x45)?.(),modal:v=>modal=v,arrival:v=>arrival=v,advance:n=>time+=n};
}
test('available plus selected gates sync; only a validated response draws a task and owned route',()=>{
  const f=fixture();f.event(ns+'available');assert.equal(f.sample(),undefined);assert.equal(f.sent.length,0);
  f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));
  f.sample();assert.equal(f.sent[0][0],ns+'sync');
  f.answer({code:'ready',pickup,reward:'250'},'wrong');
  assert.equal(f.sample(),undefined);assert.equal(f.blips.length,0);
  f.answer({code:'ready',pickup,reward:'250'});
  assert.deepEqual(f.sample(),{kind:'pickup',reward:'250',near:true,route:true});assert.equal(f.sample.canMarkPickup(pickup),true);assert.equal(f.sample.canMarkPickup({...pickup,x:pickup.x+1}),false);assert.equal(f.sample.canMarkPickup(),false);
  assert.equal(f.blips.length,1);assert.equal(f.blips[0].route,true);
  f.advance(1200);f.arrival(true);f.press();assert.equal(f.sent.length,1);assert.equal(f.sample().near,false);
  f.arrival(false);f.modal(true);f.press();assert.equal(f.sent.length,1);
  f.modal(false);f.press();assert.equal(f.sent.at(-1)[0],ns+'start');assert.equal(f.sent.at(-1).length,2);
  f.answer({code:'started',job});assert.equal(f.sample.canMarkPickup(pickup),false);
  assert.equal(f.blips[0].dead,true);
  assert.deepEqual(f.sample(),{kind:'delivery',reward:'250',near:false,route:true});
});
test('arrival, exactly confirmed payout, transient display, and reset release only owned markers',()=>{
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
  f.answer({code:'active',job});f.player.position={...destination};f.advance(1200);f.press();
  assert.equal(f.sent.at(-1)[0],ns+'finish');assert.equal(f.sent.at(-1)[2],job.jobId);
  f.answer({code:'paid',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'});
  assert.deepEqual(f.sample(),{kind:'paid',reward:'250',near:false,route:false});
  f.advance(4001);assert.equal(f.sample().kind,'pickup');
  f.event('regal:characters:open');assert.equal(f.sample(),undefined);assert.equal(f.blips.every(b=>b.dead),true);
});
test('malformed response and unknown state do not show fictitious earnings; bounded retry recovers',()=>{
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
  f.answer({code:'ready',pickup,reward:'1.2'});assert.equal(f.sample(),undefined);
  f.advance(5001);f.sample();assert.equal(f.sent.length,2);
  f.answer({code:'active',job});f.player.dimension=1;assert.equal(f.sample().route,false);
  f.event('regal:auth:open');assert.equal(f.sample(),undefined);
});
test('shared dispatcher mode leaves E binding to the entry point; arrival gets first choice',()=>{
  const keys=[],events=new Map(),sent=[];
  const player={nativeHealth:200,getHealth(){return this.nativeHealth;},isDead(){return this.nativeHealth<=0;},position:{...pickup},dimension:0,isTypingInTextChat:false};
  const mp={events:{add:(k,f)=>events.set(k,f),callRemote:(...a)=>sent.push(a)},keys:{bind:(...args)=>keys.push(args)},
    players:{local:player},gui:{cursor:{visible:false},chat:{}},game:{ui:{isPauseMenuActive:()=>false}}};
  const welcome=require('../client_packages/regal/welcome-client')(mp,()=>10000,false);
  const courier=install(mp,()=>false,welcome,()=>false,()=>10000,false);
  assert.equal(keys.length,0);
  events.get('regal:welcome:point')(JSON.stringify(pickup));
  assert.equal(welcome(),true);welcome.claim();assert.deepEqual(sent,[['regal:welcome:claim']]);
  courier.interact();assert.equal(sent.length,1);
});
test('outage backs off repeated sync and clears stale interaction after timeout',()=>{
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
  f.answer({code:'ready',pickup,reward:'250'});
  assert.equal(f.sample().near,true);
  f.advance(1200);f.press();assert.equal(f.sent.length,2);
  f.advance(8001);assert.equal(f.sample(),undefined);
  assert.equal(f.blips.every(b=>b.dead),true);
  f.press();assert.equal(f.sent.length,2);
  f.advance(1999);f.sample();assert.equal(f.sent.length,2);
  f.advance(1);f.sample();assert.equal(f.sent.length,3);
  assert.equal(f.sent.at(-1)[0],ns+'sync');
  f.answer({code:'unavailable'});
  f.advance(3000);f.sample();assert.equal(f.sent.length,3);
  f.advance(1000);f.sample();assert.equal(f.sent.length,4);
  f.answer({code:'ready',pickup,reward:'250'});
  f.advance(1200);assert.equal(f.sample().near,true);
  f.press();assert.equal(f.sent.length,5);
});

test('lost finish acknowledgement queries exact receipt read-only before showing payout or new route',()=>{
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
 f.answer({code:'active',job});f.player.position={...destination};f.advance(1200);f.press();
 assert.equal(f.sent.at(-1)[0],ns+'finish');
 f.advance(8001);assert.equal(f.sample(),undefined);
 f.advance(2000);f.sample();
 assert.equal(f.sent.at(-1)[0],ns+'recover');assert.equal(f.sent.at(-1)[2],job.jobId);
 f.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'});
 assert.deepEqual(f.sample(),{kind:'paid',reward:'250',near:false,route:false});
 f.advance(4000);assert.equal(f.sample().kind,'pickup');
 assert.equal(f.sent.filter(a=>a[0]===ns+'finish').length,1);
});

function loseFinish(){
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
 f.answer({code:'active',job});f.player.position={...destination};f.advance(1200);f.press();const old=f.sent.at(-1)[1];
 f.advance(8001);f.sample();f.advance(2000);f.sample();
 assert.equal(f.sent.at(-1)[0],ns+'recover');return {f,old};
}
test('unknown recovery never announces payout and fresh sync is read-only; late ACK ignored',()=>{
 const {f,old}=loseFinish(),receipt={jobId:job.jobId,reward:'250',balanceAfter:'250'};
 f.answer({code:'paid',receipt,pickup,reward:'250'},old);assert.equal(f.sample(),undefined);
 f.answer({code:'unknown'});assert.equal(f.sample(),undefined);
 f.advance(4000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');
 f.answer({code:'active',job});assert.equal(f.sample().kind,'delivery');
 assert.equal(f.sent.filter(a=>a[0]===ns+'finish').length,1);
});
test('receipt recovery accepts one exact historical notice without replacing newer active order',()=>{
 const {f}=loseFinish(),key=f.sent.at(-1)[1],newer={...job,jobId:'b'.repeat(32),destination:{...destination,x:200}};
 const response={code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},job:newer};
 f.answer(response);assert.equal(f.sample().kind,'paid');f.advance(4000);
 assert.equal(f.sample().kind,'delivery');f.answer(response,key);assert.equal(f.sample().kind,'delivery');
 assert.equal(f.sample.canMarkPickup(pickup),false);
});
test('receipt recovery expires, rejects mismatched receipt and old selected scope without repeating mutation',()=>{
 const {f}=loseFinish();
 f.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'251',balanceAfter:'251'},pickup,reward:'250'});
 assert.equal(f.sample(),undefined);
 f.advance(4000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'recover');const old=f.sent.at(-1)[1];
 f.advance(8000);f.sample();f.advance(8000);f.sample();
 const third=f.sent.at(-1)[1];assert.equal(f.sent.at(-1)[0],ns+'recover');
 f.advance(20000);f.sample();
 f.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'},third);
 assert.notEqual(f.sample()?.kind,'paid');
 f.advance(30000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');
 assert.equal(f.sent.filter(a=>a[0]===ns+'recover').length,3);
 const b=loseFinish().f,key=b.sent.at(-1)[1];
 b.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'2'}));
 b.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'},key);
 assert.equal(b.sample(),undefined);
 assert.equal(f.sent.filter(a=>a[0]===ns+'finish').length,1);
});

test('finish transport exception after actor replacement cannot start receipt recovery, even if old wrapper returns',()=>{
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
 f.answer({code:'active',job});f.player.position={...destination};f.advance(1200);
 f.remoteHook(name=>{if(name===ns+'finish'){f.replaceLocal();throw Error('ack lost');}});
 f.press();f.restoreLocal();f.advance(2000);f.sample();
 assert.equal(f.sent.at(-1)[0],ns+'sync');assert.equal(f.sent.filter(a=>a[0]===ns+'recover').length,0);
 assert.notEqual(f.sample()?.kind,'paid');
});
test('late recovered result from original actor cannot display after local wrapper replacement',()=>{
 const {f}=loseFinish(),key=f.sent.at(-1)[1];
 f.replaceLocal();
 f.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'},key);
 assert.equal(f.sample(),undefined);
 f.restoreLocal();f.advance(4000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');
 f.answer({code:'recovered',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'},key);
 assert.notEqual(f.sample()?.kind,'paid');
});

test('active idle refresh preserves same route, single inflight, clears unknown and does not race receipt recovery',()=>{
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();f.answer({code:'active',job});f.sample();
 const blip=f.blips.at(-1);
 f.advance(29999);f.sample();assert.equal(f.sent.length,1);
 f.advance(1);f.sample();assert.equal(f.sent.length,2);assert.equal(f.sent.at(-1)[0],ns+'sync');
 f.sample();assert.equal(f.sent.length,2);
 f.answer({code:'active',job});assert.equal(f.sample().kind,'delivery');assert.equal(f.blips.at(-1),blip);assert.equal(blip.dead,false);
 f.advance(30000);f.sample();f.answer({code:'unavailable'});assert.equal(f.sample(),undefined);assert.equal(blip.dead,true);
 f.advance(2000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');f.answer({code:'active',job});
 f.player.position={...destination};f.advance(1200);f.press();const finish=f.sent.at(-1)[1];
 f.advance(30000);f.sample();assert.equal(f.sent.at(-1)[1],finish);
 f.advance(2000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'recover');
 assert.equal(f.sent.filter(a=>a[0]===ns+'finish').length,1);
});

test('active idle refresh never applies old actor or selection reply after replacement or reopen',()=>{
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();f.answer({code:'active',job});f.sample();
 f.advance(30000);f.sample();const old=f.sent.at(-1)[1];f.replaceLocal();
 assert.equal(f.sample(),undefined);assert.ok(f.blips.every(x=>x.dead));
 f.answer({code:'active',job},old);assert.equal(f.sample(),undefined);
 f.advance(2000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');f.answer({code:'active',job});
 f.advance(30000);f.sample();const pending=f.sent.at(-1)[1];
 f.event('regal:characters:open');f.answer({code:'active',job},pending);assert.equal(f.sample(),undefined);
 f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();
 f.answer({code:'ready',pickup,reward:'250'});assert.equal(f.sample().kind,'pickup');
 f.advance(60000);const count=f.sent.length;f.sample();assert.equal(f.sent.length,count);
});

test('active refresh defers for menu and drops unconfirmed route on timeout before bounded read retry',()=>{
 const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();f.answer({code:'active',job});f.sample();
 f.modal(true);f.advance(30000);f.sample();assert.equal(f.sent.length,1);
 f.modal(false);f.sample();const key=f.sent.at(-1)[1];assert.equal(f.sent.length,2);
 f.advance(8000);assert.equal(f.sample(),undefined);assert.ok(f.blips.every(x=>x.dead));
 f.answer({code:'active',job},key);assert.equal(f.sample(),undefined);
 f.advance(1999);f.sample();assert.equal(f.sent.length,2);
 f.advance(1);f.sample();assert.equal(f.sent.length,3);assert.equal(f.sent.at(-1)[0],ns+'sync');
 f.answer({code:'ready',pickup,reward:'250'});assert.equal(f.sample().kind,'pickup');
});

test('pickup E and F3 require the current confirmed actor even without a render sample',()=>{
 for(const check of ['E','F3','near']){
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();f.answer({code:'ready',pickup,reward:'250'});f.sample();
  f.advance(1200);f.replaceLocal();
  if(check==='E')f.press();
  else if(check==='F3')assert.equal(f.sample.canMarkPickup(pickup),false);
  else assert.equal(f.sample.near(),false);
  assert.equal(f.sent.length,1);assert.ok(f.blips.every(b=>b.dead));
  f.restoreLocal();f.press();assert.equal(f.sent.length,1);
  f.advance(2000);f.sample();assert.equal(f.sent.at(-1)[0],ns+'sync');f.answer({code:'ready',pickup,reward:'250'});
  f.advance(1200);f.press();assert.equal(f.sent.at(-1)[0],ns+'start');
 }
});

test('actor replacement in native admission callback or dispatch lookup cannot emit stale E or F3 action',()=>{
 for(const boundary of ['health-E','health-F3','dispatch','selection']){
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected',characterId:'1'}));f.sample();f.answer({code:'ready',pickup,reward:'250'});f.sample();f.advance(1200);
  if(boundary==='dispatch'){
   const send=f.mp.events.callRemote;Object.defineProperty(f.mp.events,'callRemote',{get(){f.replaceLocal();return send;}});
  }else{
   f.player.getHealth=()=>{if(boundary==='selection')f.event('regal:characters:open');else f.replaceLocal();return 200;};
  }
  if(boundary==='health-F3')assert.equal(f.sample.canMarkPickup(pickup),false);else f.press();
  assert.equal(f.sent.length,1);assert.ok(f.blips.every(b=>b.dead));
 }
});
