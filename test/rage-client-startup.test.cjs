'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');

test('packaged RAGE client starts without CommonJS and installs working auth, registry and HUD handlers',()=>{
  const entry=fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8');
  const handlers=new Map(), remote=[], browsers=[];
  let cursor=false;
  const mp={
    events:{add(k,f){handlers.set(k,[...(handlers.get(k)||[]),f]);},callRemote:(...args)=>remote.push(args)},
    browsers:{new(url){const b={url,calls:[],destroyed:false,destroy(){this.destroyed=true;},call(...a){this.calls.push(a);}};browsers.push(b);return b;}},
    gui:{cursor:{get visible(){return cursor;},show(_,v){cursor=v;}},chat:{push(){}}}
  };
  const ctx=vm.createContext({mp,console,setTimeout:()=>1,clearTimeout(){}});
  // RAGE's client VM does not expose a working CommonJS require/module pair.
  // Its own require runs a resource for side effects and returns no exports.
  ctx.require=()=>undefined;
  assert.equal(vm.runInContext('typeof module',ctx),'undefined');
  vm.runInContext(entry,ctx,{filename:'client_packages/index.js'});
  const emit=(k,...args)=>{for(const f of handlers.get(k)||[])f(...args);};
  emit('playerReady');
  assert.ok(remote.some(a=>a[0]==='regal:auth:hello'));
  assert.ok(remote.some(a=>a[0]==='regal:characters:hello'));
  emit('regal:auth:open');assert.match(browsers[0].url,/auth\/index/);assert.equal(cursor,true);
  emit('regal:authUi:ready');
  emit('regal:auth:state',JSON.stringify({status:'authenticated'}));
  assert.equal(browsers[0].destroyed,true);
  emit('regal:characters:open');assert.match(browsers[1].url,/characters\/index/);
  emit('regal:ui:ready');
  emit('regal:hud:identity',JSON.stringify({v:1,sessionId:42,health:84,armour:27}));
  emit('regal:characters:state','{"status":"selected"}');
  const hud=browsers[2];assert.match(hud.url,/hud\/index/);emit('browserDomReady',hud);
  assert.deepEqual(JSON.parse(hud.calls[0][1]),{v:1,sessionId:42,health:84,armour:27});
  assert.equal(cursor,false);
});
