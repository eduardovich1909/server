'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const install=require('../client_packages/regal/delivery-office-client');
const NS='regal:jobs:',UI='regal:deliveryOfficeUI:',point={x:1,y:2,z:3,dimension:0};
const shift={shiftId:'a'.repeat(32),transport:'walk',state:'active',startedAt:'2026-12-22T13:00:00.000Z',endedAt:null};
function fixture(){
 const events=new Map(),requests=[],views=[],locks=[],timers=new Map();let now=1000,id=0,locked=false;
 const player={getHealth:()=>200,isDead:()=>false,dimension:0,position:point,isTypingInTextChat:false};
 const mp={events:{add:(k,v)=>events.set(k,v),callRemote:(...a)=>requests.push(a)},players:{local:player},gui:{cursor:{visible:false,show(a){this.visible=a;}},chat:{active:false}},game:{ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}},browsers:{new(url){const b={url,calls:[],destroyed:false,call:(...a)=>b.calls.push(a),destroy:()=>{b.destroyed=true;}};views.push(b);return b;}}};
 const office=install(mp,(...a)=>locks.push(a),()=>locked,()=>now,{set:(cb,ms)=>{timers.set(++id,{cb,ms});return id;},clear:id=>timers.delete(id)});
 const fire=(n,...a)=>events.get(n)?.(...a);const reply=(r)=>fire(NS+'officeResult',requests.at(-1)[1],JSON.stringify(r));
 return {office,player,mp,requests,views,locks,fire,reply,advance:ms=>{now+=ms;for(const [i,t] of [...timers])if(t.ms<=ms&&timers.has(i)){timers.delete(i);t.cb();}},lock:v=>{locked=v;}};
}
function ready(f){f.fire(NS+'officeLocation',JSON.stringify(point));f.fire('regal:characters:state','{"status":"selected"}');}
test('E is a single guarded request only near a server-confirmed office; stale responses do not open',()=>{
 const f=fixture();f.office.interact();assert.equal(f.requests.length,0);ready(f);f.player.vehicle={};f.office.interact();assert.equal(f.requests.length,0);delete f.player.vehicle;
 f.player.position={x:100,y:2,z:3};f.office.interact();assert.equal(f.requests.length,0);f.player.position=point;f.lock(true);f.office.interact();assert.equal(f.requests.length,0);f.lock(false);
 assert.equal(f.office(),true);f.office.interact();f.office.interact();assert.equal(f.requests.length,1);assert.equal(f.requests[0][0],NS+'officeOpen');f.fire(NS+'officeResult','wrong','{"code":"ready","shift":null}');assert.equal(f.views.length,0);
 f.reply({code:'ready',shift:null});const b=f.views[0];assert.equal(b.url,'http://package/regal/delivery-office/index.html');f.fire(UI+'ready');assert.deepEqual(JSON.parse(b.calls.at(-1)[1]),{code:'ready',shift:null});assert.equal(f.mp.gui.cursor.visible,true);
 f.fire(UI+'close');assert.equal(b.destroyed,true);assert.equal(f.mp.gui.cursor.visible,false);
});
test('start supports walk only and end uses only confirmed shift ID; auth reset closes the dialog',()=>{
 const f=fixture();ready(f);f.office.interact();f.reply({code:'ready',shift:null});f.fire(UI+'ready');
 f.fire(UI+'start','scooter');f.fire(UI+'start','walk','fake');assert.equal(f.requests.length,1);
 f.fire(UI+'start');f.fire(UI+'start');assert.equal(f.requests.length,2);assert.equal(f.requests[1][0],NS+'officeStart');assert.equal(f.requests[1][2],'walk');
 f.reply({code:'started',shift});assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]),{code:'started',shift});f.advance(1200);
 f.fire(UI+'end','b'.repeat(32));assert.equal(f.requests.length,2);f.fire(UI+'end');assert.equal(f.requests[2][2],shift.shiftId);
 f.reply({code:'ended',shift:{...shift,state:'ended',endedAt:'2026-12-22T13:01:00.000Z'},report:{deliveries:0,earned:'0',xp:'0',seconds:60}});assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).report.seconds,60);
 f.fire('regal:auth:open');assert.equal(f.views[0].destroyed,true);assert.equal(f.office(),false);
});
test('walking away or timeout cannot open or keep a stale response or cursor',()=>{
 const f=fixture();ready(f);f.office.interact();f.player.position={x:100,y:2,z:3};f.reply({code:'ready',shift:null});assert.equal(f.views.length,0);
 f.player.position=point;f.advance(1200);f.office.interact();f.advance(9000);f.reply({code:'ready',shift:null});assert.equal(f.views.length,0);f.office.interact();f.reply({code:'ready',shift:null});f.fire(UI+'ready');f.fire('browserLoadingFailed',f.views[0]);assert.equal(f.mp.gui.cursor.visible,false);
});
test('failed office read shows a read-only error and cannot submit a shift',()=>{
 const f=fixture();ready(f);f.office.interact();f.reply({code:'unavailable'});assert.equal(f.views.length,1);f.fire(UI+'ready');assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]),{code:'notReady',shift:null});f.fire(UI+'start');assert.equal(f.requests.length,1);f.fire(UI+'close');assert.equal(f.mp.gui.cursor.visible,false);
});

test('office forwards only recognized, server-confirmed uniform states',()=>{
 const f=fixture();ready(f);f.office.interact();f.reply({code:'ready',shift:null,uniformStatus:'available'});f.fire(UI+'ready');
 assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).uniformStatus,'available');
 f.fire(UI+'start');f.reply({code:'started',shift,uniformStatus:'worn'});
 assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).uniformStatus,'worn');
 const other=fixture();ready(other);other.office.interact();other.reply({code:'ready',shift:null,uniformStatus:'fake'});other.fire(UI+'ready');
 assert.equal(JSON.parse(other.views[0].calls.at(-1)[1]).uniformStatus,undefined);
});

test('office selects only confirmed eligible motorized transport, restores exact shift and accepts motorized report',()=>{
 const f=fixture(),profile={xp:'100',rank:{id:'courier',label:'Курьер',level:2,minXp:'100',nextXp:'400'},scooter:true,van:false,assigned:false,transportAvailable:true};
 ready(f);f.office.interact();f.reply({code:'ready',shift:null,service:profile,ordersReady:true});f.fire(UI+'ready');
 assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).service.scooter,true);
 f.fire(UI+'start','van');assert.equal(f.requests.length,1);
 f.fire(UI+'start','scooter');assert.equal(f.requests.at(-1)[2],'scooter');
 const active={...shift,transport:'scooter'};f.reply({code:'started',shift:active,service:{...profile,assigned:true},ordersReady:true});f.advance(1200);
 f.fire(UI+'restore');assert.equal(f.requests.length,2);
 f.fire(UI+'close');f.office.interact();f.reply({code:'ready',shift:active,service:profile,ordersReady:true});f.fire(UI+'ready');
 f.fire(UI+'restore','fake');assert.equal(f.requests.length,3);f.fire(UI+'restore');assert.equal(f.requests.at(-1)[0],NS+'officeRestore');assert.equal(f.requests.at(-1)[2],shift.shiftId);
 f.reply({code:'restored',shift:active,service:{...profile,assigned:true},ordersReady:true});f.advance(1200);
 f.fire(UI+'end');assert.equal(f.requests.at(-1)[2],shift.shiftId);
 f.reply({code:'ended',shift:{...active,state:'ended',endedAt:'2026-12-22T13:01:00Z'},report:{deliveries:1,earned:'150',xp:'5',seconds:60},service:profile});
 assert.equal(JSON.parse(f.views.at(-1).calls.at(-1)[1]).shift.transport,'scooter');
});

test('shared activity rejection stays in dispatcher without inventing a shift',()=>{
 const f=fixture();ready(f);f.office.interact();f.reply({code:'ready',shift:null});f.fire(UI+'ready');f.fire(UI+'start');
 f.reply({code:'activityBusy'});assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).code,'activityBusy');assert.equal(f.views[0].destroyed,false);
 f.advance(1200);f.fire(UI+'start');assert.equal(f.requests.at(-1)[0],NS+'officeStart');
});

test('walking-only rank displays real XP but never exposes unavailable or contradictory transport capabilities',()=>{
 const f=fixture(),profile={xp:'10',rank:{id:'senior',label:'Старший курьер',level:3,minXp:'10',nextXp:'20'},scooter:false,van:false,assigned:false,transportAvailable:false};
 ready(f);f.office.interact();f.reply({code:'ready',shift:null,service:profile,ordersReady:true});f.fire(UI+'ready');
 assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]).service,profile);
 f.fire(UI+'start','scooter');f.fire(UI+'start','van');assert.equal(f.requests.length,1);
 const lost=fixture();ready(lost);lost.office.interact();lost.reply({code:'ready',shift:{...shift,transport:'van'},service:profile});lost.fire(UI+'ready');
 lost.fire(UI+'end');lost.fire(UI+'restore');assert.equal(lost.requests.length,1);
 for(const invalid of [{...profile,scooter:true},{...profile,xp:'9'},{...profile,transportAvailable:true,van:true}]){
  const q=fixture();ready(q);q.office.interact();q.reply({code:'ready',shift:null,service:invalid});q.fire(UI+'ready');
  assert.equal(JSON.parse(q.views[0].calls.at(-1)[1]).service,undefined);
  q.fire(UI+'start','van');q.fire(UI+'start','scooter');assert.equal(q.requests.length,1);
 }
});
test('unknown outcome of office mutation makes menu read-only until re-opened',()=>{
 const f=fixture();ready(f);f.office.interact();f.reply({code:'ready',shift});f.fire(UI+'ready');
 f.fire(UI+'end');f.reply({code:'unavailable'});
 assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]),{code:'notReady',shift:null});
 f.advance(1200);f.fire(UI+'end');f.fire(UI+'start');assert.equal(f.requests.length,2);
});
test('method-only client player opens E; dead or missing client health evidence never opens or mutates office',()=>{
 const f=fixture();ready(f);assert.equal(f.player.health,undefined);
 f.player.isDead=()=>true;assert.equal(f.office(),false);f.office.interact();assert.equal(f.requests.length,0);
 f.player.isDead=()=>false;delete f.player.getHealth;f.player.health=100;
 assert.equal(f.office(),false);f.office.interact();assert.equal(f.requests.length,0);
 f.player.getHealth=()=>200;delete f.player.health;f.office.interact();
 assert.equal(f.requests.at(-1)[0],NS+'officeOpen');f.reply({code:'ready',shift:null});f.fire(UI+'ready');
 f.player.isDead=()=>true;f.fire(UI+'start');assert.equal(f.requests.length,1);
 f.fire('render');assert.equal(f.views[0].destroyed,true);
});

test('same-scope lost end checks exact original report only; wrong report and replacement actor cannot reveal it',()=>{
 const f=fixture();f.fire(NS+'officeLocation',JSON.stringify(point));f.fire('regal:characters:state','{"status":"selected","characterId":"1"}');
 f.office.interact();f.reply({code:'ready',shift});f.fire(UI+'ready');
 f.fire(UI+'end');f.advance(8001);assert.equal(f.views.at(-1).destroyed,true);
 f.office.interact();assert.deepEqual([f.requests.at(-1)[0],f.requests.at(-1)[2]],[NS+'officeReport',shift.shiftId]);
 const ended={...shift,state:'ended',endedAt:'2026-12-22T13:01:00Z'},report={deliveries:1,earned:'150',xp:'5',seconds:60};
 f.reply({code:'replayed',shift:{...ended,shiftId:'b'.repeat(32)},report});f.fire(UI+'ready');
 assert.deepEqual(JSON.parse(f.views.at(-1).calls.at(-1)[1]),{code:'notReady',shift:null});
 f.fire(UI+'close');f.advance(1200);f.office.interact();assert.equal(f.requests.at(-1)[0],NS+'officeReport');
 f.mp.players.local={...f.player};f.reply({code:'replayed',shift:ended,report});assert.equal(f.views.at(-1).destroyed,true);
 f.advance(1200);f.office.interact();assert.equal(f.requests.at(-1)[0],NS+'officeOpen');
 assert.equal(f.requests.filter(a=>a[0]===NS+'officeEnd').length,1);
});

test('report lookup of still active original shift never resubmits end, permits independent fresh open',()=>{
 const f=fixture();f.fire(NS+'officeLocation',JSON.stringify(point));f.fire('regal:characters:state','{"status":"selected","characterId":"1"}');
 f.office.interact();f.reply({code:'ready',shift});f.fire(UI+'ready');f.fire(UI+'end');f.reply({code:'unavailable'});
 f.fire(UI+'close');f.advance(1200);f.office.interact();assert.equal(f.requests.at(-1)[0],NS+'officeReport');
 f.reply({code:'notEnded',shift});f.fire(UI+'ready');assert.equal(JSON.parse(f.views.at(-1).calls.at(-1)[1]).code,'notReady');
 f.fire(UI+'close');f.advance(1200);f.office.interact();assert.equal(f.requests.at(-1)[0],NS+'officeOpen');
 assert.equal(f.requests.filter(a=>a[0]===NS+'officeEnd').length,1);
});

test('DOM-ready and draw reprove exact view after native and browser callbacks without leaking report or focus',()=>{
 for(const boundary of ['distance','health','call-getter','generation']){
  const f=fixture();f.fire(NS+'officeLocation',JSON.stringify(point));f.fire('regal:characters:state','{"status":"selected","characterId":"1"}');
  f.office.interact();f.reply({code:'ready',shift});f.fire(UI+'ready');f.fire(UI+'end');f.advance(8001);
  f.office.interact();f.reply({code:'replayed',shift:{...shift,state:'ended',endedAt:'2026-12-22T13:01:00Z'},report:{deliveries:1,earned:'150',xp:'5',seconds:60}});
  const view=f.views.at(-1);
  if(boundary==='distance')f.player.position={x:100,y:2,z:3};
  else if(boundary==='health')f.player.getHealth=()=>{f.mp.players.local={...f.player};return 200;};
  else if(boundary==='generation')f.fire('regal:characters:state','{"status":"selected","characterId":"2"}');
  else {const send=view.call;Object.defineProperty(view,'call',{get(){f.mp.players.local={...f.player};return send;}});}
  f.fire(UI+'ready');assert.equal(view.calls.length,0,boundary);assert.equal(view.destroyed,true,boundary);assert.equal(f.mp.gui.cursor.visible,false,boundary);
 }
});
