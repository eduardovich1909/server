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
 const local={id:0,type:'player',handle:1,getHealth:()=>200,isDead:()=>false,dimension:0,position:{x:0,y:0,z:0},getVariable:()=>''};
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
 assert.ok(handlers.has('regal:construction:result')); // gated by actual availability and selection
 assert.ok(!remote.some(a=>a[0].startsWith('regal:construction:')));
});

test('packaged entry exposes one E only for current rendered builder action and keeps prior input priorities',()=>{
 const handlers=new Map(),remote=[],browsers=[],keys=new Map(),intervals=[],blips=[];
 let time=100000;
 class Clock extends Date{static now(){return time}}
 const office={x:0,y:0,z:0,dimension:0},pickup={...office,x:20},site={...office,x:40};
 const local={getHealth:()=>200,isDead:()=>false,position:office,dimension:0,vehicle:null,isTypingInTextChat:false};
 const mp={events:{add(k,f){handlers.set(k,[...(handlers.get(k)||[]),f]);},callRemote(...a){remote.push(a)}},players:{local},
  keys:{bind(k,up,f){keys.set(k,[...(keys.get(k)||[]),f]);}},gui:{cursor:{visible:false,show(a,b){this.visible=b;}},chat:{push(){}}},
  game:{ui:{isPauseMenuActive:()=>false}},Vector3:function(x,y,z){Object.assign(this,{x,y,z});},blips:{new(){const b={handle:1,active:false,destroyed:false,setRoute(v){this.active=v;},destroy(){this.destroyed=true;}};blips.push(b);return b;}},
  browsers:{new(url){const b={url,calls:[],destroyed:false,call(...a){this.calls.push(a)},destroy(){this.destroyed=true}};browsers.push(b);return b}}
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp,Date:Clock,setTimeout:()=>1,clearTimeout(){},setInterval(fn){intervals.push(fn);return intervals.length},clearInterval(){}});
 const emit=(k,...a)=>{for(const f of handlers.get(k)||[])f(...a);};const tick=(ms=100)=>{time+=ms;emit('render');intervals.forEach(f=>f());};
 const press=()=>keys.get(0x45).forEach(f=>f());
 const last=()=>remote.filter(a=>a[0].startsWith('regal:construction:')).at(-1);
 const reply=data=>emit('regal:construction:result',last()[1],JSON.stringify(data));
 const context=h=>JSON.parse(h.calls.filter(a=>a[0]==='regal:hud:context').at(-1)[1]);
 assert.equal(keys.get(0x45).length,1);press();assert.equal(last(),undefined);
 emit('regal:characters:state','{"status":"selected","characterId":"1"}');emit('regal:construction:available',JSON.stringify({office}));
 emit('regal:hud:identity','{"v":1,"sessionId":42}');const hud=browsers.at(-1);
 press();assert.equal(last(),undefined);emit('browserDomReady',hud);assert.equal(last()[0],'regal:construction:sync');
 reply({code:'offShift',xp:'0'});press();assert.equal(last()[0],'regal:construction:sync');tick();
 assert.equal(context(hud).construction.action,'officeOpen');press();assert.equal(last()[0],'regal:construction:officeOpen');
 reply({code:'ready',xp:'0'});tick();const dialog=browsers.at(-1);assert.match(dialog.url,/construction-office/);assert.equal(mp.gui.cursor.visible,true);
 emit('regal:constructionOfficeUI:ready');emit('regal:constructionOfficeUI:start');assert.equal(last()[0],'regal:construction:start');
 const shift={shiftId:'a'.repeat(32),office,state:'active',startedAt:'2026-12-24T00:00:00.000Z',endedAt:null};
 reply({code:'started',shift,pickup});tick(1200);tick(1200);assert.equal(last()[0],'regal:construction:sync');assert.equal(dialog.destroyed,true);
 reply({code:'ready',shift,task:null,pickup,xp:'0',completed:0});local.position=pickup;tick();
 assert.equal(context(hud).construction.action,'pickup');assert.equal(context(hud).construction.shift,undefined);
 local.position=office;press();assert.equal(last()[0],'regal:construction:sync'); // stale pickup prompt may not open the office
 local.position=pickup;tick();press();assert.equal(last()[0],'regal:construction:pickup');
 const task={taskId:'b'.repeat(32),shiftId:shift.shiftId,routeId:'wood',material:'Доски',pickup,site,reward:'150',xp:10,buildSeconds:3,remainingSeconds:60};
 reply({code:'started',task});local.position=site;tick(1200);assert.equal(context(hud).construction.action,'build');
 // If the confirmed HUD fails, no hidden E mutation is possible.
 const route=blips.findLast(b=>b.active&&!b.destroyed);assert.ok(route);
 emit('browserLoadingFailed',hud);press();assert.equal(last()[0],'regal:construction:pickup');
 assert.equal(route.destroyed,true,'HUD loss clears the owned construction GPS route');
 emit('regal:hud:identity','{"v":1,"sessionId":42}');const replacement=browsers.at(-1);
 emit('browserDomReady',replacement);tick();
 assert.equal(context(replacement).construction.action,'build');
 assert.ok(blips.some(b=>b!==route&&b.active&&!b.destroyed),'restored HUD recreates the route from the confirmed task');
});
test('packaged dealer window uses only rendered fresh E, shares focus and never opens while another modal owns input',()=>{
 const handlers=new Map(),remote=[],browsers=[],keys=new Map(),intervals=[];
 let time=100000;class Clock extends Date{static now(){return time}}
 const point={x:200,y:200,z:30,dimension:0},local={getHealth:()=>200,isDead:()=>false,position:point,dimension:0,vehicle:null,isTypingInTextChat:false};
 const mp={events:{add(k,f){handlers.set(k,[...(handlers.get(k)||[]),f]);},callRemote(...a){remote.push(a)}},players:{local},
  keys:{bind(k,up,f){keys.set(k,[...(keys.get(k)||[]),f]);}},gui:{cursor:{visible:false,show(a,b){this.visible=b;}},chat:{push(){}}},
  game:{ui:{isPauseMenuActive:()=>false}},browsers:{new(url){const b={url,calls:[],destroyed:false,call(...a){this.calls.push(a)},destroy(){this.destroyed=true}};browsers.push(b);return b}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp,Date:Clock,setTimeout:()=>1,clearTimeout(){},setInterval(fn){intervals.push(fn);return intervals.length},clearInterval(){}});
 const emit=(k,...a)=>{for(const f of handlers.get(k)||[])f(...a);};const tick=(ms=100)=>{time+=ms;emit('render');intervals.forEach(f=>f());};
 const press=()=>{assert.equal(keys.get(0x45).length,1);keys.get(0x45)[0]();};
 const count=n=>remote.filter(a=>a[0]==='regal:dealer:'+n).length;
 emit('regal:characters:state','{"status":"selected","characterId":"1"}');emit('regal:dealer:points',JSON.stringify([{id:'premium',point}]));
 press();assert.equal(count('open'),0);
 emit('regal:hud:identity','{"v":1,"sessionId":42}');const hud=browsers.at(-1);press();assert.equal(count('open'),0);
 emit('browserDomReady',hud);tick();assert.equal(JSON.parse(hud.calls.findLast(a=>a[0]==='regal:hud:context')[1]).dealer,true);
 time+=501;press();assert.equal(count('open'),0);tick();
 emit('regal:welcome:point',JSON.stringify(point));tick();press();assert.ok(remote.some(a=>a[0]==='regal:welcome:claim'));assert.equal(count('open'),0);emit('regal:welcome:point','{}');tick();
 emit('regal:garage:point',JSON.stringify(point));tick();press();assert.equal(count('open'),0);emit('regal:garage:point','{}');tick();
 emit('regal:inventory:open');press();assert.equal(count('open'),0);emit('regal:inventoryUI:close');tick();
 local.position={...point,x:250};press();assert.equal(count('open'),0);local.position=point;tick();
 press();assert.equal(count('open'),1);const dealer=browsers.at(-1);assert.match(dealer.url,/dealer\/index/);assert.equal(hud.active,false);
 emit('browserDomReady',dealer);const gen=dealer.calls.find(a=>a[0]==='regal:dealerUI:bind')[1];emit('regal:dealerUI:ready',gen);
 const open=remote.findLast(a=>a[0]==='regal:dealer:open'),receipt={vehicle:{id:'3',model:'blista',label:'Blista'},price:'100',balanceAfter:'900'};
 emit('regal:dealer:result',open[1],JSON.stringify({code:'offers',dealerId:'premium',sessionId:'a'.repeat(32),expiresAt:1700000000000,balance:'1000',offers:[{model:'blista',label:'Blista',price:'100',quoteId:'b'.repeat(32)}]}));
 tick(1150);emit('regal:dealerUI:command',gen,'1','choose','blista');assert.equal(count('buy'),1);const buy=remote.findLast(a=>a[0]==='regal:dealer:buy');
 emit('regal:dealer:result',buy[1],JSON.stringify({code:'purchased',receipt}));tick(1150);
 emit('regal:dealerUI:command',gen,'2','acknowledge');assert.equal(count('ack'),1);const ack=remote.findLast(a=>a[0]==='regal:dealer:ack');emit('regal:dealer:result',ack[1],'{"code":"acknowledged"}');tick(250);tick();
 assert.equal(dealer.destroyed,true);assert.equal(hud.active,true);assert.equal(mp.gui.cursor.visible,false);
 emit('browserLoadingFailed',hud);tick(1200);press();assert.equal(count('open'),1);
});
