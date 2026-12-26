'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
const root=path.join(__dirname,'../packages/rp'),NS='regal:phonePreview:',UI='regal:phoneUI:';
const env={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_OWNED_CARS_READ_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_CASH_HUD_ENABLED:'1'};
const config={bind:'127.0.0.1',announce:false,port:22005};
function boot(e,conf,store,identity='alice'){
 const events=new Map(),commands=new Map(),output=[],chat=[],remote=[],clientEvents=new Map(),keys=new Map(),browsers=[],waypoints=[],connections=[];let now=100000;
 class Clock extends Date{static now(){return now;}}
 const emit=(n,...a)=>{for(const f of clientEvents.get(n)||[])f(...a);};
 const player={id:1,rgscId:'6062',health:100,dimension:0,position:{x:0,y:0,z:30},vehicle:null,spawn(){},outputChatBox:s=>chat.push(s),call:(n,a)=>{output.push([n,...a]);emit(n,...a);}};
 const mp={events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(n,f){commands.set(n,f);}},players:{exists:p=>p===player,at:id=>id===1?player:null},Vector3:class{},joaat:()=>101};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},Date:Clock,console:{warn(){},error(){}},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/database')return {connect:(...args)=>{assert.ok(store,'boot must not query DB');connections.push(args);return {store:async()=>store};}};
  if(k==='./qa/diagnostics'){const d=require(path.join(root,k));return {...d,marker:()=>{}};}
  if(k==='./accounts/store')return {loader:()=>async()=>({login:async()=>identity})};
  const real=require(path.join(root,k));
  if(k==='./phone/preview-session'||k==='./vehicles/owned-cars-command')return {...real,install:(m,o)=>real.install(m,{...o,now:()=>now})};
  return real;
 },setInterval:()=>1,clearInterval(){}});
 const fire=async(n,...a)=>{for(const f of events.get(n)||[])await f(player,...a);};
 const cursor={visible:false,show(_,v){this.visible=v;}},localPlayer={id:player.id,getHealth:()=>200,isDead:()=>false,dimension:0,position:player.position,vehicle:null,isTypingInTextChat:false},native={players:{local:localPlayer},events:{add(n,f){clientEvents.set(n,[...(clientEvents.get(n)||[]),f]);},callRemote(...a){remote.push(a);}},keys:{bind(k,down,f){keys.set(k,f);}},gui:{cursor,chat:{push(){}}},game:{ui:{isPauseMenuActive:()=>false,setNewWaypoint:(x,y)=>waypoints.push([x,y])}},browsers:{new(url){const b={url,calls:[],inputEnabled:false,mouseInputEnabled:false,call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 let timer=0;
 function startClient(){vm.runInNewContext(fs.readFileSync(path.join(root,'../../client_packages/index.js'),'utf8'),{mp:native,Date:Clock,setTimeout:()=>++timer,clearTimeout(){},setInterval:()=>++timer,clearInterval(){}});}
 const drain=async()=>{while(remote.length){const [n,...a]=remote.shift();await fire(n,...a);}};
 return {player,mp,native,events,commands,output,chat,remote,keys,browsers,waypoints,connections,cursor,emit,fire,startClient,drain,advance:ms=>now+=ms};
}
test('closed preview flags require existing private auth profile and no help command in any mode',()=>{
 for(const [e,c,expected] of [[env,config,true],[{...env,REGAL_OWNED_CARS_READ_ENABLED:'0',REGAL_PHONE_PREVIEW_ENABLED:'0'},config,false],[{...env,REGAL_AUTH_ENABLED:'0'},config,false],[env,{...config,announce:true},false],[{...env,REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/postgres'},config,false],[{...env,REGAL_QA_DIAGNOSTICS_ENABLED:'1'},config,false]]){
  const b=boot(e,c,null);assert.equal(b.commands.has('mycars'),expected);assert.equal(b.events.has(NS+'open'),expected);
  assert.equal(b.commands.has('help'),false);
 }
});
test('actual boot plus generated client opens approved phone only after auth, lists real owned cars and releases focus',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const a=(await store.create('alice','a','Анна','Зорина')).id;const b=boot(env,config,store);b.startClient();
 b.keys.get(0x26)();await b.drain();assert.equal(b.browsers.some(x=>x.url.includes('/phone/')),false);
 b.advance(1000);await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',a);b.emit('render');await b.drain();
 b.advance(1000);b.keys.get(0x26)();await b.drain();const phone=b.browsers.find(x=>x.url.includes('/phone/'));assert.ok(phone,'approved phone browser actually created by generated client');b.emit('browserDomReady',phone);
 const state=()=>{const [,g,raw]=phone.calls.filter(x=>x[0]===UI+'state').at(-1);return {g,...JSON.parse(raw)};};
 const action=async(name,...args)=>{const s=state();b.emit(UI+'action',s.g,s.seq,name,...args);await b.drain();};
 assert.equal(state().kind,'lock');await action('unlock');assert.equal(state().kind,'home');await action('garage');assert.equal(state().kind,'list');assert.deepEqual(state().vehicles,[]);await action('close');b.emit('render');assert.equal(phone.destroyed,true);assert.equal(b.cursor.visible,false);
 b.advance(1000);await b.commands.get('mycars')(b.player,'');assert.ok(b.chat.includes('Нет личных автомобилей.'));
 assert.equal(b.events.has('regal:phoneUI:command'),false);assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_owned_vehicles')).rows[0].n,0);
});

test('closed actual trial courier is reachable through generated F3 directory and exact native waypoint',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const id=(await store.create('alice','a','Анна','Зорина')).id;const trial={...env,REGAL_COURIER_ENABLED:'1'};
 for(const [e,conf] of [[{...trial,REGAL_COURIER_ENABLED:'0'},config],[trial,{...config,announce:true}],[{...trial,REGAL_COURIER_ROUTE:'invalid'},config]]){
  const b=boot(e,conf,null);assert.equal(b.events.has('regal:jobs:request'),false);
 }
 const b=boot(trial,config,store);b.startClient();assert.equal(b.events.get('regal:jobs:request')?.length,1);
 b.keys.get(0x72)();await b.drain();assert.equal(b.browsers.some(x=>x.url.includes('/jobs/')),false);
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();const hud=b.browsers.find(x=>x.url.includes('/hud/'));assert.ok(hud);b.emit('browserDomReady',hud);await b.drain();b.advance(1500);
 b.keys.get(0x72)();await b.drain();const jobs=b.browsers.find(x=>x.url.includes('/jobs/'));assert.ok(jobs,'real installed trial directory creates browser');b.emit('regal:jobsUI:ready');
 assert.ok(jobs.calls.some(x=>x[0]==='regal:jobsUI:state'),'directory sends real state');
 b.emit('regal:jobsUI:mark');const p=require('../packages/rp/characters/spawns').position('airport');assert.deepEqual(b.waypoints,[[p.x,p.y]]);assert.equal(jobs.destroyed,true);assert.equal(b.cursor.visible,false);assert.equal(b.events.has('regal:jobs:officeStart'),false);
});

const qaEnv={REGAL_AUTH_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32),REGAL_QA_CASH_HUD_ENABLED:'1',REGAL_QA_PHONE_PREVIEW_ENABLED:'1',REGAL_QA_GROUND_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1'};
const qaConfig={bind:'127.0.0.1',announce:false,port:22105};
test('isolated QA boot registers gated existing systems without ordinary fallback or opening a DB on startup',()=>{
 const ok=boot(qaEnv,qaConfig,null);for(const n of [NS+'open','regal:cash:request','regal:inventory:groundDrop'])assert.equal(ok.events.has(n),true,n);assert.deepEqual(ok.connections,[]);assert.equal(ok.commands.has('mycars'),false);
 for(const [e,c] of [[{...qaEnv,REGAL_QA_BOOT_ID:undefined},qaConfig],[{...qaEnv,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},qaConfig],[qaEnv,{...qaConfig,announce:true}],[qaEnv,{...qaConfig,port:22005}],[{...qaEnv,REGAL_QA_CASH_HUD_ENABLED:'0',REGAL_QA_PHONE_PREVIEW_ENABLED:'0',REGAL_QA_GROUND_ENABLED:'0',REGAL_CASH_HUD_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_GROUND_ENABLED:'1'},qaConfig]]){
  const b=boot(e,c,null);for(const n of [NS+'open','regal:cash:request','regal:inventory:groundDrop'])assert.equal(b.events.has(n),false,n);assert.deepEqual(b.connections,[]);
 }
});
test('isolated QA generated phone, selected cash capability and own nearby use the dedicated store and deny unlisted account',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 for(const owner of ['account:7','account:8']){
  const id=(await store.create(owner,'seed',owner==='account:7'?'Анна':'Ирина','Зорина')).id;const b=boot(qaEnv,qaConfig,store,owner);b.startClient();
  b.keys.get(0x26)();await b.drain();assert.equal(b.browsers.some(x=>x.url.includes('/phone/')),false);
  await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();
  const selected=b.output.filter(x=>x[0]==='regal:characters:state').map(x=>JSON.parse(x[1])).find(x=>x.status==='selected');assert.equal(selected?.characterId,id);assert.equal(selected.cashHud===true,owner==='account:7');
  assert.ok(b.connections.length>0&&b.connections.every(x=>x[0]===qaEnv.REGAL_QA_DATABASE_URL&&x[2]===true));
  b.advance(1000);b.keys.get(0x26)();await b.drain();const phone=b.browsers.find(x=>x.url.includes('/phone/'));
  if(owner==='account:7'){
   assert.ok(phone);b.emit('browserDomReady',phone);const state=()=>{const [,g,raw]=phone.calls.filter(x=>x[0]===UI+'state').at(-1);return {g,...JSON.parse(raw)};};const action=async(name)=>{const s=state();b.emit(UI+'action',s.g,s.seq,name);await b.drain();};
   assert.equal(state().kind,'lock');await action('unlock');await action('garage');assert.equal(state().kind,'list');assert.deepEqual(state().vehicles,[]);await action('close');b.emit('render');assert.equal(phone.destroyed,true);assert.equal(b.cursor.visible,false);
  }else assert.equal(phone,undefined);
  b.advance(6000);await b.fire('regal:cash:request','qa-balance');const balance=b.output.filter(x=>x[0]==='regal:cash:result'&&x[1]==='qa-balance');if(owner==='account:7')assert.deepEqual(JSON.parse(balance[0][2]),{kind:'balance',amount:'0'});else assert.deepEqual(balance,[]);
  await b.fire('regal:inventory:requestOpen');const open=b.output.filter(x=>x[0]==='regal:inventory:open').at(-1);assert.equal(open[1]===true,owner==='account:7');await b.fire('regal:inventory:read','qa-nearby');const view=JSON.parse(b.output.filter(x=>x[0]==='regal:inventory:state').at(-1)[1]);assert.equal(view.status,'ready');if(owner==='account:7')assert.deepEqual(view.ground,{status:'ready',items:[]});else assert.equal(view.ground,undefined);
 }
});

test('actual selected spawn projects the durable backpack on the local ped even when server clothing stays empty',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const bag=require('../packages/rp/inventory/backpack'),movement=require('../packages/rp/inventory/move');
 const id=(await store.create('alice','bag','Анна','Зорина')).id;await bag.prepareBackpacks(c);assert.equal((await bag.claim(c,'alice',id)).code,'granted');
 const before=await movement.snapshot(c,'alice',id,false,true);assert.equal((await bag.mutate(c,'alice',id,'wear','wear',before.version,[1])).code,'equipped');
 const saved=await movement.snapshot(c,'alice',id,false,true);
 const cfg={...env,REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1',REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1'};
 const b=boot(cfg,config,store);let slot=[0,0,0],calls=0;
 b.player.getClothes=()=>({drawable:0,texture:0,palette:0});b.player.setClothes=()=>{};
 Object.assign(b.native.players.local,{handle:42,model:101,getDrawableVariation:()=>slot[0],getTextureVariation:()=>slot[1],getPaletteVariation:()=>slot[2],
   getNumberOfDrawableVariations:()=>111,getNumberOfTextureVariations:()=>10,isComponentVariationValid:()=>true,
   setComponentVariation:(component,...v)=>{assert.equal(component,5);calls++;slot=v;}});
 b.native.game.joaat=()=>101;b.startClient();
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture',require('node:crypto').randomBytes(12).toString('hex'));b.emit('regal:ui:ready');await b.drain();
 await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();
 // SQL-backed spawn refresh is asynchronous; wait only for the actual private event.
 const deadline=Date.now()+2000;
 while(!b.output.some(x=>x[0]==='regal:backpackVisual:state')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 const selected=JSON.parse(b.output.find(x=>x[0]==='regal:characters:state'&&JSON.parse(x[1]).status==='selected')[1]);
 const visual=JSON.parse(b.output.find(x=>x[0]==='regal:backpackVisual:state')[1]);
 assert.equal(visual.epoch,selected.backpackVisualEpoch);assert.deepEqual(Object.keys(visual).sort(),['epoch','sequence','show']);assert.equal(visual.show,true);
 assert.deepEqual(slot,[53,9,0]);assert.equal(calls,1);
 assert.deepEqual(await movement.snapshot(c,'alice',id,false,true),saved);
 assert.equal(b.events.has('regal:backpackVisual:state'),false);
});
