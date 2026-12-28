'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const install=require('../client_packages/regal/jobs-client');const NS='regal:jobs:',UI='regal:jobsUI:';
const result=JSON.stringify({status:'ready',jobs:[{id:'courier',office:{x:1,y:2,z:3,dimension:0}}]});
function fixture(canMarkTrial=()=>true){const events=new Map(),keys=new Map(),requests=[],views=[],locks=[],waypoints=[],blips=[],pauses=[],timers=new Map();let now=1000,id=0,locked=false,paused=false;
 const player={nativeHealth:200,getHealth(){return this.nativeHealth;},isDead(){return this.nativeHealth<=0;},dimension:0,isTypingInTextChat:false};const mp={events:{add:(k,v)=>events.set(k,v),callRemote:(...a)=>requests.push(a)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:player},gui:{cursor:{visible:false,show(a){this.visible=a;}},chat:{active:false,push(){}}},game:{ui:{isPauseMenuActive:()=>paused,setPauseMenuActive:v=>{paused=v;pauses.push(v);},isTextChatActive:()=>false,setNewWaypoint:(...a)=>waypoints.push(a)}},Vector3:function(x,y,z){Object.assign(this,{x,y,z});},blips:{new(sprite,point,options){const blip={sprite,point,options,handle:1,display:null,destroyed:false,setDisplay(n){this.display=n;},destroy(){this.destroyed=true;}};blips.push(blip);return blip;}},browsers:{new(url){const b={url,calls:[],destroyed:false,call:(...a)=>b.calls.push(a),destroy:()=>{b.destroyed=true;}};views.push(b);return b;}}};
 const sample=install(mp,(name,yes)=>{locks.push([name,yes]);},()=>locked,()=>now,{set:(cb,ms)=>{timers.set(++id,{cb,ms});return id;},clear:id=>timers.delete(id)},canMarkTrial);
 return {sample,mp,player,events,requests,views,locks,waypoints,blips,pauses,pause:v=>{paused=v;},fire:(k,...a)=>events.get(k)?.(...a),key:()=>keys.get(0x72)(),lock:v=>{locked=v;},advance:ms=>{now+=ms;for(const [id,t] of [...timers])if(t.ms<=ms&&timers.has(id)){timers.delete(id);t.cb();}}};}
function available(f){f.fire(NS+'available');f.fire('regal:characters:state','{"status":"selected"}');}
test('F3 waits for server available and selected character; no open while chat or modal active',()=>{const f=fixture();f.key();f.fire(NS+'available');f.key();assert.equal(f.requests.length,0);f.fire('regal:characters:state','{"status":"selected"}');f.lock(true);f.key();f.lock(false);f.player.isTypingInTextChat=true;f.key();assert.equal(f.requests.length,0);f.player.isTypingInTextChat=false;f.key();assert.equal(f.requests[0][0],NS+'request');assert.equal(f.views.length,0);});
test('accepts correlated office response and routes only to server point, then releases cursor',()=>{const f=fixture();available(f);f.key();const id=f.requests[0][1];f.fire(NS+'result','wrong',result);assert.equal(f.views.length,0);f.fire(NS+'result',id,result);assert.equal(f.views.length,1);const b=f.views[0];assert.equal(b.url,'http://package/regal/jobs/index.html');assert.equal(b.calls.length,0);f.fire(UI+'ready');assert.deepEqual(JSON.parse(b.calls[0][1]),{status:'ready',job:'courier',nativeMap:true});f.fire(UI+'mark',100,200);assert.equal(f.waypoints.length,0);f.fire(UI+'mark');assert.deepEqual(f.waypoints,[[1,2]]);assert.deepEqual(f.locks,[['jobs',true],['jobs',false]]);assert.equal(f.mp.gui.cursor.visible,false);assert.equal(b.destroyed,true);});
test('stale result, wrong dimension, browser failure, and auth reset do not navigate or leave controls locked',()=>{for(const scenario of ['timeout','dimension','auth','failure']){const f=fixture();available(f);f.key();const id=f.requests[0][1];if(scenario==='timeout'){f.advance(9000);f.fire(NS+'result',id,result);assert.equal(f.views.length,0);}else{f.fire(NS+'result',id,result);f.fire(UI+'ready');if(scenario==='dimension')f.player.dimension=1;else if(scenario==='auth')f.fire('regal:auth:open');else f.fire('browserLoadingFailed',f.views[0]);f.fire(UI+'mark');assert.equal(f.waypoints.length,0);assert.equal(f.mp.gui.cursor.visible,false);assert.equal(f.views[0].destroyed,true);}}});
test('dead player cannot open; a stale directory snapshot cannot navigate',()=>{const f=fixture();available(f);f.player.nativeHealth=0;f.key();assert.equal(f.requests.length,0);f.player.nativeHealth=200;f.key();f.fire(NS+'result',f.requests[0][1],result);f.fire(UI+'ready');f.advance(31000);f.fire(UI+'mark');assert.equal(f.waypoints.length,0);assert.equal(f.views[0].destroyed,true);});

function open(f){available(f);f.key();f.fire(NS+'result',f.requests[0][1],result);f.fire(UI+'ready');}
test('native directory opens after CEF focus unlock with server-only selectable main-map blip and no automatic waypoint',()=>{
 const f=fixture();open(f);f.fire(UI+'map',999,999);assert.equal(f.blips.length,0);f.lock(true);
 f.fire(UI+'map');assert.equal(f.views[0].destroyed,true);assert.equal(f.mp.gui.cursor.visible,false);
 f.fire('render');assert.equal(f.blips.length,0);f.lock(false);f.fire('render');
 assert.equal(f.blips.length,1);const b=f.blips[0];assert.deepEqual({...b.point},{x:1,y:2,z:3});assert.equal(b.options.dimension,0);assert.equal(b.display,3);
 assert.deepEqual(f.pauses,[true]);assert.deepEqual(f.waypoints,[]);f.fire('render');assert.equal(b.destroyed,false);
 f.pause(false);f.fire('render');assert.equal(b.destroyed,true);
});
test('native directory cleans markers on reset or changed dimension, and never opens a stale/invalid request',()=>{
 for(const mode of ['auth','dimension','dead','expired','before-render']){const f=fixture();open(f);
 if(mode==='expired'){f.advance(31000);f.fire(UI+'map');f.fire('render');assert.equal(f.blips.length,0);continue;}
 f.fire(UI+'map');if(mode!=='before-render'){f.fire('render');assert.equal(f.blips.length,1);}
 if(mode==='auth'||mode==='before-render')f.fire('regal:auth:open');else if(mode==='dimension')f.player.dimension=1;else f.player.nativeHealth=0;
 f.fire('render');assert.equal(f.blips.filter(b=>!b.destroyed).length,0);if(mode==='before-render')assert.deepEqual(f.pauses,[]);
 }
});
test('unavailable native API is omitted, while direct GPS remains available',()=>{
 const f=fixture();delete f.mp.game.ui.setPauseMenuActive;open(f);assert.equal(JSON.parse(f.views[0].calls[0][1]).nativeMap,false);
 f.fire(UI+'map');assert.equal(f.views[0].destroyed,false);f.fire(UI+'mark');assert.deepEqual(f.waypoints,[[1,2]]);
});

test('failed or delayed native blip/pause never leaks a temporary marker or a route',()=>{
 for(const mode of ['handle','throw','pause-timeout']){const f=fixture();open(f);
 const create=f.mp.blips.new;f.mp.blips.new=(...args)=>{const b=create(...args);if(mode==='handle')b.handle=0;if(mode==='throw')b.setDisplay=()=>{throw Error('native');};return b;};
 if(mode==='pause-timeout')f.mp.game.ui.setPauseMenuActive=()=>{};
 f.fire(UI+'map');f.fire('render');assert.equal(f.blips.length,1);f.advance(2100);f.fire('render');
 assert.equal(f.blips[0].destroyed,true);assert.deepEqual(f.waypoints,[]);assert.deepEqual(f.pauses,[]);
 }
});

test('F3 school category routes only to confirmed instructor point and E sends one-use in-person category selection',()=>{
 const f=fixture(),schools=[{category:'A',office:{x:10,y:20,z:30,dimension:0}},{category:'B',office:{x:40,y:50,z:30,dimension:0}}];
 available(f);f.fire('regal:school:locations',JSON.stringify(schools));f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',jobs:[],schools}));f.fire(UI+'ready');
 const d=JSON.parse(f.views[0].calls[0][1]);assert.deepEqual(d.schools,[{category:'A'},{category:'B'}]);
 f.fire(UI+'mark','fake');assert.deepEqual(f.waypoints,[]);f.fire(UI+'mark','B');assert.deepEqual(f.waypoints,[[40,50]]);
 f.player.position=schools[1].office;assert.equal(f.sample(),true);f.sample.interact();const req=f.requests.at(-1);assert.equal(req[0],'regal:school:officeOpen');
 f.fire('regal:school:officeResult','wrong',JSON.stringify({status:'ready',schools:[{...schools[1],licensed:false}]}));assert.equal(f.views.length,1);
 f.fire('regal:school:officeResult',req[1],JSON.stringify({status:'ready',schools:[{...schools[1],licensed:false}]}));f.fire(UI+'ready');assert.equal(JSON.parse(f.views.at(-1).calls[0][1]).mode,'exam');
 const n=f.requests.length;f.fire(UI+'startExam','A');assert.equal(f.requests.length,n);f.fire(UI+'startExam','B');assert.deepEqual(f.requests.at(-1),['regal:school:officeStart',req[1],'B']);f.fire(UI+'startExam','B');assert.equal(f.requests.length,n+1);
});
test('opt-in embedded map carries only correlated current-dimension server points, not CEF coordinates',()=>{
 const f=fixture();f.player.position={x:4,y:5,z:6};
 available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',embeddedMap:true,jobs:[{id:'courier',office:{x:1,y:2,z:3,dimension:0}}],schools:[{category:'A',office:{x:11,y:12,z:13,dimension:0}},{category:'B',office:{x:21,y:22,z:23,dimension:1}}]}));f.fire(UI+'ready');
 const d=JSON.parse(f.views[0].calls[0][1]);assert.deepEqual(d.mapPoints,[{id:'courier',label:'Курьер',x:1,y:2,z:3,dimension:0},{id:'school:A',label:'Автошкола A',x:11,y:12,z:13,dimension:0}]);
 assert.deepEqual(d.mapPlayer,{x:4,y:5,z:6,dimension:0});
 f.fire(UI+'mark','B');assert.equal(f.waypoints.length,0);f.fire(UI+'mark','A');assert.deepEqual(f.waypoints,[[11,12]]);
});
test('road metadata is carried only in the correlated opt-in map snapshot',()=>{
 const f=fixture(),layer={width:800,height:600,minX:-400,maxX:400,minY:-300,maxY:300,attribution:'Fixture',sha256:'a'.repeat(64)};
 available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',embeddedMap:true,roadLayer:layer,jobs:[{id:'courier',office:{x:1,y:2,z:3,dimension:0}}]}));f.fire(UI+'ready');
 assert.deepEqual(JSON.parse(f.views[0].calls[0][1]).roadLayer,layer);
});

test('construction directory routes only exact authorized ID, supports native map, retains courier route',()=>{
 const f=fixture(),builder={id:'construction',office:{x:21,y:22,z:23,dimension:0},uniform:true};
 const both=JSON.stringify({status:'ready',jobs:[JSON.parse(result).jobs[0],builder],embeddedMap:true});
 available(f);f.key();f.fire(NS+'result',f.requests[0][1],both);f.fire(UI+'ready');
 const snap=JSON.parse(f.views[0].calls[0][1]);assert.equal(snap.job,'courier');assert.equal(snap.construction.uniform,true);
 assert.ok(snap.mapPoints.some(p=>p.id==='construction'&&p.x===21));
 f.fire(UI+'mark','construction',99);assert.equal(f.waypoints.length,0);
 f.fire(UI+'mark','unknown');assert.equal(f.waypoints.length,0);
 f.fire(UI+'mark','construction');assert.deepEqual(f.waypoints,[[21,22]]);
 f.advance(1200);f.key();f.fire(NS+'result',f.requests.at(-1)[1],JSON.stringify({status:'ready',jobs:[builder]}));f.fire(UI+'ready');
 assert.equal(JSON.parse(f.views.at(-1).calls[0][1]).job,null);f.fire(UI+'mark');assert.equal(f.waypoints.length,1);
 f.fire(UI+'map','construction');f.fire('render');assert.equal(f.blips.at(-1).point.x,21);assert.deepEqual(f.pauses,[true]);
});
test('construction directory rejects duplicates, invalid uniform/dimension and unknown types',()=>{
 const builder={id:'construction',office:{x:21,y:22,z:23,dimension:0},uniform:false};
 for(const jobs of [[builder,builder],[{...builder,id:'unknown'}],[{...builder,uniform:'true'}],[{...builder,office:{...builder.office,dimension:1}}]]){
  const f=fixture();available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',jobs}));assert.equal(f.views.length,0);
 }
});
test('trial directory is distinct from full office and GPS marks only its actual pickup',()=>{
 const f=fixture();available(f);f.key();const id=f.requests[0][1];
 f.fire(NS+'result',id,JSON.stringify({status:'ready',jobs:[{id:'trial-courier',pickup:{x:7,y:8,z:9,dimension:0}}]}));
 f.fire(UI+'ready');assert.deepEqual(JSON.parse(f.views[0].calls[0][1]),{status:'ready',job:'trial-courier',nativeMap:true,trialRouteEnabled:true});
 f.fire(UI+'mark',10,20);assert.equal(f.waypoints.length,0);f.fire(UI+'mark');assert.deepEqual(f.waypoints,[[7,8]]);
});
test('actual directory CEF distinguishes trial pickup from full courier office',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),elements=new Map(),events=new Map(),commands=[];
 function node(){return {style:{setProperty(){}},classList:{toggle(){}},setAttribute(){},querySelector(){return node();},addEventListener(name,fn){this[name]=fn;}};}
 const document={getElementById:id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);},documentElement:node(),body:node(),addEventListener(){}};
 const sandbox={document,innerWidth:1440,innerHeight:810,addEventListener(){},mp:{events:{add:(n,f)=>events.set(n,f)},trigger:(...a)=>commands.push(a)}};sandbox.window=sandbox;vm.createContext(sandbox);
 vm.runInContext(fs.readFileSync(require.resolve('../client_packages/regal/jobs/app.js'),'utf8'),sandbox);
 events.get(UI+'state')(JSON.stringify({status:'ready',job:'trial-courier',nativeMap:true,trialRouteEnabled:true}));assert.equal(elements.get('title').textContent,'Пробная доставка');assert.match(elements.get('description').textContent,/точке выдачи/);assert.equal(elements.get('mark').textContent,'Отметить точку выдачи');elements.get('mark').click();assert.deepEqual(commands.at(-1),[UI+'mark']);
 events.get(UI+'state')(JSON.stringify({status:'ready',job:'courier',nativeMap:true}));assert.equal(elements.get('title').textContent,'Курьер');assert.equal(elements.get('mark').textContent,'Отметить офис на карте');
});
test('trial GPS fails closed if current courier pickup no longer confirmed',()=>{
 let canMark=true;const f=fixture(()=>canMark);available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',jobs:[{id:'trial-courier',pickup:{x:7,y:8,z:9,dimension:0}}]}));f.fire(UI+'ready');canMark=false;
 f.fire(UI+'mark');assert.deepEqual(f.waypoints,[]);assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).trialRouteEnabled,false);
 f.fire(UI+'map');assert.equal(f.blips.length,0);
});

test('trial GPS and deferred native map both pass exact stored pickup to the live courier gate',()=>{
 const pickup={x:7,y:8,z:9,dimension:0},checks=[];let expected=pickup;
 const f=fixture(p=>{checks.push(p);return p?.x===expected.x&&p?.y===expected.y&&p?.z===expected.z&&p?.dimension===expected.dimension;});
 available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',jobs:[{id:'trial-courier',pickup}]}));f.fire(UI+'ready');
 assert.equal(JSON.parse(f.views[0].calls[0][1]).trialRouteEnabled,true);
 f.fire(UI+'map');assert.equal(f.views[0].destroyed,true);expected={...pickup,x:8};f.fire('render');assert.equal(f.blips.length,0);assert.deepEqual(f.pauses,[]);
 assert.ok(checks.length>=3);assert.ok(checks.every(p=>JSON.stringify(p)===JSON.stringify(pickup)));
});

test('main F3 trial delivery supports real embedded pickup scheme without road assets or client supplied coordinates',()=>{
 const f=fixture();f.player.position={x:11,y:12,z:13};available(f);f.key();
 const pickup={x:7,y:8,z:9,dimension:0};
 f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',embeddedMap:true,jobs:[{id:'trial-courier',pickup}]}));
 assert.equal(f.views.length,1);f.fire(UI+'ready');const d=JSON.parse(f.views[0].calls[0][1]);
 assert.deepEqual(d.mapPoints,[{id:'courier',label:'Выдача посылки',...pickup}]);assert.deepEqual(d.mapPlayer,{x:11,y:12,z:13,dimension:0});assert.equal(d.roadLayer,undefined);
 f.fire(UI+'mark',999,999);assert.deepEqual(f.waypoints,[]);f.fire(UI+'mark');assert.deepEqual(f.waypoints,[[7,8]]);
});
test('trial embedded map rejects road-layer and mixed entries and withholds marker if current route is not available',()=>{
 const pickup={x:7,y:8,z:9,dimension:0};
 for(const extra of [{roadLayer:{}},{schools:[{category:'A',office:pickup}]}]){
  const f=fixture();available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',embeddedMap:true,jobs:[{id:'trial-courier',pickup}],...extra}));assert.equal(f.views.length,0);
 }
 const f=fixture(()=>false);available(f);f.key();f.fire(NS+'result',f.requests[0][1],JSON.stringify({status:'ready',embeddedMap:true,jobs:[{id:'trial-courier',pickup}]}));f.fire(UI+'ready');
 assert.equal(f.views.length,1);const state=JSON.parse(f.views[0].calls[0][1]);assert.equal(state.trialRouteEnabled,false);assert.equal(state.mapPoints,undefined);f.fire(UI+'mark');assert.deepEqual(f.waypoints,[]);
});
