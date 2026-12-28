'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto'),{PGlite}=require('@electric-sql/pglite');
const root=path.join(__dirname,'../packages/rp'),NS='regal:refuel:';
const point=(x,y,z=30)=>({x,y,z,dimension:0});
const config={bind:'127.0.0.1',announce:false,port:22205};
const hash=s=>createHash('sha256').update(s).digest('hex');
function profile(){
 const station={id:'fixture',name:'Fixture only',displayNumber:1,logoKey:'fixture_station',fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:type==='Regular',pricePerLitre:type==='Regular'?'21':null}))};
 const location={id:'fixture',point:point(2500,1000),radius:4},vehicle={model:'sultan',name:'Fixture car',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular'};
 const raw={catalog:{stations:[station],models:[vehicle]},locations:[location],policy:{version:'fixture-v1',models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Regular']}],stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'}]}]},liquidPolicy:{version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular']}]}};
 const approved={version:'fixture-v1',stations:[{station,location}],models:[{vehicle,storage:'liquid-ml',types:['Regular']}],assets:[{key:'fixture_station',kind:'station-logo',sha256:'a'.repeat(64)},{key:'fixture_maker',kind:'manufacturer-logo',sha256:'b'.repeat(64)}],registeredModels:['sultan']};
 return {raw,approved};
}
const bay={kiosk:point(2550,1000),slot:point(2570,1000),dimension:0,heading:90};
function env(){const text=JSON.stringify(profile());return {REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_AUTH_ENABLED:'1',REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify(bay),REGAL_PRIVATE_REFUEL_ENABLED:'1',REGAL_PRIVATE_REFUEL_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_REFUEL_UI_ACCEPTED:'1',REGAL_PRIVATE_REFUEL_PROFILE_JSON:text,REGAL_PRIVATE_REFUEL_PROFILE_SHA256:hash(text)};}
function boot(e,conf=config,store=null,modify=()=>{}){
 const events=new Map(),warnings=[],out=[],vehicles=new Map(),peds=new Map(),intervals=[],p={id:1,health:100,armour:0,dimension:0,position:bay.kiosk,vehicle:null,seat:0,call(name,args){out.push([name,...args]);client?.emit(name,...args);},spawn(position){this.position=position;},outputChatBox(){}};
 let identity=null,spawn,client=null,access=0,serial=0;
 const range=items=>(pos,n,dim,cb)=>{for(const entity of items)if(entity.dimension===dim&&Math.hypot(pos.x-entity.position.x,pos.y-entity.position.y,pos.z-entity.position.z)<=n)cb(entity);};
 const mp={world:{time:{hour:10,minute:0}},peds:{toArray:()=>[...peds.values()],at:i=>peds.get(i),exists:p=>peds.get(p?.id)===p,new(model,position,opts){const ped={id:++serial,model,position,heading:opts.heading,dimension:opts.dimension,destroy(){peds.delete(ped.id);}};peds.set(ped.id,ped);return ped;}},events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},remove(n,f){const a=(events.get(n)||[]).filter(x=>x!==f);if(a.length)events.set(n,a);else events.delete(n);},addCommand(){}},players:{length:1,toArray:()=>[p],at:i=>i===1?p:null,exists:x=>x===p||x===1,forEachInRange:range([p])},vehicles:{new(model,position,opts){const entity={id:++serial,model,position,dimension:opts.dimension,heading:opts.heading,engine:false,velocity:{x:0,y:0,z:0},getOccupant:i=>i===0&&p.vehicle===entity?p:null,destroy(){vehicles.delete(entity.id);}};vehicles.set(entity.id,entity);return entity;},at:id=>vehicles.get(id),exists:v=>vehicles.get(v?.id)===v,forEachInRange:(...a)=>range(vehicles.values())(...a)},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:k=>k==='sultan'?101:102};
 modify(mp);
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/session')return {install:(_m,_s,fn)=>{spawn=fn;return {ready(){},selectedContext:q=>q===p&&identity?{...identity}:null,selectedIdentity:q=>q===p?identity:null};}};
  if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({owner:()=>identity?.owner})};
  if(k==='./characters/database')return {connect:()=>{access++;assert.ok(store);return {store:async()=>store};}};
  return require(path.join(root,k));
 },setInterval:(fn,delay)=>{intervals.push({fn,delay});return intervals.length;},clearInterval(){}});
 return {events,warnings,out,p,vehicles,peds,mp,intervals,access:()=>access,connect:c=>client=c,async select(id){spawn(p,{id,firstName:'Анна',lastName:'Север'},{owner:'fixture'});identity=Object.freeze({owner:'fixture',characterId:id});client?.emit('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));await Promise.resolve();p.position=bay.kiosk;},async fire(n,...a){let r;for(const fn of events.get(n)||[])r=await fn(p,...a);return r;}};
}
test('private boot accepts only exact pinned isolated station profile and no competing modal systems',()=>{
 const good=boot(env());assert.equal(good.events.get(NS+'interact')?.length,1);assert.equal(good.intervals.filter(x=>x.delay===250).length,1);assert.equal(good.access(),0);
 for(const [patch,conf] of [[{REGAL_PRIVATE_REFUEL_ENABLED:'0'},config],[{REGAL_PRIVATE_REFUEL_PROFILE_SHA256:'0'.repeat(64)},config],[{REGAL_PRIVATE_REFUEL_PROFILE_JSON:env().REGAL_PRIVATE_REFUEL_PROFILE_JSON.replace('Fixture only','Changed terms')},config],[{REGAL_PRIVATE_REFUEL_NATIVE_ACCEPTED:'0'},config],[{REGAL_PRIVATE_REFUEL_UI_ACCEPTED:'0'},config],[{REGAL_PHONE_PREVIEW_ENABLED:'1'},config],[{REGAL_INVENTORY_ENABLED:'1'},config],[{REGAL_DEALER_ENABLED:'1'},config],[{REGAL_FLEECA_READ_ENABLED:'1'},config],[{REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'1'},config],[{REGAL_GARAGE_ENABLED:'0'},config],[{REGAL_GARAGE_BAY:JSON.stringify({...bay,slot:point(2500,1000)})},config],[{}, {...config,port:22005}],[{}, {...config,announce:true}]]){
  const f=boot({...env(),...patch},conf);assert.equal(f.events.has(NS+'interact'),false,JSON.stringify(patch));assert.equal(f.access(),0);
 }
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_PRIVATE_REFUEL_ENABLED,false);
});
test('actual private boot and native garage permit one exact refuel purchase through regular events',async t=>{
 const {Store,migrate}=require('../packages/rp/characters/store'),{recordAcquisition}=require('../packages/rp/vehicles/ownership'),contents=require('../packages/rp/vehicles/typed-fuel-contents'),{prepareTypedRefuel}=require('../packages/rp/vehicles/typed-refuel'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};await migrate(c);await prepareTypedRefuel(c);const store=new Store(c),id=(await store.create('fixture','refuel','Анна','Север')).id;
 const vehicle=(await recordAcquisition(c,{owner:'fixture',characterId:id,acquisitionKey:'fixture:car',model:'sultan'})).vehicle,scope={owner:'fixture',characterId:id,vehicleId:vehicle.id};
 const storage=contents.createLiquidPolicy(profile().raw.liquidPolicy);await contents.bindTypedContents(c,storage,{...scope,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});await applyCash(c,{owner:'fixture',characterId:id,operationKey:'credit:refuel',source:'fixture:credit',delta:'100'});
 const f=boot(env(),config,store);assert.equal(f.access(),0);await f.select(id);assert.ok(f.out.some(x=>x[0]===NS+'points'));assert.equal(f.access(),0);
 await f.fire('regal:garage:spawn','fixture-spawn',vehicle.id);assert.equal(f.vehicles.size,1);const car=[...f.vehicles.values()][0];f.p.vehicle=car;f.p.position=car.position=profile().raw.locations[0].point;
 const nonce='1'.repeat(32);assert.equal(await f.fire(NS+'interact',nonce),true);const g=f.out.at(-1)[2];assert.equal(await f.fire(NS+'ready',nonce,g),true);assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=114')).rows.length,1);
 const state=()=>JSON.parse(f.out.filter(x=>x[0]===NS+'state').at(-1)[3]);assert.equal(state().kind,'ready');assert.equal(await f.fire(NS+'command',nonce,g,'quote','Regular',1000),true);const quote=state().quote;assert.equal(await f.fire(NS+'command',nonce,g,'pay',quote.revision),true);
 assert.equal(state().kind,'settled');assert.equal(await readCash(c,'fixture',id),'79');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,1500);
 assert.equal(await f.fire(NS+'command',nonce,g,'pay',quote.revision),false);car.engine=true;f.intervals.filter(x=>x.delay===250).forEach(x=>x.fn());car.engine=false;assert.equal(await f.fire(NS+'command',nonce,g,'refresh'),false);await f.fire('playerDeath');assert.equal(await f.fire(NS+'command',nonce,g,'refresh'),false);
});

test('generated client has a single E binding and only actual stopped-driver prompt; real CEF pays and closes',async t=>{
 const {Store,migrate}=require('../packages/rp/characters/store'),{recordAcquisition}=require('../packages/rp/vehicles/ownership'),contents=require('../packages/rp/vehicles/typed-fuel-contents'),{prepareTypedRefuel}=require('../packages/rp/vehicles/typed-refuel'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};await migrate(c);await prepareTypedRefuel(c);const store=new Store(c),id=(await store.create('fixture','refuel-client','Анна','Север')).id;
 const vehicle=(await recordAcquisition(c,{owner:'fixture',characterId:id,acquisitionKey:'fixture:car',model:'sultan'})).vehicle,scope={owner:'fixture',characterId:id,vehicleId:vehicle.id};
 await contents.bindTypedContents(c,contents.createLiquidPolicy(profile().raw.liquidPolicy),{...scope,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});await applyCash(c,{owner:'fixture',characterId:id,operationKey:'credit:refuel',source:'fixture:credit',delta:'100'});
 const f=boot(env(),config,store),events=new Map(),keys=new Map(),remote=[],browsers=[],timers=[];let clock=1000;
 const emit=(n,...a)=>{for(const cb of events.get(n)||[])cb(...a);};class Clock extends Date{static now(){return clock;}}
 const local={id:1,handle:1,dimension:0,get position(){return f.p.position;},get vehicle(){return f.p.vehicle;},getHealth:()=>100,isDead:()=>false,isTypingInTextChat:false};
 const gui={cursor:{visible:false,show(a,b){this.visible=a&&b;}},chat:{active:false,push(){},activate(){},show(){}}};
 const client={players:{local},gui,game:{vehicle:{getModelNumberOfSeats:()=>4},ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}},events:{add(n,fn){events.set(n,[...(events.get(n)||[]),fn]);},callRemote(n,...a){remote.push([n,...a]);}},keys:{bind(n,up,fn){keys.set(n,[...(keys.get(n)||[]),fn]);}},browsers:{new(url){
  const b={url,calls:[],destroyed:false,destroy(){this.destroyed=true;},call(...a){this.calls.push(a);}};browsers.push(b);
  if(url.includes('/refuel/')){
   const elements={},cefEvents={};const element=()=>({children:[],listeners:{},style:{setProperty(){}},classList:{toggle(){}},append(...a){this.children.push(...a);},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}});
   const document={getElementById(i){return elements[i]||(elements[i]=element());},createElement:element,addEventListener(){}};document.getElementById('panel').hidden=true;document.getElementById('quantity').hidden=true;
   const cefMp={events:{add:(k,v)=>cefEvents[k]=v},trigger:emit};vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/refuel/app.js'),'utf8'),{window:{RegalRefuelView:require('../client_packages/regal/refuel/view'),mp:cefMp,addEventListener(){}},mp:cefMp,document,innerWidth:1920,innerHeight:1080,setInterval(){},Date:Clock});
   b.elements=elements;b.call=(n,...a)=>{b.calls.push([n,...a]);cefEvents[n]?.(...a);};
  }return b;
 }}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp:client,Date:Clock,setTimeout:()=>1,clearTimeout(){},setInterval(fn){timers.push(fn);return timers.length;},clearInterval(){}});
 f.connect({emit});const drain=async()=>{let n=0;while(remote.length){assert.ok(++n<30);const [event,...args]=remote.shift();await f.fire(event,...args);await Promise.resolve();}};
 const tick=async()=>{clock+=100;emit('render');timers.forEach(fn=>fn());await drain();};const press=async()=>{assert.equal(keys.get(0x45).length,1);keys.get(0x45)[0]();await drain();};
 await f.select(id);const hud=browsers.find(b=>b.url.includes('/hud/'));assert.ok(hud);emit('browserDomReady',hud);await tick();
 const context=()=>JSON.parse(hud.calls.findLast(a=>a[0]==='regal:hud:context')[1]);assert.equal(context().refuel,undefined);
 await f.fire('regal:garage:spawn','fixture-spawn',vehicle.id);const car=[...f.vehicles.values()][0];Object.assign(car,{handle:2,getClass:()=>1,getPedInSeat:()=>1,getSpeed:()=>0,getIsEngineRunning:()=>car.engine});f.p.vehicle=car;f.p.position=car.position=profile().raw.locations[0].point;
 car.engine=true;await tick();assert.equal(context().refuel,undefined);await press();assert.equal(browsers.filter(b=>b.url.includes('/refuel/')).length,0);
 car.engine=false;await tick();assert.equal(context().refuel,true);await press();const b=browsers.find(b=>b.url.includes('/refuel/'));assert.ok(b);assert.equal(gui.cursor.visible,true);assert.equal(hud.active,false);
 emit('browserDomReady',{});await drain();assert.equal(f.out.some(x=>x[0]===NS+'admitted'),false);emit('browserDomReady',b);await drain();await tick();assert.equal(b.elements.panel.hidden,false);
 b.elements.fuels.children[0].click();b.elements.primary.click();await drain();assert.equal(b.elements.total.textContent,'$21');b.elements.primary.click();await drain();assert.equal(b.elements['total-label'].textContent,'Списано наличными');assert.equal(await readCash(c,'fixture',id),'79');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,1500);
 b.elements.close.click();await drain();await tick();assert.equal(b.destroyed,true);assert.equal(gui.cursor.visible,false);assert.equal(hud.active,true);
});

const BANK='regal:fleeca:';
function mixedProfile(branch=point(2600,1000),atm=point(2620,1000)){return {locations:[{id:'bank-branch',kind:'branch',point:branch,radius:3,npc:{role:'bank-clerk',model:'fixture_clerk',heading:90}},{id:'bank-atm',kind:'atm',point:atm,radius:2}],reservations:[]};}
function mixedEnv(raw=mixedProfile()){const text=JSON.stringify(raw);return {...env(),REGAL_PRIVATE_SHARED_MODAL_ENABLED:'1',REGAL_FLEECA_READ_ENABLED:'1',REGAL_PRIVATE_FLEECA_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_FLEECA_UI_ACCEPTED:'1',REGAL_PRIVATE_FLEECA_PROFILE_JSON:text,REGAL_PRIVATE_FLEECA_PROFILE_SHA256:hash(text)};}
test('actual ordinary boot admits both private systems only with explicit mixed profile and disjoint station/branch/garage points',()=>{
 const f=boot(mixedEnv());assert.equal(f.events.get(NS+'interact')?.length,1);assert.equal(f.events.get(BANK+'interact')?.length,1);assert.equal(f.peds.size,1);assert.equal(f.access(),0);
 for(const [e,conf] of [[mixedEnv(point(2500,1000)),config],[mixedEnv(mixedProfile(point(2500,1000))),config],[mixedEnv(mixedProfile(point(2550,1000))),config],[mixedEnv(mixedProfile(point(2570,1000))),config],[{...mixedEnv(),REGAL_PRIVATE_FLEECA_PROFILE_SHA256:'0'.repeat(64)},config],[{...mixedEnv(),REGAL_PHONE_PREVIEW_ENABLED:'1'},config],[{...mixedEnv(),REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'1'},config],[{...mixedEnv(),REGAL_PRIVATE_FLEECA_UI_ACCEPTED:'0'},config],[mixedEnv(),{...config,port:22005}],[{...mixedEnv(),REGAL_FLEECA_READ_ENABLED:'0'},config]]){
  const bad=boot(e,conf);assert.equal(bad.events.has(NS+'interact'),false,JSON.stringify(e));assert.equal(bad.events.has(BANK+'interact'),false);assert.equal(bad.events.has('regal:garage:requestOpen'),false);assert.equal(bad.peds.size,0);assert.equal(bad.access(),0);
 }
 const noOpt=boot({...mixedEnv(),REGAL_PRIVATE_SHARED_MODAL_ENABLED:'0'});assert.equal(noOpt.events.has(NS+'interact'),false);assert.equal(noOpt.events.has(BANK+'interact'),false);
 const failed=boot(mixedEnv(),config,null,m=>{m.world.time.hour=NaN;});assert.equal(failed.events.has(NS+'interact'),false);assert.equal(failed.events.has(BANK+'interact'),false);assert.equal(failed.peds.size,0);assert.equal(failed.access(),0);
});
test('actual mixed boot retires foreign and stale sessions on native scope changes without replaying fuel or accessing another modal',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{recordAcquisition}=require('../packages/rp/vehicles/ownership'),contents=require('../packages/rp/vehicles/typed-fuel-contents'),{prepareTypedRefuel}=require('../packages/rp/vehicles/typed-refuel'),bank=require('../packages/rp/economy/fleeca'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 await migrate(c);await prepareTypedRefuel(c);await bank.prepareOpeningIntents(c);const store=new Store(c),id=(await store.create('fixture','mixed','Анна','Север')).id;
 const vehicle=(await recordAcquisition(c,{owner:'fixture',characterId:id,acquisitionKey:'fixture:car',model:'sultan'})).vehicle,scope={owner:'fixture',characterId:id,vehicleId:vehicle.id};
 await contents.bindTypedContents(c,contents.createLiquidPolicy(profile().raw.liquidPolicy),{...scope,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
 await applyCash(c,{owner:'fixture',characterId:id,operationKey:'credit:mixed',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
 await bank.openWithCard(c,policy,{owner:'fixture',characterId:id,branchId:'bank-branch',operationKey:'bank:open:paid',...bank.quoteOpening(policy,'standard')});
 const f=boot(mixedEnv(),config,store);await f.select(id);await f.fire('regal:garage:spawn','fixture-spawn',vehicle.id);assert.equal(f.vehicles.size,1);const car=[...f.vehicles.values()][0];
 f.p.position=mixedProfile().locations[0].point;
 const bn='1'.repeat(32);assert.equal(await f.fire(BANK+'interact',bn),true);const bg=f.out.findLast(x=>x[0]===BANK+'admitted')[2];assert.equal(await f.fire(BANK+'ready',bn,bg),true);
 // Old bank server scope still exists. Enter an owned stopped driver (native doubles); no old cancel can release the replacement.
 f.p.vehicle=car;f.p.position=car.position=profile().raw.locations[0].point;
 const n='2'.repeat(32);assert.equal(await f.fire(NS+'interact',n),true);const g=f.out.findLast(x=>x[0]===NS+'admitted')[2];assert.equal(await f.fire(BANK+'ready',bn,bg),false);
 await f.fire(BANK+'cancel',bn,bg);assert.equal(await f.fire(NS+'ready',n,g),true);
 const state=()=>JSON.parse(f.out.filter(x=>x[0]===NS+'state').at(-1)[3]);assert.equal(await f.fire(NS+'command',n,g,'quote','Regular',1000),true);const quote=state().quote;assert.equal(await f.fire(NS+'command',n,g,'pay',quote.revision),true);
 assert.equal(state().kind,'settled');assert.equal(await readCash(c,'fixture',id),'69');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,1500);
 // A native vehicle transition revokes the exact fuel token, including late pay.
 await f.fire('playerStartExitVehicle');f.p.vehicle=null;f.p.position=mixedProfile().locations[0].point;await f.fire('playerExitVehicle');
 assert.equal(await f.fire(NS+'command',n,g,'pay',quote.revision),false);assert.equal(await readCash(c,'fixture',id),'69');
 // No stale bank/fuel token restores focus after the real lifecycle event.
 assert.equal(await f.fire(BANK+'ready',bn,bg),false);
});
test('shared modal pilot denies a second native connection claiming the same selected actor, and never releases a replacement via stale lease',()=>{
 const {createPrivateModalPilot}=require('../packages/rp/vehicles/private-modal-pilot');
 const p={id:1,health:100},q={id:2,health:100},rows=new Map([[1,p],[2,q]]),events=new Map(),identity=Object.freeze({owner:'fixture',characterId:'1'});
 const mp={players:{at:i=>rows.get(i),exists:a=>rows.get(a.id)===a},events:{add(n,f){events.set(n,f);},remove(n,f){if(events.get(n)===f)events.delete(n);}}};
 const pilot=createPrivateModalPilot(mp,{env:mixedEnv(),config,getIdentity:()=>identity});assert.ok(pilot);
 const a=pilot.bind('refuel',()=>identity,(x,y)=>x===y),b=pilot.bind('fleeca',()=>identity,(x,y)=>x===y);
 const old=a.acquireFocus(p);assert.ok(old);assert.equal(pilot.garageAllowed(p),false);assert.equal(b.acquireFocus(p),null);
 assert.equal(b.acquireFocus(q),null,'no concurrent lease for the same selected actor through a replacement connection');
 events.get('playerQuit')(p);
 const fresh=b.acquireFocus(q);assert.ok(fresh);assert.equal(a.releaseFocus(p,old),false);assert.equal(b.getFocusLease(q),fresh);
 assert.equal(pilot.garageAllowed(q),false);assert.equal(b.releaseFocus(q,fresh),true);assert.equal(pilot.garageAllowed(q),true);
 pilot.dispose();assert.equal(a.acquireFocus(q),null);assert.equal(pilot.garageAllowed(q),false);
});
test('mixed lease revocation while cash is being written rolls back fuel and preserves a newly admitted bank session',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:(fn,guard)=>db.transaction(async tx=>{const result=await fn(tx);if(guard)guard();return result;})};
 const {Store,migrate}=require('../packages/rp/characters/store'),{recordAcquisition}=require('../packages/rp/vehicles/ownership'),contents=require('../packages/rp/vehicles/typed-fuel-contents'),{prepareTypedRefuel}=require('../packages/rp/vehicles/typed-refuel'),bank=require('../packages/rp/economy/fleeca'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 await migrate(c);await prepareTypedRefuel(c);await bank.prepareOpeningIntents(c);const store=new Store(c),id=(await store.create('fixture','mixed-write','Анна','Север')).id;
 const vehicle=(await recordAcquisition(c,{owner:'fixture',characterId:id,acquisitionKey:'fixture:car',model:'sultan'})).vehicle,scope={owner:'fixture',characterId:id,vehicleId:vehicle.id};
 await contents.bindTypedContents(c,contents.createLiquidPolicy(profile().raw.liquidPolicy),{...scope,operationKey:'fueltype:fixture',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
 await applyCash(c,{owner:'fixture',characterId:id,operationKey:'credit:mixed-write',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
 await bank.openWithCard(c,policy,{owner:'fixture',characterId:id,branchId:'bank-branch',operationKey:'bank:open:paid',...bank.quoteOpening(policy,'standard')});
 const f=boot(mixedEnv(),config,store);await f.select(id);await f.fire('regal:garage:spawn','fixture-spawn',vehicle.id);const car=[...f.vehicles.values()][0];
 f.p.vehicle=car;f.p.position=car.position=profile().raw.locations[0].point;
 const n='3'.repeat(32);assert.equal(await f.fire(NS+'interact',n),true);const g=f.out.findLast(x=>x[0]===NS+'admitted')[2];assert.equal(await f.fire(NS+'ready',n,g),true);
 assert.equal(await f.fire(NS+'command',n,g,'quote','Regular',1000),true);const quote=JSON.parse(f.out.findLast(x=>x[0]===NS+'state')[3]).quote;
 const original=c.tx,bn='4'.repeat(32);let injected=false,bg;
 c.tx=(fn,guard)=>original(tx=>fn({query:async(sql,...args)=>{
  const result=await tx.query(sql,...args);
  if(!injected&&sql.includes('INSERT INTO regal_cash_ledger')){
   injected=true;await f.fire('playerStartExitVehicle');f.p.vehicle=null;f.p.position=mixedProfile().locations[0].point;
   // Neither mode nor kiosk may start while entering/exiting is unresolved.
   assert.equal(await f.fire(BANK+'interact','5'.repeat(32)),false);
   await f.fire('playerExitVehicle');assert.equal(await f.fire(BANK+'interact',bn),true);bg=f.out.findLast(x=>x[0]===BANK+'admitted')[2];
  }
  return result;
 }}),guard);
 await f.fire(NS+'command',n,g,'pay',quote.revision);c.tx=original;
 assert.equal(injected,true);assert.ok(bg);assert.equal(await readCash(c,'fixture',id),'90');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,500);
 await f.fire(NS+'cancel',n,g);assert.equal(await f.fire(BANK+'ready',bn,bg),true);
 assert.equal(JSON.parse(f.out.findLast(x=>x[0]===BANK+'state')[3]).payable,false);
 // Moving to the kiosk before the old bound branch is retired cannot issue a garage interaction.
 f.p.position=bay.kiosk;await f.fire('regal:garage:requestOpen');assert.equal(f.out.some(x=>x[0]==='regal:garage:open'),false);
 f.intervals.filter(x=>x.delay===250).forEach(x=>x.fn());await f.fire('regal:garage:requestOpen');assert.equal(f.out.some(x=>x[0]==='regal:garage:open'),true);
});
