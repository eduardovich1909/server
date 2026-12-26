'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../packages/rp'),NS='regal:dealer:',UI='regal:dealerUI:';
const point={x:2500,y:1000,z:30,dimension:0};
const env={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal_test',REGAL_DEALER_ENABLED:'1',REGAL_DEALER_LOCATIONS:JSON.stringify([{id:'premium',point,models:['blista','futo']}])};
const config={bind:'127.0.0.1',announce:false,port:22005};
function boot(e,conf=config,store=null,failGarage=false){
 const events=new Map(),warnings=[],out=[];let selected=null,spawn,clock=100000,access=0,client=null;
 const p={id:1,health:100,dimension:0,position:point,vehicle:null,isTypingInTextChat:false,spawn(position){this.position=position;},outputChatBox(){},call(name,args){out.push([name,...args]);client?.emit(name,...args);}};
 const mp={events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(){}},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:()=>101};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
   if(k==='./characters/session')return {install:(_m,_s,fn)=>{spawn=fn;return {ready(){},selectedContext:q=>q===p?selected:null};}};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({owner:()=>selected?.owner})};
   if(k==='./characters/database')return {connect:()=>{access++;assert.ok(store);return {store:async()=>store};}};
   const real=require(path.join(root,k));if(k==='./vehicles/session'&&failGarage)return {...real,install:()=>{throw Error('native installation failed');}};if(k==='./vehicles/dealer-adapter')return {...real,install:(m,o)=>real.install(m,{...o,now:()=>clock})};
   return real;
 },setInterval:()=>1,clearInterval(){}});
 return {events,warnings,out,p,access:()=>access,clock:()=>clock,advance:ms=>clock+=ms,connect:c=>client=c,async select(id){
  spawn(p,{id,firstName:'Анна',lastName:'Север'},{owner:'fixture'});selected={owner:'fixture',characterId:id};client?.emit('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));await Promise.resolve();p.position=point;
 },async fire(name,...args){for(const fn of events.get(name)||[])await fn(p,...args);}};
}
test('real boot gates dealer events by isolated profile, actual installed dependencies and no QA',()=>{
 const valid=boot(env);assert.ok(valid.events.has(NS+'open'));assert.equal(valid.events.get(NS+'open').length,1);assert.equal(valid.access(),0);assert.deepEqual(valid.warnings,[]);
 for(const e of [{...env,REGAL_DEALER_ENABLED:'0'},{...env,REGAL_DEALER_LOCATIONS:'[]'},{...env,REGAL_GARAGE_ENABLED:'1'},{...env,REGAL_COURIER_ENABLED:'1',REGAL_COURIER_ROUTE:'{}'},{...env,REGAL_DELIVERY_ORDERS_ENABLED:'1'},{...env,REGAL_QA_DATABASE_URL:'x',REGAL_TEST_DATABASE_URL:undefined},{...env,REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal'}]){
  const f=boot(e);assert.equal(f.events.has(NS+'open'),false,JSON.stringify(e));assert.equal(f.access(),0);
 }
 assert.equal(boot(env,{...config,announce:true}).events.has(NS+'open'),false);
 const garage={...env,REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify({kiosk:{x:400,y:400,z:30},slot:{x:420,y:400,z:30},dimension:0,heading:90})};
 assert.ok(require('../packages/rp/vehicles/dealer-adapter').options(garage,config));
 const failed=boot(garage,config,null,true);assert.equal(failed.events.has(NS+'open'),false);assert.equal(failed.access(),0);
});
test('real server boot and generated client E to CEF purchase/receipt/ack, only one debit with PGlite',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),{preparePurchase}=require('../packages/rp/vehicles/purchase'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};await preparePurchase(c);const store=new Store(c),id=(await store.create('fixture','dealer','Анна','Север')).id;
 await applyCash(c,{owner:'fixture',characterId:id,operationKey:'credit:dealer',source:'fixture:credit',delta:'1000'});await c.query("INSERT INTO regal_vehicle_offers VALUES('blista',100),('futo',200)");
 const scene={id:'premium',preview:{...point,x:point.x+10,heading:90},camera:{...point,x:point.x+10,y:point.y+12,z:point.z+3,fov:45},target:{...point,x:point.x+10,z:point.z+1}};
 const f=boot({...env,REGAL_DEALER_SCENES:JSON.stringify([scene])},config,store),handlers=new Map(),remote=[],browsers=[],keys=new Map(),intervals=[];
 const emit=(n,...a)=>{for(const cb of handlers.get(n)||[])cb(...a);};class Clock extends Date{static now(){return f.clock();}}
 const gui={cursor:{visible:false,show(a,b){this.visible=b;}},chat:{push(){}}};
 const entities=new Map(),cameras=new Map(),creations=[],loads=[],headings=[],fovs=[];let rendering=0,handle=30;
 const previewGame={
  joaat:m=>m==='blista'?101:102,
  streaming:{isModelInCdimage:()=>true,isModelAVehicle:()=>true,requestModel:h=>loads.push(h),hasModelLoaded:()=>true,setModelAsNoLongerNeeded(){}},
  gameplay:{getModelDimensions:()=>({min:{x:-1,y:-2,z:-.5},max:{x:1,y:2,z:1.2}})},
  vehicle:{create(...a){creations.push(a);entities.set(++handle,a[0]);return handle;},delete:h=>entities.delete(h),setDoorsLocked(){}},
  entity:{doesExist:h=>entities.has(h),doesBelongToThisScript:h=>entities.has(h),getModel:h=>entities.get(h),freezePosition(){},setCollision(){},setHeading(h,v){headings.push([h,v]);}},
  cam:{isGameplayRendering:()=>rendering===0,getRendering:()=>rendering,renderScriptCams(on){rendering=on?[...cameras.values()].find(c=>c.active).handle:0;}}
 };
 const native={Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},cameras:{new(){const c={handle:++handle,pointAtCoord(){},setFov(v){fovs.push(v);},setActive(v){this.active=v;},destroy(){cameras.delete(this.handle);}};cameras.set(c.handle,c);return c;}},players:{local:{id:f.p.id,getHealth:()=>200,isDead:()=>false,get position(){return f.p.position;},get dimension(){return f.p.dimension;},get vehicle(){return f.p.vehicle;},isTypingInTextChat:false}},gui,game:{...previewGame,ui:{isPauseMenuActive:()=>false}},events:{add(n,fn){handlers.set(n,[...(handlers.get(n)||[]),fn]);},callRemote(...a){remote.push(a);}},keys:{bind(n,up,fn){keys.set(n,[...(keys.get(n)||[]),fn]);}},
  browsers:{new(url){let generation;const view=require('../client_packages/regal/dealer/view').createDealerView({now:()=>f.clock(),emit:(name,...args)=>emit(UI+name,generation,...args)});
   const b={url,calls:[],view,destroy(){this.destroyed=true;},call(name,...args){this.calls.push([name,...args]);if(name===UI+'bind'){generation=args[0];emit(UI+'ready',generation);}else if(name===UI+'state'){view.update(args[1]);view.present();}else if(name===UI+'previewStatus')view.previewStatus(args[1]);else if(name===UI+'rejected')view.rejected(args[1]);}};browsers.push(b);return b;}}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp:native,Date:Clock,setTimeout:()=>1,clearTimeout(){},setInterval(fn){intervals.push(fn);return intervals.length},clearInterval(){}});
 f.connect({emit});const drain=async()=>{while(remote.length){const [n,...a]=remote.shift();await f.fire(n,...a);}};
 const tick=async(ms=100)=>{f.advance(ms);emit('render');intervals.forEach(fn=>fn());await drain();};
 const press=async()=>{assert.equal(keys.get(0x45).length,1);keys.get(0x45)[0]();await drain();};
 await f.fire(NS+'open','before','premium');assert.equal(f.access(),0);await f.select(id);assert.ok(f.out.some(a=>a[0]===NS+'points'));const hud=browsers.find(b=>b.url.includes('/hud/'));assert.ok(hud);emit('browserDomReady',hud);await tick();
 assert.equal(JSON.parse(hud.calls.findLast(a=>a[0]==='regal:hud:context')[1]).dealer,true);await press();const dealer=browsers.find(b=>b.url.includes('/dealer/'));assert.ok(dealer);assert.equal(hud.active,false);
 emit('browserDomReady',dealer);await tick(1150);assert.equal(dealer.view.sample().kind,'offer');
 assert.ok(f.out.some(a=>a[0]===NS+'result'&&JSON.parse(a[2]).scene?.id==='premium'));assert.ok(!JSON.stringify(dealer.calls.filter(a=>a[0]===UI+'state')).includes('preview'));assert.ok(!JSON.stringify(dealer.calls).includes('camera'));
 await tick(200);assert.equal(entities.size,1);assert.equal(cameras.size,1);assert.deepEqual(loads,[101]);assert.deepEqual(creations[0].slice(-3),[false,false,false]);
 const g=dealer.calls.find(a=>a[0]===UI+'bind')[1];
 assert.equal(dealer.view.controls().model,'blista');const initial=dealer.view.controls().zoom;
 emit(UI+'control','f'.repeat(32),'1','1','blista','right');emit(UI+'control',g,'1','1','blista','teleport');emit(UI+'control',g,'1','2','blista','right');assert.equal(headings.length,0);
 assert.ok(dealer.view.control('right'));assert.equal(headings.at(-1)[1],120);assert.ok(dealer.view.control('in'));assert.equal(fovs.length,0); // throttled and consumed
 await tick(200);assert.ok(dealer.view.control('in'));assert.equal(fovs.length,1);assert.equal(dealer.view.controls().zoom,Math.min(100,initial+10));assert.equal(remote.length,0);
 emit(UI+'control',g,'3','1','blista','in');assert.equal(fovs.length,1);
 emit(UI+'preview','f'.repeat(32),'2','futo');emit(UI+'preview',g,'2','unlisted');emit(UI+'preview',g,'3','futo');assert.deepEqual(loads,[101]);
 assert.ok(dealer.view.move(1));assert.ok(dealer.view.present());await tick(200);assert.deepEqual(loads,[101,102]);assert.deepEqual([...entities.values()],[102]);assert.equal(dealer.view.controls().model,'futo');
 emit(UI+'control',g,'4','1','blista','left');assert.equal(headings.length,1);
 assert.ok(dealer.view.control('left'));assert.equal(headings.at(-1)[1],60);assert.equal(remote.length,0);
 assert.ok(dealer.view.move(-1));assert.ok(dealer.view.present());await tick(200);assert.deepEqual(loads,[101,102,101]);assert.deepEqual([...entities.values()],[101]);
 dealer.view.begin();assert.equal(dealer.view.controls(),null);assert.equal(dealer.view.control('right'),false);dealer.view.confirm();assert.equal(dealer.view.controls(),null);assert.equal(entities.size,0);assert.equal(cameras.size,0);await drain();await tick(1150);assert.equal(dealer.view.sample().kind,'purchased');assert.equal(dealer.view.sample().receipt.balanceAfter,'900');
 dealer.view.acknowledge();await drain();await tick(250);await tick();assert.equal(dealer.destroyed,true);assert.equal(hud.active,true);assert.equal(gui.cursor.visible,false);
 assert.equal(await readCash(c,'fixture',id),'900');assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
