'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
function fixture(visible=false){
 const h={},remote=[],browsers=[],cursor={visible,show(a){this.visible=a}};
 const mp={events:{add:(k,f)=>h[k]=f,callRemote:(...v)=>remote.push(v)},gui:{cursor,chat:{push(){}}},browsers:{new(){const b={calls:[],call(...v){this.calls.push(v)},destroy(){this.destroyed=true}};browsers.push(b);return b}}};
 const root='../client_packages/regal/';
 require(root+'appearance-client')(mp,require(root+'atelier-camera'),require(root+'atelier-preview'));
 return {h,remote,browsers,cursor};
}
test('style modal does not steal another cursor and waits for CEF readiness',()=>{
 const a=fixture(true);a.h['regal:style:open']('{}');assert.equal(a.browsers.length,0);assert.equal(a.cursor.visible,true);
 const b=fixture();b.h['regal:style:open']('{"rev":0}');const page=b.browsers[0];assert.equal(b.cursor.visible,true);assert.equal(page.calls.length,0);
 b.h['regal:styleUI:ready']();assert.deepEqual(page.calls,[['regal:styleUI:state','{"rev":0}']]);
 b.h['regal:styleUI:save'](1,'{}');assert.deepEqual(b.remote,[['regal:style:save',1,'{}']]);
 b.h['regal:style:close']('{}');assert.equal(page.destroyed,true);assert.equal(b.cursor.visible,false);
});
test('failed loading releases only owned cursor and cancels editor on server',()=>{
 const b=fixture();b.h['regal:style:open']('{"rev":0}');b.h.browserLoadingFailed(b.browsers[0]);
 assert.equal(b.cursor.visible,false);assert.deepEqual(b.remote,[['regal:style:cancel']]);
});
