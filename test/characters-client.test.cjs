'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const src=()=>fs.readFileSync(path.join(__dirname,'../client_src/index.js'),'utf8');
function setup(initial=false) {
  const handlers={},remote=[],calls=[],cursor=[],urls=[],pages=[],messages=[],chat=[];let destroyed=0,visible=initial;
  const mp={events:{add:(name,fn)=>(handlers[name]??=[]).push(fn),callRemote:(...a)=>remote.push(a)},browsers:{new:url=>{urls.push(url);const b={call:(...a)=>calls.push(a),destroy:()=>destroyed++};pages.push(b);return b;}},gui:{cursor:{get visible(){return visible;},show:(...a)=>{cursor.push(a);visible=a[1];}},chat:{push:s=>messages.push(s),activate:v=>chat.push(['activate',v]),show:v=>chat.push(['show',v])}}};
  vm.runInNewContext(src(),{mp,console,setTimeout,clearTimeout,require:key=>key==='./regal/construction-office-client.js'?()=>({suspendPresentation(){},resumePresentation(){}}):()=>{}});
  return {fire:(name,...args)=>{for(const f of handlers[name]||[])if(typeof f==='function')f(...args);},remote,calls,cursor,urls,pages,messages,chat,dead:()=>destroyed,get browser(){return pages.at(-1);}};
}
const P='regal:characters:',U='regal:ui:';
test('no UI before DB open, one modal and one list per CEF ready',()=>{
 const a=setup();a.fire(U+'ready');assert.deepEqual(a.urls,[]);assert.deepEqual(a.remote,[]);
 a.fire(P+'open');a.fire(P+'open');a.fire(U+'ready');a.fire(U+'ready');assert.equal(a.urls.length,1);assert.deepEqual(a.remote,[[P+'list']]);assert.deepEqual(a.cursor,[[true,true]]);
});
test('bridge forwards only explicit intentions, state via browser.call and closes after acknowledgement',()=>{
 const a=setup();a.fire(P+'open');a.fire(U+'ready');a.fire(U+'create','op1','Ivan','Petrov');a.fire(U+'select','op2','abc');
 assert.deepEqual(a.remote,[[P+'list'],[P+'create','op1','Ivan','Petrov'],[P+'select','op2','abc']]);
 const ready=JSON.stringify({status:'ready',characters:[]});a.fire(P+'state',ready);assert.deepEqual(a.calls,[[U+'state',ready]]);assert.equal(a.dead(),0);
 a.fire(P+'state',JSON.stringify({status:'selected',requestId:'op2',characterId:'abc',characters:[]}));assert.equal(a.dead(),1);assert.deepEqual(a.cursor,[[true,true],[false,false]]);a.fire(U+'list');assert.equal(a.remote.length,3);
});
test('failed browser releases controls, ignores other browsers and allows reopening',()=>{
 const a=setup();a.fire(P+'open');a.fire('browserLoadingFailed',{});assert.equal(a.dead(),0);a.fire('browserLoadingFailed',a.browser);assert.equal(a.dead(),1);a.fire(P+'open');a.fire(U+'ready');assert.equal(a.urls.length,2);
});
test('already-owned cursor is not taken over',()=>{
 const a=setup(true);a.fire(P+'open');a.fire(U+'ready');a.fire(P+'state',JSON.stringify({status:'selected',characters:[]}));assert.deepEqual(a.cursor,[]);
});

test('client-ready handshake does not open a modal and is sent only once',()=>{const a=setup();a.fire('playerReady');a.fire('playerReady');assert.deepEqual(a.remote,[[P+'hello']]);assert.deepEqual(a.urls,[]);});

test('failed state delivery after roster ready releases exact modal and restores focus on render; later open works',()=>{
 const a=setup();a.fire(P+'open');a.fire(U+'ready');const old=a.browser;
 old.call=()=>{throw Error('native browser gone');};
 assert.doesNotThrow(()=>a.fire(P+'state',JSON.stringify({status:'ready',characters:[]})));
 assert.equal(a.dead(),1);assert.deepEqual(a.cursor,[[true,true],[false,false]]);
 a.fire('render');assert.deepEqual(a.chat.slice(-2),[['show',true],['activate',true]]);
 assert.equal(a.messages.length,1);
 a.fire(U+'select','late','12');assert.deepEqual(a.remote,[[P+'list']]);
 a.fire(P+'open');a.fire(U+'ready');assert.equal(a.urls.length,2);
 a.fire('browserLoadingFailed',old);assert.equal(a.dead(),1);
 a.fire(P+'state',JSON.stringify({status:'ready',characters:[]}));assert.equal(a.calls.length,1);
});
test('a stale CEF delivery failure cannot close a replacement opened during the native callback',()=>{
 const a=setup();a.fire(P+'open');a.fire(U+'ready');const old=a.browser;
 old.call=()=>{a.fire('browserLoadingFailed',old);a.fire(P+'open');a.fire(U+'ready');throw Error('old browser failed');};
 a.fire(P+'state',JSON.stringify({status:'ready',characters:[]}));
 assert.equal(a.dead(),1);assert.equal(a.urls.length,2);
 a.fire(P+'state',JSON.stringify({status:'ready',characters:[]}));assert.equal(a.calls.length,1);
 a.fire(P+'state',JSON.stringify({status:'selected',characterId:'12'}));
 a.fire('render');assert.equal(a.dead(),2);assert.deepEqual(a.chat.slice(-2),[['show',true],['activate',true]]);
});
