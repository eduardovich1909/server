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
test('strict DTO rejects malformed data, timeout and retries stop until new selection',()=>{
 const s=setup();s.select('1');s.cash.sample();s.reply(s.key(),{kind:'balance',amount:'123',owner:'leak'});assert.equal(s.cash.sample(),undefined);
 s.advance(12000);s.cash.sample();const stale=s.key();s.advance(8000);assert.equal(s.cash.sample(),undefined);s.reply(stale,{kind:'balance',amount:'2'});
 s.advance(24000);s.cash.sample();s.reply(s.key(),{kind:'balance',amount:'9007199254740992'});assert.equal(s.cash.sample(),undefined);
 s.advance(60000);s.cash.sample();assert.equal(s.out.length,3);
 s.emit('regal:characters:open');s.select('1');s.cash.sample();assert.equal(s.out.length,4);s.reply(s.key(),{kind:'balance',amount:'10'});assert.equal(s.cash.sample(),'10');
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
