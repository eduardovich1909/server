'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const install=require('../client_packages/regal/courier-client');
const ns='regal:courier:';
const pickup={x:1,y:2,z:3,dimension:0};
const destination={x:101,y:2,z:3,dimension:0};
const job={jobId:'a'.repeat(32),routeId:'fixture',reward:'250',destination};
function fixture(){
  let time=10000,modal=false,arrival=false;
  const events=new Map(),keys=new Map(),sent=[],blips=[];
  const player={nativeHealth:200,getHealth(){return this.nativeHealth;},isDead(){return this.nativeHealth<=0;},position:{...pickup},dimension:0,isTypingInTextChat:false};
  const mp={events:{add:(k,f)=>events.set(k,f),callRemote:(...a)=>sent.push(a)},keys:{bind:(k,_release,f)=>keys.set(k,f)},
    players:{local:player},gui:{cursor:{visible:false},chat:{}},game:{ui:{isPauseMenuActive:()=>false}},Vector3:function(x,y,z){Object.assign(this,{x,y,z});},
    blips:{new:(_sprite,position,options)=>{const b={position,options,handle:1,route:false,dead:false,setRoute(v){this.route=v;},destroy(){this.dead=true;}};blips.push(b);return b;}}};
  const sample=install(mp,()=>modal,()=>arrival,()=>false,()=>time);
  const event=(k,...args)=>events.get(k)?.(...args);
  const answer=(data,key=sent.at(-1)?.[1])=>event(ns+'result',key,JSON.stringify(data));
  return {sample,player,sent,blips,event,answer,press:()=>keys.get(0x45)?.(),modal:v=>modal=v,arrival:v=>arrival=v,advance:n=>time+=n};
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
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected'}));f.sample();
  f.answer({code:'active',job});f.player.position={...destination};f.advance(1200);f.press();
  assert.equal(f.sent.at(-1)[0],ns+'finish');assert.equal(f.sent.at(-1)[2],job.jobId);
  f.answer({code:'paid',receipt:{jobId:job.jobId,reward:'250',balanceAfter:'250'},pickup,reward:'250'});
  assert.deepEqual(f.sample(),{kind:'paid',reward:'250',near:false,route:false});
  f.advance(4001);assert.equal(f.sample().kind,'pickup');
  f.event('regal:characters:open');assert.equal(f.sample(),undefined);assert.equal(f.blips.every(b=>b.dead),true);
});
test('malformed response and unknown state do not show fictitious earnings; bounded retry recovers',()=>{
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected'}));f.sample();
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
  const f=fixture();f.event(ns+'available');f.event('regal:characters:state',JSON.stringify({status:'selected'}));f.sample();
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
