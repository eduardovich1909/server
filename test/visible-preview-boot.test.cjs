'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
const root=path.join(__dirname,'../packages/rp'),NS='regal:phonePreview:',UI='regal:phoneUI:';
const env={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_OWNED_CARS_READ_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_CASH_HUD_ENABLED:'1'};
const config={bind:'127.0.0.1',announce:false,port:22005};
function boot(e,conf,store,identity='alice',poolSupported=true){
 const events=new Map(),commands=new Map(),output=[],chat=[],remote=[],clientEvents=new Map(),keys=new Map(),browsers=[],waypoints=[],connections=[];let now=100000;
 class Clock extends Date{static now(){return now;}}
 const emit=(n,...a)=>{for(const f of clientEvents.get(n)||[])f(...a);};
 const player={id:1,rgscId:'6062',health:100,dimension:0,position:{x:0,y:0,z:30},vehicle:null,spawn(){},outputChatBox:s=>chat.push(s),call:(n,a)=>{output.push([n,...a]);emit(n,...a);}};
 const mp={events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(n,f){commands.set(n,f);}},players:{exists:p=>p===player,at:id=>id===1?player:null},Vector3:class{},joaat:()=>101};
 if(!poolSupported)delete mp.players.at;
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},Date:Clock,console:{warn(){},error(){}},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/database')return {connect:(...args)=>{assert.ok(store,'boot must not query DB');connections.push(args);return {store:async()=>store};}};
  if(k==='./qa/diagnostics'){const d=require(path.join(root,k));return {...d,marker:()=>{}};}
  if(k==='./accounts/store')return {loader:()=>async()=>({login:async()=>identity})};
  const real=require(path.join(root,k));
  if(k==='./phone/preview-session')return {...real,install:(m,o)=>real.install(m,{...o,now:()=>now})};
  return real;
 },setInterval:()=>1,clearInterval(){}});
 const fire=async(n,...a)=>{for(const f of events.get(n)||[])await f(player,...a);};
 const cursor={visible:false,show(_,v){this.visible=v;}},localPlayer={id:player.id,getHealth:()=>200,isDead:()=>false,dimension:0,position:player.position,vehicle:null,isTypingInTextChat:false},native={players:{local:localPlayer},events:{add(n,f){clientEvents.set(n,[...(clientEvents.get(n)||[]),f]);},callRemote(...a){remote.push(a);}},keys:{bind(k,down,f){keys.set(k,f);}},gui:{cursor,chat:{push(){}}},game:{ui:{isPauseMenuActive:()=>false,setNewWaypoint:(x,y)=>waypoints.push([x,y])}},browsers:{new(url){const b={url,calls:[],inputEnabled:false,mouseInputEnabled:false,call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 let timer=0;
 function startClient(){vm.runInNewContext(fs.readFileSync(path.join(root,'../../client_packages/index.js'),'utf8'),{mp:native,Date:Clock,setTimeout:()=>++timer,clearTimeout(){},setInterval:()=>++timer,clearInterval(){}});}
 const drain=async()=>{while(remote.length){const [n,...a]=remote.shift();await fire(n,...a);}};
 return {player,mp,native,events,commands,output,chat,remote,keys,browsers,waypoints,connections,cursor,emit,fire,startClient,drain,advance:ms=>now+=ms};
}
test('closed preview flags require existing private auth profile and never register retired player chat commands',()=>{
 assert.equal(Object.hasOwn(require('../packages/rp/gameplay-flags.json'),'REGAL_OWNED_CARS_READ_ENABLED'),false);
 for(const [e,c,expected] of [[env,config,true],[{...env,REGAL_OWNED_CARS_READ_ENABLED:'0',REGAL_PHONE_PREVIEW_ENABLED:'0'},config,false],[{...env,REGAL_PHONE_PREVIEW_ENABLED:'0'},config,false],[{...env,REGAL_OWNED_CARS_READ_ENABLED:'0'},config,true],[{...env,REGAL_AUTH_ENABLED:'0'},config,false],[env,{...config,announce:true},false],[{...env,REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/postgres'},config,false],[{...env,REGAL_QA_DIAGNOSTICS_ENABLED:'1'},config,false]]){
  const b=boot(e,c,null);assert.equal(b.commands.has('mycars'),false);assert.equal(b.events.has(NS+'open'),expected);assert.deepEqual(b.connections,[]);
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
 assert.equal(b.commands.has('mycars'),false);
 assert.equal(b.events.has('regal:phoneUI:command'),false);assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_owned_vehicles')).rows[0].n,0);
});

test('closed actual trial courier is reachable through generated F3 directory and exact native waypoint',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const id=(await store.create('alice','a','Анна','Зорина')).id;const trial={...env,REGAL_COURIER_ENABLED:'1'};
 for(const [e,conf] of [[{...trial,REGAL_COURIER_ENABLED:'0'},config],[trial,{...config,announce:true}],[{...trial,REGAL_COURIER_ROUTE:'invalid'},config]]){
  const b=boot(e,conf,null);assert.equal(b.events.has('regal:jobs:request'),false);
 }
 const b=boot({...trial,REGAL_DELIVERY_EMBEDDED_MAP_ENABLED:require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_EMBEDDED_MAP_ENABLED?'1':'0'},config,store);b.startClient();assert.equal(b.events.get('regal:jobs:request')?.length,1);
 b.keys.get(0x72)();await b.drain();assert.equal(b.browsers.some(x=>x.url.includes('/jobs/')),false);
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();const hud=b.browsers.find(x=>x.url.includes('/hud/'));assert.ok(hud);b.emit('browserDomReady',hud);await b.drain();b.advance(1500);
 b.keys.get(0x72)();await b.drain();const jobs=b.browsers.find(x=>x.url.includes('/jobs/'));assert.ok(jobs,'real installed trial directory creates browser');b.emit('regal:jobsUI:ready');
 assert.ok(jobs.calls.some(x=>x[0]==='regal:jobsUI:state'),'directory sends real state');
 const snapshot=JSON.parse(jobs.calls.filter(x=>x[0]==='regal:jobsUI:state').at(-1)[1]); const realPickup=require('../packages/rp/characters/spawns').position('airport');assert.deepEqual(snapshot.mapPoints,[{id:'courier',label:'Выдача посылки',x:realPickup.x,y:realPickup.y,z:realPickup.z,dimension:0}]);assert.equal(snapshot.roadLayer,undefined);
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

function installBackpackPropFixture(b){
 const objects=new Map();let nextId=0;
 Object.assign(b.native.players.local,{handle:42,model:101,getDrawableVariation:()=>0,getTextureVariation:()=>0,getPaletteVariation:()=>0,
   getNumberOfDrawableVariations:()=>111,getNumberOfTextureVariations:()=>10,isComponentVariationValid:()=>true,
   getBoneIndex:id=>{assert.equal(id,24818);return 38;},setComponentVariation:()=>assert.fail('native backpack must not change clothing')});
 b.player.setClothes=()=>assert.fail('server must not change clothing');
 b.native.game.joaat=name=>name==='prop_michael_backpack'?1585260068:101;
 b.native.game.streaming={isModelValid:h=>h===1585260068,isModelInCdimage:h=>h===1585260068};
 b.native.Vector3=class{constructor(x,y,z){Object.assign(this,{x,y,z});}};
 b.native.objects={exists:o=>objects.get(o.id)===o,at:id=>objects.get(id),new(hash,p,opt){
   assert.equal(hash,1585260068);assert.equal(opt.alpha,0);assert.equal(opt.dimension,0);
   const id=++nextId,o={id,handle:330,alpha:0,attachedTo:null,setAlpha(v){this.alpha=v;},setCollision(a,b){assert.equal(a,false);assert.equal(b,false);},
    attachTo(h,bone){assert.equal(h,42);assert.equal(bone,38);this.attachedTo=h;},isAttachedTo(h){return this.attachedTo===h;},destroy(){objects.delete(id);}};
   objects.set(id,o);return o;
 }};
 return {objects,assertAttached(){assert.equal(objects.size,1);const o=[...objects.values()][0];assert.equal(o.alpha,0);b.advance(225);b.emit('render');assert.equal(o.alpha,255);assert.equal(o.attachedTo,42);b.emit('render');assert.equal(objects.size,1);}};
}

test('actual selected spawn projects the durable backpack on the local ped even when server clothing stays empty',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const bag=require('../packages/rp/inventory/backpack'),movement=require('../packages/rp/inventory/move');
 const id=(await store.create('alice','bag','Анна','Зорина')).id;await bag.prepareBackpacks(c);assert.equal((await bag.claim(c,'alice',id)).code,'granted');
 const before=await movement.snapshot(c,'alice',id,false,true);assert.equal((await bag.mutate(c,'alice',id,'wear','wear',before.version,[1])).code,'equipped');
 const saved=await movement.snapshot(c,'alice',id,false,true);
 const cfg={...env,REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1',REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1'};
 const b=boot(cfg,config,store),prop=installBackpackPropFixture(b);b.startClient();
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture',require('node:crypto').randomBytes(12).toString('hex'));b.emit('regal:ui:ready');await b.drain();
 await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();
 // SQL-backed spawn refresh is asynchronous; wait only for the actual private event.
 const deadline=Date.now()+2000;
 while(!b.output.some(x=>x[0]==='regal:backpackVisual:state')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 const selected=JSON.parse(b.output.find(x=>x[0]==='regal:characters:state'&&JSON.parse(x[1]).status==='selected')[1]);
 const visual=JSON.parse(b.output.find(x=>x[0]==='regal:backpackVisual:state')[1]);
 assert.equal(visual.epoch,selected.backpackVisualEpoch);assert.deepEqual(Object.keys(visual).sort(),['epoch','reason','sequence','show']);assert.equal(visual.show,true);assert.equal(visual.reason,'prop-equipped');
 prop.assertAttached();
 assert.deepEqual(await movement.snapshot(c,'alice',id,false,true),saved);
 assert.equal(b.events.has('regal:backpackVisual:state'),false);
});


test('actual selected spawn projects saved backpack from correlated inventory reply when cosmetic push is lost',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const bag=require('../packages/rp/inventory/backpack'),movement=require('../packages/rp/inventory/move');
 const id=(await store.create('alice','bag','Анна','Зорина')).id;await bag.prepareBackpacks(c);assert.equal((await bag.claim(c,'alice',id)).code,'granted');
 const before=await movement.snapshot(c,'alice',id,false,true);assert.equal((await bag.mutate(c,'alice',id,'wear','wear',before.version,[1])).code,'equipped');
 const saved=await movement.snapshot(c,'alice',id,false,true);
 const cfg={...env,REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1',REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1'};
 const b=boot(cfg,config,store),prop=installBackpackPropFixture(b);b.startClient();
 const normalCall=b.player.call;b.player.call=(name,args)=>{if(name==='regal:backpackVisual:state'){b.output.push([name,...args]);return;}normalCall(name,args);};
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture',require('node:crypto').randomBytes(12).toString('hex'));b.emit('regal:ui:ready');await b.drain();
 await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();
 // SQL-backed spawn refresh is asynchronous; wait only for the actual private event.
 const deadline=Date.now()+2000;
 while(!b.output.some(x=>x[0]==='regal:backpackVisual:state')&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 const selected=JSON.parse(b.output.find(x=>x[0]==='regal:characters:state'&&JSON.parse(x[1]).status==='selected')[1]);
 const visual=JSON.parse(b.output.find(x=>x[0]==='regal:backpackVisual:state')[1]);
 assert.equal(visual.epoch,selected.backpackVisualEpoch);assert.deepEqual(Object.keys(visual).sort(),['epoch','reason','sequence','show']);assert.equal(visual.show,true);assert.equal(visual.reason,'prop-equipped');
 assert.equal(prop.objects.size,0);
 await b.fire('regal:inventory:requestOpen');b.emit('regal:inventoryUI:ready');await b.drain();
 const received=b.output.filter(x=>x[0]==='regal:inventory:state').map(x=>JSON.parse(x[1])).at(-1);
 assert.equal(received.backpack.equipped,true);assert.equal(received.backpackVisual.show,true);
 const view=b.browsers.find(x=>x.url.includes('/inventory/'));
 const ui=JSON.parse(view.calls.filter(x=>x[0]==='regal:inventoryUI:state').at(-1)[1]);
 assert.equal(ui.backpackVisual,undefined);prop.assertAttached();
 assert.deepEqual(await movement.snapshot(c,'alice',id,false,true),saved);
 assert.equal(b.events.has('regal:backpackVisual:state'),false);
});

test('QA nearby preview boot is explicit, never registers ground writes, and missing native pool falls back',()=>{
 const preview={...qaEnv,REGAL_QA_GROUND_ENABLED:'0',REGAL_QA_GROUND_PREVIEW_ENABLED:'1'};
 const prefix='regal:inventory:';
 for(const [e,c,pool,wanted] of [[preview,qaConfig,true,true],[preview,qaConfig,false,false],[{...preview,REGAL_QA_GROUND_ENABLED:'1'},qaConfig,true,false],[{...preview,REGAL_QA_GROUND_PREVIEW_ENABLED:'0'},qaConfig,true,false],[{...preview,REGAL_QA_BOOT_ID:'bad'},qaConfig,true,false],[preview,{...qaConfig,announce:true},true,false],[{...env,REGAL_INVENTORY_ENABLED:'1',REGAL_QA_GROUND_PREVIEW_ENABLED:'1'},config,true,false]]){
  for(const move of ['0','1']){
   const b=boot({...e,REGAL_INVENTORY_MOVE_ENABLED:move},c,null,'account:7',pool);
   assert.equal(b.events.has(prefix+'requestOpen'),true);
   // Close is also used to revoke an active personal move. Test the preview
   // entitlement independently with personal movement disabled, and keep
   // the actual ground write endpoints absent in both cases.
   assert.equal(b.events.has(prefix+'close'),wanted||move==='1');
   assert.equal(b.events.has(prefix+'move'),move==='1');
   for(const name of ['groundDrop','groundPick'])assert.equal(b.events.has(prefix+name),false);
   assert.deepEqual(b.connections,[]);
  }
 }
});

test('QA preview open is issued only to the exact authenticated selected allowlisted owner',async()=>{
 const preview={...qaEnv,REGAL_QA_GROUND_ENABLED:'0',REGAL_QA_GROUND_PREVIEW_ENABLED:'1',REGAL_QA_CASH_HUD_ENABLED:'0',REGAL_QA_PHONE_PREVIEW_ENABLED:'0'};
 const name='regal:inventory:open', character={id:'12',firstName:'Анна',lastName:'Зорина'};
 for(const owner of ['account:7','account:8']){
  const store={list:async value=>{assert.equal(value,owner);return [character];},select:async(value,id)=>{assert.equal(value,owner);assert.equal(id,character.id);return character;},connection:{query:()=>assert.fail('open must not query or migrate inventory')}};
  const b=boot(preview,qaConfig,store,owner);
  await b.fire('regal:inventory:requestOpen');assert.equal(b.output.some(x=>x[0]===name),false);
  await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');
  await b.fire('regal:inventory:requestOpen');assert.equal(b.output.some(x=>x[0]===name),false);
  await b.fire('regal:characters:select','select',character.id);
  await b.fire('regal:inventory:requestOpen');
  assert.deepEqual(b.output.filter(x=>x[0]===name),[owner==='account:7'?[name,'preview']:[name]]);
  assert.ok(b.connections.length>0&&b.connections.every(x=>x[0]===preview.REGAL_QA_DATABASE_URL&&x[2]===true));
 }
});

test('released ordinary profile opens own ground transfer while retaining trial courier and phone, without welcome grant',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);const store=new Store(c);
 const id=(await store.create('alice','ground-release','Алексей','Северный')).id;
 const flags=require('../packages/rp/gameplay-flags.json');
 const ordinary={...env,...Object.fromEntries(Object.entries(flags).map(([k,v])=>[k,v?'1':'0'])),REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1'};
 const b=boot(ordinary,config,store);b.startClient();
 const inv='regal:inventory:',ui='regal:inventoryUI:';
 assert.equal(b.events.has(inv+'groundDrop'),true,'ordinary released manifest must register ground transfers');
 assert.equal(b.events.has(inv+'groundPick'),true);
 assert.equal(b.events.get('regal:jobs:request')?.length,1,'trial courier remains installed');
 assert.equal(b.events.has(NS+'open'),true,'phone preview remains installed');
 assert.equal(flags.REGAL_WELCOME_SUPPLY_ENABLED,false,'cancelled arrival grant stays off');
 await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',id);b.emit('render');await b.drain();
 b.advance(1000);b.keys.get(0x49)();await b.drain();const view=b.browsers.find(x=>x.url.includes('/inventory/'));assert.ok(view,'generated client opens inventory');b.emit(ui+'ready');await b.drain();
 const state=()=>JSON.parse(b.output.filter(x=>x[0]===inv+'state').at(-1)[1]);
 assert.equal(state().ground.status,'ready');assert.deepEqual(state().ground.items,[]);
 await b.fire(inv+'claimBag','released-bag');assert.equal(state().outcome,'granted');
 const bag=state().items.find(x=>x.item==='field_backpack');assert.ok(bag);
 await b.fire(inv+'groundDrop','released-drop',state().version,bag.slot);assert.equal(state().outcome,'dropped');assert.equal(state().items.length,0);const [row]=state().ground.items;assert.equal(row.item,'field_backpack');
 await new Promise(r=>setTimeout(r,310));await b.fire(inv+'groundPick','released-pick',state().version,bag.slot,row.dropId);assert.equal(state().outcome,'picked');assert.deepEqual(state().ground.items,[]);assert.equal(state().items.find(x=>x.item==='field_backpack').quantity,1);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,2);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items')).rows[0].n,0);
 b.emit(ui+'close');b.emit('render');assert.equal(view.destroyed,true);assert.equal(b.cursor.visible,false);
});

test('closed message reader through ordinary boot and generated Arrow Up client: owned history, no write or peer identity exposure',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {prepareMessageReads}=require('../packages/rp/phone/message-read'),{issueIdentity}=require('../packages/rp/phone/identity'),{sendMessage}=require('../packages/rp/phone/messages');
 await prepareMessageReads(c);const store=new Store(c),keys=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
 const actors=[];for(const [n,first] of [[7,'Анна'],[8,'Борис'],[9,'Семён']]){const owner='account:'+n,characterId=(await store.create(owner,'seed',first,'Зорин')).id;actors.push({owner,characterId,phoneId:keys(n)});await issueIdentity(c,actors.at(-1));}
 const [a,peer,other]=actors;const send=async(sender,receiver,n,text)=>assert.equal((await sendMessage(c,{...sender,recipientPhoneId:receiver.phoneId,operationKey:'message:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0'),text})).code,'persisted');
 await send(peer,a,1,'Точное входящее');await send(a,peer,2,'Точное исходящее');await send(peer,other,3,'Не моя переписка');
 const setup={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL,REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:a.characterId};
 const privateConfig={...config,port:22205};
 async function open(e,conf,actor){const b=boot(e,conf,store,actor.owner);b.startClient();await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',actor.characterId);b.emit('render');await b.drain();b.advance(1000);b.keys.get(0x26)();await b.drain();const phone=b.browsers.find(x=>x.url.includes('/phone/'));assert.ok(phone);b.emit('browserDomReady',phone);
  const state=()=>{const [,g,raw]=phone.calls.filter(x=>x[0]===UI+'state').at(-1);return {g,...JSON.parse(raw)};};
  const action=async(name,...args)=>{const s=state();b.emit(UI+'action',s.g,s.seq,name,...args);await b.drain();};await action('unlock');return {b,phone,state,action};}
 const f=await open(setup,privateConfig,a);assert.equal(f.state().messagesEnabled,true);
 await f.action('messages');assert.equal(f.state().kind,'threads');assert.deepEqual(f.state().threads.map(x=>[x.nickname,x.text,x.unread]),[['Борис Зорин','Точное исходящее',null]]);assert.equal(f.state().composeEnabled,undefined);
 assert.equal(JSON.stringify(f.state()).includes(peer.phoneId),false);assert.equal(JSON.stringify(f.state()).includes('Не моя переписка'),false);
 f.b.advance(250);await f.action('thread',0);assert.equal(f.state().kind,'dialogue');assert.deepEqual(f.state().messages.map(m=>m.text),['Точное исходящее','Точное входящее']);assert.equal(f.state().sendEnabled,undefined);
 await f.action('sendMessage','Несанкционированная запись');assert.equal(f.state().kind,'dialogue');
 f.b.advance(250);await f.action('dialogueRefresh');assert.equal(f.state().kind,'dialogue');
 f.b.advance(8001);f.b.emit('render');assert.equal(f.state().kind,'messagesError');f.b.advance(250);await f.action('messagesRefresh');assert.equal(f.state().kind,'threads');
 await f.action('close');assert.equal(f.phone.destroyed,true);assert.equal(f.b.cursor.visible,false);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_messages')).rows[0].n,3);assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_message_reads')).rows[0].n,0);
 for(const [e,conf,actor] of [[setup,config,a],[setup,privateConfig,other],[{...setup,REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'0'},privateConfig,a],[{...setup,REGAL_COURIER_ENABLED:'1'},privateConfig,a]]){
  const x=await open(e,conf,actor);assert.equal(x.state().messagesEnabled,undefined);await x.action('close');
 }
});

test('closed Contacts and Messages coexist only for one pinned actor through ordinary boot and generated client',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {prepareMessages}=require('../packages/rp/phone/messages'),{addContact}=require('../packages/rp/phone/contacts'),{issueIdentity}=require('../packages/rp/phone/identity');await prepareMessages(c);const store=new Store(c),actors=[];
 for(const [n,first] of [[7,'Анна'],[8,'Борис'],[9,'Семён']]){const owner='account:'+n,characterId=(await store.create(owner,'seed',first,'Зорин')).id,phoneId='phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');actors.push({owner,characterId,phoneId});await issueIdentity(c,actors.at(-1));}
 const [a,peer,foreign]=actors;assert.equal((await addContact(c,{...a,targetPhoneId:peer.phoneId,revision:'0'})).code,'added');assert.equal((await addContact(c,{...foreign,targetPhoneId:a.phoneId,revision:'0'})).code,'added');
 const flags={REGAL_AUTH_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL,REGAL_PRIVATE_PHONE_CONTACTS_ENABLED:'1',REGAL_PRIVATE_PHONE_CONTACTS_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_CONTACTS_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_CONTACTS_TEST_CHARACTER:a.characterId};
 const both={...flags,REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:a.characterId},conf={...config,port:22205};
 async function open(e,where,actor){const b=boot(e,where,store,actor.owner);b.startClient();await b.fire('playerReady');await b.fire('regal:auth:submit','login','fixture','fixture-pass-123');b.emit('regal:ui:ready');await b.drain();await b.fire('regal:characters:select','select',actor.characterId);b.emit('render');await b.drain();b.advance(1000);b.keys.get(0x26)();await b.drain();const phone=b.browsers.find(x=>x.url.includes('/phone/'));assert.ok(phone);b.emit('browserDomReady',phone);const state=()=>{const [,g,raw]=phone.calls.filter(x=>x[0]===UI+'state').at(-1);return {g,...JSON.parse(raw)};};const action=async(name,...args)=>{const s=state();b.emit(UI+'action',s.g,s.seq,name,...args);await b.drain();};await action('unlock');return {b,phone,state,action};}
 const f=await open(both,conf,a);assert.equal(f.state().contactsEnabled,true);assert.equal(f.state().messagesEnabled,true);await f.action('contacts');assert.equal(f.state().kind,'contacts');assert.equal(f.state().readOnly,true);assert.deepEqual(f.state().contacts,['Борис Зорин']);assert.equal(JSON.stringify(f.state()).includes(peer.phoneId),false);assert.equal(f.state().revision,undefined);
 for(const [name,...args] of [['contactRemove',0],['contactApply'],['contactNoTarget']]){await f.action(name,...args);assert.equal(f.state().kind,'contacts');}
 f.b.advance(250);await f.action('back');assert.equal(f.state().kind,'home');await f.action('messages');assert.equal(f.state().kind,'threads');assert.deepEqual(f.state().threads,[]);f.b.advance(250);await f.action('back');await f.action('contacts');f.b.advance(8001);f.b.emit('render');assert.equal(f.state().kind,'contactsError');await f.action('contactRefresh');assert.equal(f.state().kind,'contacts');await f.action('close');assert.equal(f.phone.destroyed,true);assert.equal(f.b.cursor.visible,false);
 const only=await open(flags,conf,a);assert.equal(only.state().contactsEnabled,true);assert.equal(only.state().messagesEnabled,undefined);await only.action('close');
 for(const [e,where,actor] of [[both,config,a],[both,conf,foreign],[{...both,REGAL_PRIVATE_PHONE_CONTACTS_TEST_OWNER:foreign.owner},conf,a],[{...both,REGAL_PRIVATE_PHONE_CONTACTS_NATIVE_ACCEPTED:'0'},conf,a],[{...both,REGAL_COURIER_ENABLED:'1'},conf,a]]){const x=await open(e,where,actor);assert.equal(x.state().contactsEnabled,undefined);assert.equal(x.state().messagesEnabled,undefined);await x.action('close');}
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_contacts')).rows[0].n,2);
});
