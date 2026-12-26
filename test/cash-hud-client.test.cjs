'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/cash-hud-client');
const NS='regal:cash:',selected=(id='1',enabled=true)=>JSON.stringify({status:'selected',characterId:id,...(enabled?{cashHud:true}:{})});
function setup(){
 let now=100000,show=true,fail=false;
 const handlers=new Map(),out=[];
 const mp={events:{add(n,f){handlers.set(n,f);},callRemote(...a){out.push(a);if(fail)throw Error('transport');}}};
 const cash=install(mp,{now:()=>now,available:()=>show});
 return {cash,out,advance:ms=>now+=ms,show:v=>show=v,fail:v=>fail=v,emit:(n,...a)=>handlers.get(n)?.(...a),select:(id,enabled)=>handlers.get('regal:characters:state')(selected(id,enabled)),reply:(key,value)=>handlers.get(NS+'result')(key,JSON.stringify(value)),key:()=>out.at(-1)?.[1]};
}
test('only explicit selected capability and ready HUD sample, canonical correlation and confirmed zero',()=>{
 const s=setup();s.cash.sample();s.select('1',false);s.cash.sample();assert.equal(s.out.length,0);
 s.select('1',true);s.show(false);assert.equal(s.cash.sample(),undefined);assert.equal(s.out.length,0);
 s.show(true);assert.equal(s.cash.sample(),undefined);assert.equal(s.out.length,1);const key=s.key();assert.match(key,/^[a-zA-Z0-9_.:-]{1,64}$/);
 s.reply('foreign',{kind:'balance',amount:'99'});assert.equal(s.cash.sample(),undefined);
 s.reply(key,{kind:'balance',amount:'0'});assert.equal(s.cash.sample(),'0');
 for(let i=0;i<100;i++)s.cash.sample();assert.equal(s.out.length,1);
 s.advance(6000);assert.equal(s.cash.sample(),'0');assert.equal(s.out.length,2);
 s.reply(s.key(),{kind:'balance',amount:'9007199254740991'});assert.equal(s.cash.sample(),'9007199254740991');
});
test('suspension, pause, failure and selection invalidate old values; no duplicate generation on repeated state',()=>{
 const s=setup();s.select('1');s.cash.sample();const old=s.key();
 s.show(false);s.reply(old,{kind:'balance',amount:'100'});s.show(true);assert.equal(s.cash.sample(),undefined);assert.equal(s.out.length,1);
 s.advance(6000);s.cash.sample();const second=s.key();s.select('1');s.reply(second,{kind:'balance',amount:'20'});assert.equal(s.cash.sample(),'20');
 s.cash.suspend();assert.equal(s.cash.sample(),undefined);
 s.advance(6000);s.cash.sample();const third=s.key();s.emit('regal:auth:open');s.reply(third,{kind:'balance',amount:'999'});assert.equal(s.cash.sample(),undefined);
 s.select('2');s.advance(6000);s.cash.sample();assert.notEqual(s.key(),third);s.reply(third,{kind:'balance',amount:'999'});assert.equal(s.cash.sample(),undefined);
 s.reply(s.key(),{kind:'unavailable'});assert.equal(s.cash.sample(),undefined);
});
test('strict DTO rejects malformed data, timeout and retries slow to one per minute until recovery',()=>{
 const s=setup();s.select('1');s.cash.sample();s.reply(s.key(),{kind:'balance',amount:'123',owner:'leak'});assert.equal(s.cash.sample(),undefined);
 s.advance(12000);s.cash.sample();const stale=s.key();s.advance(8000);assert.equal(s.cash.sample(),undefined);s.reply(stale,{kind:'balance',amount:'2'});
 s.advance(24000);s.cash.sample();s.reply(s.key(),{kind:'balance',amount:'9007199254740992'});assert.equal(s.cash.sample(),undefined);
 s.advance(59999);s.cash.sample();assert.equal(s.out.length,3);
 s.advance(1);s.cash.sample();assert.equal(s.out.length,4);
 s.reply(s.key(),{kind:'balance',amount:'10'});assert.equal(s.cash.sample(),'10');
 s.emit('regal:characters:open');s.select('1');s.advance(6000);s.cash.sample();assert.equal(s.out.length,5);s.reply(s.key(),{kind:'balance',amount:'10'});assert.equal(s.cash.sample(),'10');
 s.advance(12000);assert.equal(s.cash.sample(),undefined);
});
test('transport throw or malformed correlated result invalidates only that request; no retry per frame',()=>{
 const s=setup();s.select('1');s.fail(true);s.cash.sample();assert.equal(s.out.length,1);
 for(let i=0;i<100;i++)s.cash.sample();assert.equal(s.out.length,1);
 s.fail(false);s.advance(12000);s.cash.sample();const id=s.key();s.emit(NS+'result',id,'{');assert.equal(s.cash.sample(),undefined);
 s.advance(24000);s.cash.sample();const third=s.key();s.reply(third,{kind:'balance',amount:'7'});
 assert.equal(s.cash.sample(),'7');s.advance(6000);s.cash.sample();
 s.reply(s.key(),{kind:'balance',amount:'01'});assert.equal(s.cash.sample(),undefined);
});
test('documented CLIENT native health/death works without server-only health property and fails closed',()=>{
 const {nativeGate}=install;
 const p={getHealth:()=>200,isDead:()=>false},mp={players:{local:p},gui:{cursor:{visible:false}},game:{ui:{isPauseMenuActive:()=>false}}};
 assert.equal(p.health,undefined);
 assert.equal(nativeGate(mp),'ready');
 p.getHealth=()=>0;assert.equal(nativeGate(mp),'native-dead');
 p.getHealth=()=>200;p.isDead=()=>true;assert.equal(nativeGate(mp),'native-dead');
 p.isDead=()=>false;mp.gui.cursor.visible=true;assert.equal(nativeGate(mp),'native-cursor');
 mp.gui.cursor.visible=false;mp.game.ui.isPauseMenuActive=()=>true;assert.equal(nativeGate(mp),'native-pause');
 mp.game.ui.isPauseMenuActive=()=>false;p.getHealth=()=>{throw Error('secret');};assert.equal(nativeGate(mp),'native-health-unavailable');
 delete p.getHealth;p.health=100;assert.equal(nativeGate(mp),'native-health-unavailable');
});
test('native gate reason and reply diagnostics are bounded and contain no amount, raw request or identity',()=>{
 let now=100000,visible='native-health-unavailable';const handlers=new Map(),sent=[],logs=[];
 const mp={events:{add:(n,f)=>handlers.set(n,f),callRemote:(...a)=>sent.push(a)},console:{logInfo:m=>logs.push(m)}};
 const cash=install(mp,{now:()=>now,available:()=>visible});
 handlers.get('regal:characters:state')(selected('123456'));
 for(let i=0;i<100;i++)cash.sample();
 assert.deepEqual(logs,['[Regal cash HUD] capability-selected','[Regal cash HUD] native-health-unavailable']);assert.equal(sent.length,0);
 visible='ready';cash.sample();const key=sent[0][1];
 handlers.get(NS+'result')(key,JSON.stringify({kind:'balance',amount:'987654321'}));
 assert.equal(cash.sample(),'987654321');assert.ok(logs.includes('[Regal cash HUD] confirmed'));
 assert.equal(logs.some(m=>m.includes('123456')||m.includes('987654321')||m.includes(key)),false);
});
