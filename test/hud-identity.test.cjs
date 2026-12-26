'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const src = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const HUD='regal:hud:identity', FRAME='regal:hud:draw';
function bootstrap(withDb,env={}) {
  const timers=new Map();let nextTimer=0;
  const events={}, order=[], store={list:async()=>[{id:'5',slot:1,firstName:'Анна',lastName:'Север'}],select:async(owner,id)=>owner==='6062'&&id==='5'?{id,firstName:'Анна',lastName:'Север',owner_id:'private'}:Promise.reject(Error())};
  const mp={events:{add:(k,f)=>events[k]=f,addCommand(){}},joaat:()=>1,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}}};
  const modules={'./characters/spawns': require('../packages/rp/characters/spawns'), './characters/session': require('../packages/rp/characters/session'), './characters/database':{connect:()=>({store:async()=>store})}};
  vm.runInNewContext(src('packages/rp/index.js'),{mp,console,process:{env:withDb?{REGAL_TEST_DATABASE_URL:'stub',...env}:env},require:k=>modules[k],
    setInterval(f,ms){timers.set(++nextTimer,{f,ms});return nextTimer;},clearInterval(id){timers.delete(id);}
  });
  function player(id) {
    const p={id,rgscId:'6062',name:'Not a character',spawn:position=>{p.position=position;order.push('spawn');},outputChatBox(){},calls:[],call(k,args){this.calls.push([k,...args]);order.push(k);}};
    return p;
  }
  return {events,order,player,timers,tick(){for(const t of timers.values())t.f();}};
}
test('bootstrap sends only the spawned player their real session ID; no account or nickname',()=>{
  const {events,order,player}=bootstrap(false), one=player(0),other=player(9);
  events.playerReady(one);
  assert.deepEqual(order,['spawn',HUD]);assert.deepEqual(other.calls,[]);
  assert.deepEqual(JSON.parse(one.calls[0][1]),{v:1,sessionId:0});
  const bad=player(undefined);events.playerReady(bad);assert.deepEqual(bad.calls,[]);
});
test('legacy selection in the default DB mode spawns once at the airport and shows the DB name',async()=>{
  const {events,order,player}=bootstrap(true),p=player(17);events.playerReady(p);
  assert.deepEqual(order,['regal:characters:open']);
  await events['regal:characters:select'](p,'req:1','5');
  await events['regal:characters:select'](p,'req:2','5');
  const sent=p.calls.filter(([k])=>k===HUD);
  assert.equal(sent.length,1);assert.deepEqual(JSON.parse(sent[0][1]),{v:1,sessionId:17,name:'Анна Север'});
  assert.equal(order.filter(s=>s==='spawn').length,1);assert.ok(order.indexOf('spawn')<order.indexOf(HUD));
  const {x,y,z}=require('../packages/rp/characters/spawns').position('airport');
  assert.deepEqual({...p.position},{x,y,z});
});
test('default server shows both spawn cards before password auth is enabled and selects Legion Square',async()=>{
  const {events,player}=bootstrap(true),p=player(17);events.playerReady(p);
  assert.equal(p.calls[0][0],'regal:characters:open');
  await events['regal:characters:list'](p);
  const state=JSON.parse(p.calls.at(-1)[1]);
  assert.deepEqual(state.spawnPoints.map(x=>x.id),['airport','legion']);
  await events['regal:characters:select'](p,'default','5','legion');
  const {x,y,z}=require('../packages/rp/characters/spawns').position('legion');
  assert.deepEqual({...p.position},{x,y,z});
});
test('explicit opt-out keeps the legacy airport-only menu and accepts the legacy request',async()=>{
  const {events,player}=bootstrap(true,{REGAL_SPAWN_SELECTION:'0'}),p=player(17);events.playerReady(p);
  await events['regal:characters:list'](p);
  assert.equal(JSON.parse(p.calls.at(-1)[1]).spawnPoints,undefined);
  await events['regal:characters:select'](p,'legacy','5');
  const {x,y,z}=require('../packages/rp/characters/spawns').position('airport');
  assert.deepEqual({...p.position},{x,y,z});
});
test('HUD transport failure cannot roll back the completed spawn or permit a second selection',async()=>{
  const {events,order,player}=bootstrap(true),p=player(17),call=p.call.bind(p);
  p.call=(k,args)=>{if(k===HUD)throw Error('HUD unavailable');call(k,args);};events.playerReady(p);
  await events['regal:characters:select'](p,'req:1','5');await events['regal:characters:select'](p,'req:2','5');
  assert.equal(order.filter(s=>s==='spawn').length,1);assert.equal(p.dimension,0);
  assert.equal(JSON.parse(p.calls.at(-1)[1]).status,'selected');
});
function client(){
  const ev={},browsers=[],cursor=[],out=[];
  const mp={events:{add:(k,f)=>ev[k]=f,callRemote:(...a)=>out.push(a)},browsers:{new(url){const b={url,calls:[],destroyed:0,call(...a){this.calls.push(a);},destroy(){this.destroyed++;}};browsers.push(b);return b;}},gui:{cursor:{visible:false,show:(...a)=>cursor.push(a)},chat:{push(){}}}};
  vm.runInNewContext(src('client_src/index.js'),{mp,console,setTimeout:()=>1,clearTimeout(){},require:key=>key==='./regal/construction-office-client.js'?()=>({suspendPresentation(){},resumePresentation(){}}):()=>{}});
  return {ev,browsers,cursor,out,fire:(k,...a)=>ev[k]?.(...a)};
}
const snap=JSON.stringify({v:1,sessionId:0,name:'Анна Север'});
test('passive HUD creates one browser, sends latest snapshot on own DOM ready and takes no input',()=>{
  const a=client();a.fire(HUD,snap);a.fire(HUD,snap);
  assert.equal(a.browsers.length,1);const b=a.browsers[0];assert.match(b.url,/regal\/hud\/index.html$/);
  assert.equal(b.inputEnabled,false);assert.equal(b.mouseInputEnabled,false);
  a.fire('browserDomReady',{});assert.deepEqual(b.calls,[]);a.fire('browserDomReady',b);
  assert.deepEqual(b.calls,[[FRAME,snap]]);a.fire(HUD,snap);assert.equal(b.calls.length,1);
  assert.deepEqual(a.cursor,[]);assert.deepEqual(a.out,[]);
});
test('HUD waits behind character modal and disposes on load failure or new registry',()=>{
  const a=client();a.fire('regal:characters:open');a.fire('regal:ui:ready');a.fire(HUD,snap);
  assert.equal(a.browsers.length,1);a.fire('regal:characters:state','{"status":"selected"}');
  assert.equal(a.browsers.length,2);const hud=a.browsers[1];a.fire('browserLoadingFailed',hud);assert.equal(hud.destroyed,1);
  a.fire(HUD,snap);const fresh=a.browsers.at(-1);assert.notEqual(fresh,hud);
  a.fire('regal:characters:open');assert.equal(fresh.destroyed,1);a.fire('browserDomReady',fresh);assert.deepEqual(fresh.calls,[]);
});
test('unknown or malformed payload cannot show stale HUD data',()=>{
  const a=client();for(const raw of ['{','{"v":2,"sessionId":1}','{"v":1,"sessionId":-1}',undefined])a.fire(HUD,raw);
  assert.equal(a.browsers.length,0);a.fire(HUD,snap);a.fire(HUD,'bad');assert.equal(a.browsers[0].destroyed,1);
});
test('CEF initially hidden, then shows ID zero and optional name, clears omitted name',()=>{
  const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:''};}};
  const file=path.join(__dirname,'../client_packages/regal/hud/app.js');assert.ok(fs.existsSync(file),'HUD CEF script not yet present');
  vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>handlers[k]=f}}});
  handlers[FRAME](snap);assert.equal(nodes['session-id'].textContent,'0');assert.equal(nodes['character-name'].textContent,'Анна Север');assert.equal(nodes.identity.hidden,false);
  handlers[FRAME]('{"v":1,"sessionId":2}');assert.equal(nodes['character-name'].hidden,true);assert.equal(nodes['character-name'].textContent,'');
  handlers[FRAME]('bad');assert.equal(nodes.identity.hidden,true);
});

test('server samples only spawned players, sends changes and stops its shared timer after last quit',()=>{
  const a=bootstrap(false), one=a.player(0), two=a.player(2), waiting=a.player(4);
  Object.assign(one,{health:94,armour:23});Object.assign(two,{health:62,armour:0});
  a.events.playerReady(one);a.events.playerReady(two);
  assert.deepEqual(JSON.parse(one.calls[0][1]),{v:1,sessionId:0,health:94,armour:23});
  assert.deepEqual(JSON.parse(two.calls[0][1]),{v:1,sessionId:2,health:62,armour:0});
  assert.equal(a.timers.size,1);assert.equal([...a.timers.values()][0].ms,500);
  a.tick();assert.equal(one.calls.length,1);assert.equal(two.calls.length,1);
  one.health=0; one.armour=NaN;a.tick();
  assert.deepEqual(JSON.parse(one.calls[1][1]),{v:1,sessionId:0,health:0});assert.equal(two.calls.length,1);
  a.events.playerQuit(one);one.health=100;a.tick();assert.equal(one.calls.length,2);
  a.events.playerQuit(two);assert.equal(a.timers.size,0);assert.deepEqual(waiting.calls,[]);
});
test('client preserves only valid finite vitals and forwards the latest values when CEF loads',()=>{
  const a=client();
  a.fire(HUD,JSON.stringify({v:1,sessionId:0,health:50,armour:23}));
  a.fire(HUD,JSON.stringify({v:1,sessionId:0,health:0,armour:101,injected:true}));
  const b=a.browsers[0];a.fire('browserDomReady',b);
  assert.deepEqual(b.calls,[[FRAME,'{"v":1,"sessionId":0,"health":0}']]);
});
test('CEF shows actual zero values separately from unavailable stats and clears stale bars',()=>{
  const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:'',value:0,setAttribute(){}};}};
  vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>handlers[k]=f}}});
  const context=handlers['regal:hud:context'];
  handlers[FRAME]('{"v":1,"sessionId":2,"health":0,"armour":37}');
  assert.equal(nodes['hud-vitals'].hidden,true, 'before native visibility is known');
  context('{"radarHidden":false,"street":"Дэвис-авеню","vehicle":{"speed":42}}');
  assert.equal(nodes['hud-vitals'].hidden,true, 'native indicator owns the radar area');
  assert.equal(nodes.location.hidden,false);
  assert.equal(nodes.instrument.hidden,false);
  context('{"radarHidden":true}');
  assert.equal(nodes['hud-vitals'].hidden,false);
  context('{"radarHidden":true,"paused":true}');
  assert.equal(nodes.hud.hidden,true);
  context('{"radarHidden":"true"}');
  assert.equal(nodes['hud-vitals'].hidden,true, 'invalid radar state prefers native');
  context('{"radarHidden":true}');
  assert.equal(nodes['hud-vitals'].hidden,false, 'restores latest values without a server resend');
  assert.equal(nodes['health-row'].hidden,false);assert.equal(nodes['health-value'].textContent,'0');assert.equal(nodes['health-bar'].value,0);
  assert.equal(nodes['armour-row'].hidden,false);assert.equal(nodes['armour-value'].textContent,'37');assert.equal(nodes['armour-bar'].value,37);
  handlers[FRAME]('{"v":1,"sessionId":2,"armour":"bad"}');assert.equal(nodes['hud-vitals'].hidden,true);
  assert.equal(nodes['armour-value'].textContent,'');assert.equal(nodes['health-value'].textContent,'');
  handlers[FRAME]('{"v":1,"sessionId":2,"health":10}');handlers[FRAME]('bad');assert.equal(nodes['hud-vitals'].hidden,true);
});

test('HUD displays clock and localized weather separately; hides unknown or malformed world data',()=>{
  const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:'',value:0,attributes:{},
    setAttribute(k,v){this.attributes[k]=v;}};}};
  vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>handlers[k]=f}}});
  handlers[FRAME](snap);
  const c=data=>handlers['regal:hud:context'](JSON.stringify(data));
  c({clock:'06:07',weather:'rain'});
  assert.equal(nodes['game-clock'].textContent,'06:07');
  assert.equal(nodes['game-weather-label'].textContent,'Дождь');
  assert.equal(nodes['game-weather-icon'].attributes.href,'#weather-rain');
  assert.equal(nodes['world-info'].hidden,false);
  assert.equal(nodes.location.hidden,false);
  assert.equal(nodes['location-pin'].hidden,true);
  c({clock:'26:03',weather:'constructor',district:'Аэропорт'});
  assert.equal(nodes['world-info'].hidden,true);
  assert.equal(nodes['game-clock'].textContent,'');
  assert.equal(nodes['game-weather-label'].textContent,'');
  assert.equal(nodes['location-pin'].hidden,false);
  assert.equal(nodes.district.textContent,'Аэропорт');
  c({clock:'00:00',weather:'clear'});
  assert.equal(nodes['game-weather-icon'].attributes.href,'#weather-moon');
  handlers[FRAME]('bad');
  assert.equal(nodes['world-info'].hidden,true);
  assert.equal(nodes.hud.hidden,true);
});

test('driver HUD shows B and a truthful seatbelt state only when its input is supported',()=>{
  const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:'',value:0,attributes:{},
    setAttribute(k,v){this.attributes[k]=v;}};}};
  vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>handlers[k]=f}}});
  handlers[FRAME](snap);
  const c=data=>handlers['regal:hud:context'](JSON.stringify(data));
  c({vehicle:{speed:0,belted:false}});
  assert.equal(nodes['belt-state'].hidden,false);
  assert.equal(nodes['belt-state'].attributes['aria-label'],'Ремень не пристёгнут');
  c({vehicle:{speed:88,belted:true}});
  assert.equal(nodes['belt-state'].attributes['aria-label'],'Ремень пристёгнут');
  c({vehicle:{speed:88,belted:'true'}});
  assert.equal(nodes['belt-state'].hidden,true);
  c({});assert.equal(nodes.instrument.hidden,true);
});

test('hydration is authoritative in CEF and remains separate from native radar vitals',()=>{
  const a=client();
  a.fire(HUD,'{"v":1,"sessionId":2,"thirst":0,"thirstRevision":"42"}');
  const b=a.browsers[0]; a.fire('browserDomReady',b);
  assert.deepEqual(b.calls,[[FRAME,'{"v":1,"sessionId":2,"thirst":0}']]);
  const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:'',value:0,setAttribute(){}};}};
  vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>handlers[k]=f}}});
  handlers[FRAME](b.calls[0][1]);
  handlers['regal:hud:context']('{"radarHidden":false}');
  assert.equal(nodes['hud-vitals'].hidden,true);
  assert.equal(nodes['thirst-row'].hidden,false);
  assert.equal(nodes['thirst-bar'].value,0);
  assert.equal(nodes.ground.hidden,false);
  handlers[FRAME]('{"v":1,"sessionId":2,"thirst":68}');
  assert.equal(nodes['thirst-bar'].value,68);
  handlers[FRAME]('{"v":1,"sessionId":2,"thirst":101}');
  assert.equal(nodes['thirst-row'].hidden,true);
  assert.equal(nodes.ground.hidden,true);
});

test('HUD date is independently validated and clears on unknown, pause and identity reset',()=>{
 const handlers={},nodes={},document={getElementById(id){return nodes[id]??={hidden:true,textContent:'',value:0,setAttribute(){}};}};
 const sandbox={document,mp:{events:{add:(k,f)=>handlers[k]=f}}};sandbox.window=sandbox;
 vm.createContext(sandbox);
 const html=src('client_packages/regal/hud/index.html');
 for(const [,file] of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g))vm.runInContext(src('client_packages/regal/hud/'+file),sandbox);
 const context=value=>handlers['regal:hud:context'](JSON.stringify(value));
 context({date:'29.02.2000'});assert.equal(nodes['game-date'].hidden,true);
 handlers[FRAME](snap);context({date:'29.02.2000',clock:'12:45',weather:'clear'});
 assert.equal(nodes['game-date'].textContent,'29.02.2000');assert.equal(nodes['game-clock'].textContent,'12:45');assert.equal(nodes['game-weather-label'].textContent,'Ясно');
 context({date:'29.02.1900',clock:'12:45',weather:'rain'});assert.equal(nodes['game-date'].hidden,true);assert.equal(nodes['game-date'].textContent,'');assert.equal(nodes['game-clock'].textContent,'12:45');
 context({date:'01.03.2000'});assert.equal(nodes['game-date'].textContent,'01.03.2000');assert.equal(nodes['world-info'].hidden,false);assert.equal(nodes['world-current'].hidden,true);assert.equal(nodes.ground.hidden,false);
 context({date:'01.03.2000',paused:true});assert.equal(nodes['game-date'].hidden,true);assert.equal(nodes.hud.hidden,true);
 context({date:'01.03.2000'});handlers[FRAME]('{"v":1,"sessionId":43}');assert.equal(nodes['game-date'].hidden,true);
 context({date:'01.03.2000'});handlers[FRAME]('bad');assert.equal(nodes['game-date'].hidden,true);assert.equal(nodes.hud.hidden,true);
});

test('actual bundled HUD publishes documented native driver speed and CEF renders zero then hides passenger',()=>{
 const events=new Map(),timers=new Map(),browsers=[],remote=[],nodes={},cefEvents={};let timerId=0;
 const car={handle:14,model:22,getClass:()=>6,getPedInSeat:()=>driver,getSpeed:()=>speed};
 const local={id:0,handle:9,vehicle:car,isTypingInTextChat:false};
 let driver=9,speed=0;
 const document={getElementById:id=>nodes[id]??={hidden:true,textContent:'',attributes:{},value:0,dataset:{},style:{},setAttribute(k,v){this.attributes[k]=v;},removeAttribute(k){delete this.attributes[k];}}};
 vm.runInNewContext(src('client_packages/regal/hud/app.js'),{document,mp:{events:{add:(k,f)=>cefEvents[k]=f}}});
 const mp={players:{local},game:{vehicle:{getModelNumberOfSeats:()=>4},ui:{isPauseMenuActive:()=>false,isRadarHidden:()=>false}},
  gui:{cursor:{visible:false,show(){assert.fail('HUD must not acquire focus');}},chat:{push(){}}},
  events:{add(k,f){events.set(k,[...(events.get(k)||[]),f]);},callRemote:(...a)=>remote.push(a)},
  browsers:{new(url){const b={url,call(k,v){cefEvents[k]?.(v);},destroy(){this.dead=true;}};browsers.push(b);return b;}}};
 vm.runInNewContext(src('client_packages/index.js'),{mp,setTimeout:()=>1,clearTimeout(){},setInterval(f){timers.set(++timerId,f);return timerId;},clearInterval:i=>timers.delete(i)});
 const emit=(k,...args)=>{for(const f of events.get(k)||[])f(...args);};
 emit(HUD,snap);assert.equal(browsers.length,1);emit('browserDomReady',browsers[0]);
 assert.equal(nodes.instrument.hidden,false);assert.equal(nodes['vehicle-speed'].textContent,'0');
 const tick=()=>{for(const f of timers.values())f();};
 speed=10;driver=local;tick();assert.equal(nodes['vehicle-speed'].textContent,'36');
 car.getLightsState=()=>({lightsOn:1,highbeamsOn:0});tick();assert.equal(nodes['light-state'].hidden,false);
 car.getLightsState=()=>({get lightsOn(){throw Error('native state unavailable');},highbeamsOn:0});
 speed=11;tick();assert.equal(browsers[0].dead,undefined);assert.equal(nodes.instrument.hidden,false);
 assert.equal(nodes['vehicle-speed'].textContent,'40');assert.equal(nodes['light-state'].hidden,true);
 car.getLightsState=()=>({lightsOn:1,highbeamsOn:undefined});tick();assert.equal(nodes['light-state'].hidden,true);
 car.getLightsState=()=>({lightsOn:1,highbeamsOn:1});tick();assert.equal(nodes['light-state'].hidden,false);
 assert.equal(nodes['light-state'].attributes['aria-label'],'Дальний свет');
 // A new server session snapshot invalidates the previous local frame.
 emit(HUD,JSON.stringify({v:1,sessionId:1,name:'Анна Север'}));
 assert.equal(nodes.instrument.hidden,true,'old speed is hidden until a fresh sample');
 tick();assert.equal(nodes.instrument.hidden,false,'an unchanged fresh speed must be sent again');
 assert.equal(nodes['vehicle-speed'].textContent,'40');
 car.getSpeed=()=>{car.getSpeed=()=>speed;emit(HUD,JSON.stringify({v:1,sessionId:2,name:'Анна Север'}));return 100;};
 tick();assert.equal(nodes.instrument.hidden,true,'sample overlapping new identity is discarded');
 tick();assert.equal(nodes.instrument.hidden,false);assert.equal(nodes['vehicle-speed'].textContent,'40');
 driver=7;tick();assert.equal(nodes.instrument.hidden,true);
 driver=local;local.vehicle=null;tick();assert.equal(nodes.instrument.hidden,true);
 assert.deepEqual(remote,[]);assert.equal(browsers[0].dead,undefined);
});
