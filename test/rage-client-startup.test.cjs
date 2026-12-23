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
  assert.equal(browsers[0].inputEnabled,true);assert.equal(browsers[0].mouseInputEnabled,true);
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

test('chat stays locked across login and selection and recovers after failure or close',()=>{
  const handlers={}, chat=[], frame=[], pages=[];
  let visible=false;
  const mp={
    gui:{cursor:{get visible(){return visible;},show(_,v){visible=v;}},
      chat:{activate:v=>chat.push(['active',v]),show:v=>chat.push(['visible',v]),push(){}}},
    game:{ui:{hideHudAndRadarThisFrame:()=>frame.push('hud')},controls:{disableAllControlActions:i=>frame.push(i)}},
    events:{add(k,f){(handlers[k]??=[]).push(f);},callRemote(){}},
    browsers:{new(){const b={calls:[],call(...a){this.calls.push(a);},destroy(){}};pages.push(b);return b;}}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),
    {mp,setTimeout:()=>1,clearTimeout(){}});
  const emit=(k,...args)=>handlers[k].forEach(f=>f(...args));
  emit('regal:auth:open');emit('render');
  assert.deepEqual(frame,['hud',0,2]);
  emit('regal:auth:state','{"status":"authenticated"}');
  emit('regal:characters:open');emit('render');
  assert.deepEqual(chat,[['active',false],['visible',false]]);
  emit('regal:ui:ready');emit('regal:characters:state','{"status":"selected"}');emit('render');
  assert.deepEqual(chat.slice(-2),[['visible',true],['active',true]]);
  emit('regal:hud:identity','{"v":1,"sessionId":42}');
  const hud=pages.at(-1);
  emit('browserDomReady',hud);
  emit('regal:inventory:open');assert.equal(hud.active,false);
  emit('regal:hud:identity','{"v":1,"sessionId":42,"health":62}');
  assert.equal(hud.calls.filter(([k])=>k==='regal:hud:draw').length,1);
  emit('regal:inventoryUI:close');emit('render');assert.equal(hud.active,true);
  assert.equal(JSON.parse(hud.calls.filter(([k])=>k==='regal:hud:draw').at(-1)[1]).health,62);
  emit('regal:auth:open');emit('browserLoadingFailed',pages.at(-1));emit('render');
  assert.equal(visible,false);assert.deepEqual(chat.at(-1),['active',true]);
  assert.equal(chat.length,12);
});

test('packaged opt-in native material handler is passive and installs without exposing builder mutations',()=>{
 const handlers=new Map(),data=new Map(),remote=[],timers=[];
 const local={id:0,type:'player',handle:1,health:100,dimension:0,position:{x:0,y:0,z:0},getVariable:()=>''};
 const mp={events:{add(k,f){handlers.set(k,[...(handlers.get(k)||[]),f]);},addDataHandler(k,f){data.set(k,f);},callRemote(...a){remote.push(a)}},
  players:{local,exists:p=>p===local,at:id=>id===0?local:null},
  gui:{cursor:{visible:false},chat:{push(){}}}
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),
  {mp,setTimeout:()=>1,clearTimeout(){},setInterval:(fn,ms)=>{timers.push({fn,ms});return 1;}});
 assert.equal(data.size,1);assert.equal(typeof data.get('regal:construction:material'),'function');
 assert.equal(timers.filter(t=>t.ms===100).length,1);
 data.get('regal:construction:material')(local);
 timers.find(t=>t.ms===100).fn();
 assert.ok(!handlers.has('regal:construction:result'));
 assert.ok(!remote.some(a=>a[0].startsWith('regal:construction:')));
});
