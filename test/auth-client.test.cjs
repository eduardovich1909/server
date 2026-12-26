'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const A='regal:auth:',U='regal:authUi:';
function mount(visible=false){
 const h={},remote=[],calls=[],cursor=[],msg=[],timers=new Map();let n=0,dead=0;const b={call:(...a)=>calls.push(a),destroy:()=>dead++};
 const api={events:{add:(k,f)=>h[k]=f,callRemote:(...a)=>remote.push(a)},browsers:{new:()=>b},gui:{cursor:{visible,show:(...a)=>cursor.push(a)},chat:{push:s=>msg.push(s)}}};
 const box={module:{exports:{}},setTimeout:f=>(timers.set(++n,f),n),clearTimeout:k=>timers.delete(k)};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/regal/auth-client.js'),'utf8'),box);box.module.exports(api);
 return {fire:(k,...a)=>h[k](...a),remote,calls,cursor,msg,dead:()=>dead,b,expire:()=>[...timers.values()].forEach(f=>f())};
}
test('auth hello once; ignores submissions before trusted server open and CEF ready',()=>{
 const a=mount();a.fire('playerReady');a.fire('playerReady');assert.deepEqual(a.remote,[[A+'hello']]);a.fire(U+'submit','login','name','test-only-password');a.fire(A+'open');a.fire(A+'open');a.fire(U+'submit','login','name','test-only-password');assert.equal(a.remote.length,1);a.fire(U+'ready');a.fire(U+'submit','login','name','test-only-password');a.fire(U+'submit','login','name','test-only-password');assert.equal(a.remote.length,2);assert.deepEqual(a.remote[1],[A+'submit','login','name','test-only-password']);assert.equal(a.cursor.length,1);
});
test('does not pass through arbitrary state or echo credentials; closes when characters open',()=>{
 const a=mount();a.fire(A+'open');a.fire(U+'ready');a.fire(U+'submit','login','name','test-only-password');a.fire(A+'state',JSON.stringify({status:'error',code:'RATE',secret:'must-not-echo'}));assert.deepEqual(JSON.parse(a.calls.at(-1)[1]),{status:'error',code:'RATE'});a.fire('regal:characters:open');assert.equal(a.dead(),1);assert.deepEqual(a.cursor,[[true,true],[false,false]]);a.fire(U+'submit','login','name','test-only-password');assert.equal(a.remote.length,1);
});
test('confirmed auth closes own browser without releasing another cursor; timeout frees only acquired cursor',()=>{
 const a=mount(true);a.fire(A+'open');a.fire(A+'state','{"status":"authenticated"}');assert.deepEqual(a.cursor,[]);assert.equal(a.dead(),1);
 const b=mount();b.fire(A+'open');b.expire();assert.equal(b.dead(),1);assert.deepEqual(b.cursor,[[true,true],[false,false]]);
});

test('failed delivery of ready or error retires only the exact auth browser and releases acquired cursor',()=>{
 for(const mode of ['ready','error']){
  const a=mount();a.fire(A+'open');
  if(mode==='error'){a.fire(U+'ready');a.fire(U+'submit','login','name','test-only-password');}
  a.b.call=()=>{throw Error('native browser gone');};
  assert.doesNotThrow(()=>mode==='ready'?a.fire(U+'ready'):a.fire(A+'state','{"status":"error","code":"RATE"}'));
  assert.equal(a.dead(),1);assert.deepEqual(a.cursor,[[true,true],[false,false]]);assert.equal(a.msg.length,1);
  a.fire(U+'submit','login','name','test-only-password');assert.equal(a.remote.length,mode==='ready'?0:1);
 }
});
