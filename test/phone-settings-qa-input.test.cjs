'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createQaSettingsInput}=require('../client_packages/regal/phone/settings-qa-input');
function fixture(){
 let now=1000,live=true,armed,changes=[],released=0;
 const lease={},endpoint={},binding={pulse:()=>live,snapshot:()=>({id:1,seq:1,kind:'ready'}),change:(l,b,s,v)=>{changes.push([l,b,s,v]);return {status:'observed',brightness:v};},close:()=>true};
 const input=createQaSettingsInput({binding,lease,endpoint,current:()=>live,now:()=>now,arm:(req,confirm)=>{armed={req,confirm};return()=>{released++;};}});
 return {input,lease,endpoint,changes,get armed(){return armed;},get released(){return released;},tick:n=>now+=n,revoke:()=>live=false};
}
test('one immutable hint, explicit one-shot native confirm, no replacement or stale IDs',()=>{
 const f=fixture();assert.equal(f.input.hint(2,1,75),false);assert.equal(f.input.hint(1,2,75),false);assert.equal(f.input.hint(1,1,49),false);
 assert.equal(f.input.hint(1,1,75),true);assert.deepEqual(f.armed.req,{brightness:75,expiresMs:5000});assert.equal(f.changes.length,0);
 assert.equal(f.input.hint(1,1,80),false);assert.deepEqual(f.armed.confirm(),{status:'observed',brightness:75});assert.equal(f.armed.confirm(),false);assert.equal(f.released,1);
 assert.deepEqual(f.changes,[[f.lease,f.endpoint,1,75]]);
});
test('expiry, scope loss and close consume pending native callbacks without writing',()=>{
 for(const expire of [f=>f.tick(5000),f=>f.revoke(),f=>f.input.close()]){
  const f=fixture();assert.equal(f.input.hint(1,1,75),true);expire(f);assert.equal(f.armed.confirm(),false);assert.equal(f.changes.length,0);assert.equal(f.released,1);
 }
});
test('unsupported native adapter and synchronous fake confirmation cannot write',()=>{
 const changes=[],binding={pulse:()=>true,snapshot:()=>({id:1,seq:1,kind:'ready'}),change:()=>changes.push(1),close:()=>true};
 for(const arm of [()=>null,(_,confirm)=>{confirm();return null;},()=>{throw Error('private');}]){
  const input=createQaSettingsInput({binding,lease:{},endpoint:{},current:()=>true,now:()=>1000,arm});assert.equal(input.hint(1,1,75),false);assert.deepEqual(changes,[]);
 }
});

test('release cannot cross expiry, roll clock backwards or alter exact state before native change',()=>{
 for(const mutate of [ctx=>{ctx.now=6001;},ctx=>{ctx.now=5000;},ctx=>{ctx.seq=2;},ctx=>{ctx.live=false;}]){
  const ctx={now:1000,seq:1,live:true};let confirm,changes=0;
  const binding={pulse:()=>ctx.live,snapshot:()=>({id:1,seq:ctx.seq,kind:'ready'}),change:()=>{changes++;return true;},close:()=>true};
  const input=createQaSettingsInput({binding,lease:{},endpoint:{},current:()=>ctx.live,now:()=>ctx.now,arm:(_,cb)=>{confirm=cb;return()=>mutate(ctx);}});
  assert.equal(input.hint(1,1,75),true);ctx.now=5999;
  assert.equal(confirm(),false);assert.equal(changes,0);
 }
});
test('release cannot arm replacement ticket or reenter confirmation during settlement',()=>{
 let now=1000,confirm,changes=0,attempts=[];
 const binding={pulse:()=>true,snapshot:()=>({id:1,seq:1,kind:'ready'}),change:()=>{changes++;return true;},close:()=>true};
 const input=createQaSettingsInput({binding,lease:{},endpoint:{},current:()=>true,now:()=>now,arm:(_,cb)=>{confirm=cb;return()=>{attempts.push(confirm(),input.hint(1,1,80));};}});
 assert.equal(input.hint(1,1,75),true);now=2000;assert.equal(confirm(),true);assert.deepEqual(attempts,[false,false]);assert.equal(changes,1);assert.equal(confirm(),false);
});
