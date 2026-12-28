'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {inspect}=require('../tools/check-delivery-profile.cjs');
const constructionProfile=require('../packages/rp/jobs/construction-profile');
const shared=require('../packages/rp/vehicles/shared-activities');
const xyz=(x,y=0)=>({x,y,z:30,dimension:0});
function fixture(){
 const office={...xyz(0),heading:90},pickup=xyz(30),bay=(kiosk,slot)=>({kiosk,slot,dimension:0,heading:90});
 const config={bind:'127.0.0.1',announce:false,port:23005,'enable-nodejs':true};
 const names=['AUTH','INVENTORY','INVENTORY_MOVE','DELIVERY_OFFICE','DELIVERY_ORDERS','DELIVERY_TRANSPORT','DELIVERY_CITY','DELIVERY_FRAGILE','DELIVERY_BATCH','DELIVERY_PRICING','DELIVERY_RECIPIENT_NPC','DELIVERY_EMBEDDED_MAP','DELIVERY_UNIFORM','DRIVING_SCHOOL','DRIVING_SCHOOL_NPC','SHARED_ACTIVITIES'];
 const env=Object.fromEntries(names.map(k=>['REGAL_'+k+'_ENABLED','1']));
 Object.assign(env,{REGAL_COURIER_ENABLED:'0',REGAL_WELCOME_SUPPLY_ENABLED:'0',REGAL_DELIVERY_ROAD_LAYER_ENABLED:'0',REGAL_TEST_DATABASE_URL:'postgresql://test:fixture-secret@127.0.0.1:35432/regal_test'});
 const route=(id,type,dropoff)=>({id,type,address:'Синтетический адрес '+id,pickup,dropoff,reward:'100',xp:10,minSeconds:30,maxSeconds:900});
 const routes=[route('docs','documents',xyz(180)),route('food','food',xyz(250)),route('parcel','parcel',xyz(1600)),route('fragile','fragile',xyz(350))];
 const batches=[{id:'three',routes:[...Array(3)].map((_,i)=>route('three-'+i,'parcel',xyz(400+i*100,100)))},{id:'five',routes:[...Array(5)].map((_,i)=>route('five-'+i,'parcel',xyz(500+i*100,250)))}];
 const service=[{id:'delivery-scooter',model:'faggio',bay:bay(office,xyz(12)),maxSeconds:3600},{id:'delivery-van',model:'speedo',bay:bay(office,xyz(-12)),maxSeconds:3600}];
 const school=[{id:'exam-a',category:'A',model:'faggio',bay:bay(xyz(1000),xyz(1010)),maxSeconds:90,points:[xyz(1010),xyz(1035),xyz(1060)]},{id:'exam-b',category:'B',model:'blista',bay:bay(xyz(1000),xyz(990)),maxSeconds:90,points:[xyz(990),xyz(965),xyz(940)]}];
 for(const [key,value] of Object.entries({DELIVERY_OFFICE_POINT:office,DELIVERY_WAREHOUSE_ROUTES:routes,DELIVERY_BATCH_ROUTES:batches,DELIVERY_TRANSPORT_BAYS:service,DRIVING_SCHOOL_ROUTES:school,DELIVERY_RATES:Object.fromEntries(['documents','food','parcel','fragile','batch'].map(k=>[k,{base:100,per100m:5,complexity:10}])),DELIVERY_UNIFORM_COMPONENTS:[3,4,6,8,11].map(k=>[k,0,0,0])}))env['REGAL_'+key]=JSON.stringify(value);
 return {env,config,office,pickup,routes,batches,school,service};
}
function builder(f,office={...xyz(0,2000),heading:90}){
 const pickup={...office,x:office.x+20},site={...office,x:office.x+80};
 delete pickup.heading;delete site.heading;
 const route={id:'bricks',material:'Кирпич',pickup,site,reward:'150',xp:10,minCarrySeconds:2,buildSeconds:2,maxSeconds:300};
 Object.assign(f.env,{REGAL_CONSTRUCTION_ENABLED:'1',REGAL_CONSTRUCTION_FOREMAN:JSON.stringify(office),REGAL_CONSTRUCTION_ROUTES:JSON.stringify([route])});
 return {office,pickup,site,route};
}
test('construction profile standalone or explicit validated shared mode, never partial or overlapping',()=>{
 const f=fixture(),b=builder(f),combined=shared.options(f.env,f.config);
 assert.ok(combined);assert.equal(constructionProfile.options(f.env,f.config),null);
 assert.ok(constructionProfile.options(f.env,f.config,combined));
 const standalone=Object.fromEntries(Object.entries(f.env).filter(([k])=>!/^REGAL_(DELIVERY|DRIVING_SCHOOL|SHARED_ACTIVITIES)/.test(k)));
 assert.ok(constructionProfile.options(standalone,f.config));
 for(const env of [{...standalone,REGAL_COURIER_ENABLED:'1'},{...standalone,REGAL_QA_DATABASE_URL:'secret'},{...standalone,REGAL_DELIVERY_OFFICE_ENABLED:'1'}])assert.equal(constructionProfile.options(env,f.config),null);
 for(const office of [f.office,{...f.school[0].bay.kiosk,dimension:0,heading:90},{...f.routes[0].dropoff,heading:90},{...f.service[1].bay.slot,heading:90},{...require('../packages/rp/characters/spawns').position('legion'),dimension:0,heading:90}]){
  const conflicting=fixture();builder(conflicting,office);assert.equal(constructionProfile.options(conflicting.env,conflicting.config,shared.options(conflicting.env,conflicting.config)),null);
 }
 const g=fixture();builder(g);g.env.REGAL_GARAGE_ENABLED='1';g.env.REGAL_GARAGE_BAY=JSON.stringify({kiosk:b.office,slot:{...b.office,x:b.office.x+12},dimension:0,heading:90});
 assert.equal(constructionProfile.options(g.env,g.config,shared.options(g.env,g.config)),null);
 const c=fixture();builder(c);const routes=JSON.parse(c.env.REGAL_CONSTRUCTION_ROUTES);
 routes[0].site={...b.site,dimension:1};c.env.REGAL_CONSTRUCTION_ROUTES=JSON.stringify(routes);
 assert.equal(constructionProfile.options(c.env,c.config,shared.options(c.env,c.config)),null);
});
const inspectBuilder=(...args)=>require('../tools/check-construction-profile.cjs').inspect(...args);
function completeBuilder(f){
 const b=builder(f);
 Object.assign(f.env,{REGAL_CONSTRUCTION_UNIFORM_ENABLED:'1',REGAL_CONSTRUCTION_UNIFORM_COMPONENTS:JSON.stringify([3,4,6,8,11].map(k=>[k,2,0,0])),REGAL_CONSTRUCTION_HELMET:'[12,1]',REGAL_CONSTRUCTION_MATERIAL_ENABLED:'1',REGAL_CONSTRUCTION_MATERIAL_MODELS:JSON.stringify([{routeId:'bricks',model:123456,offset:[0.2,0,-0.1],rotation:[0,80,0]}])});
 return b;
}
const standaloneEnv=env=>Object.fromEntries(Object.entries(env).filter(([k])=>!/^REGAL_(DELIVERY|DRIVING_SCHOOL|SHARED_ACTIVITIES)/.test(k)));
test('construction acceptance preflight validates full standalone and mixed profiles, never native acceptance',()=>{
 const f=fixture();completeBuilder(f);const g=standaloneEnv(f.env);
 // Inventory not necessary for a server-owned cosmetic material.
 delete g.REGAL_INVENTORY_ENABLED;delete g.REGAL_INVENTORY_MOVE_ENABLED;
 assert.deepEqual(inspectBuilder(g,f.config),{configReady:true,nativeAccepted:false,mode:'standalone',issues:[]});
 assert.deepEqual(inspectBuilder(f.env,f.config),{configReady:true,nativeAccepted:false,mode:'mixed',issues:[]});
 assert.ok(!JSON.stringify(inspectBuilder(f.env,f.config)).includes('fixture-secret'));
});
test('construction preflight fails closed for unsafe host/database/QA/trial/water and missing required flags',()=>{
 const f=fixture();completeBuilder(f);const env=standaloneEnv(f.env);
 for(const [e,c,expected] of [
  [env,{...f.config,bind:'0.0.0.0'},'closed-config'],
  [env,{...f.config,announce:true},'closed-config'],
  [env,{...f.config,port:65535},'closed-config'],
  [env,{...f.config,'enable-nodejs':false},'closed-config'],
  [{...env,REGAL_TEST_DATABASE_URL:'postgresql://test:private-marker@127.0.0.1/live'},f.config,'closed-config'],
  [{...env,REGAL_QA_DATABASE_URL:'private-marker'},f.config,'qa-disabled'],
  [{...env,REGAL_QA_DIAGNOSTICS_ENABLED:'1'},f.config,'qa-disabled'],
  [{...env,REGAL_COURIER_ENABLED:'1'},f.config,'trial-disabled'],
  [{...env,REGAL_WELCOME_SUPPLY_ENABLED:'1'},f.config,'welcome-disabled'],
  ...['AUTH','CONSTRUCTION','CONSTRUCTION_UNIFORM','CONSTRUCTION_MATERIAL'].map(k=>[{...env,['REGAL_'+k+'_ENABLED']:'0'},f.config,'flag:REGAL_'+k+'_ENABLED'])
 ]){
  const r=inspectBuilder(e,c);assert.equal(r.configReady,false,expected);assert.equal(r.nativeAccepted,false);assert.ok(r.issues.includes(expected),JSON.stringify(r));assert.ok(!JSON.stringify(r).includes('private-marker'));
 }
});
test('construction preflight rejects incomplete cosmetics, unsafe topology and partial mixed flags',()=>{
 const f=fixture(),b=completeBuilder(f),env=standaloneEnv(f.env);
 for(const [e,expected] of [
  [{...env,REGAL_CONSTRUCTION_UNIFORM_COMPONENTS:'[]'},'uniform-kit'],
  [{...env,REGAL_CONSTRUCTION_HELMET:'[999999,0]'},'uniform-kit'],
  [{...env,REGAL_CONSTRUCTION_MATERIAL_MODELS:'[]'},'material-models'],
  [{...env,REGAL_CONSTRUCTION_MATERIAL_MODELS:JSON.stringify([{routeId:'bricks',model:123456,offset:[2,0,0],rotation:[0,0,0]}])},'material-models'],
  [{...env,REGAL_CONSTRUCTION_ROUTES:JSON.stringify([{...b.route,site:{...b.site,dimension:1}}])},'construction-routes'],
  [{...env,REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify({kiosk:b.office,slot:{...b.office,x:b.office.x+12},dimension:0,heading:90})},'construction-profile'],
  [{...env,REGAL_DELIVERY_CITY_ENABLED:'1'},'delivery:flag:REGAL_SHARED_ACTIVITIES_ENABLED'],
  [{...f.env,REGAL_DELIVERY_BATCH_ROUTES:JSON.stringify([f.batches[0]])},'delivery:batch-coverage'],
  [{...f.env,REGAL_CONSTRUCTION_FOREMAN:JSON.stringify(f.office)},'construction-routes'],
  [{...env,REGAL_DELIVERY_ROAD_LAYER_ENABLED:'private-marker'},'flag-value:REGAL_DELIVERY_ROAD_LAYER_ENABLED']
 ]){
  const r=inspectBuilder(e,f.config);assert.equal(r.configReady,false,expected);assert.ok(r.issues.includes(expected),JSON.stringify(r));assert.ok(!JSON.stringify(r).includes('private-marker'));
 }
 // A geometrically valid builder layout that overlaps the delivery area:
 const mixed=fixture();completeBuilder(mixed);builder(mixed,{...mixed.office});assert.equal(inspectBuilder(mixed.env,mixed.config).configReady,false);assert.ok(inspectBuilder(mixed.env,mixed.config).issues.includes('construction-profile'));
});
test('construction profile CLI is read-only and prints only fixed non-secret diagnostics',()=>{
 const f=fixture();completeBuilder(f);const dir=fs.mkdtempSync(path.join(os.tmpdir(),'regal-build-profile-')),file=path.join(dir,'conf.json'),cli=path.resolve(__dirname,'../tools/check-construction-profile.cjs');
 try{
  const before='\uFEFF'+JSON.stringify(f.config);fs.writeFileSync(file,before);
  const good=spawnSync(process.execPath,[cli,file],{env:standaloneEnv(f.env),encoding:'utf8'});assert.equal(good.status,0,good.stderr);assert.deepEqual(JSON.parse(good.stdout),{configReady:true,nativeAccepted:false,mode:'standalone',issues:[]});
  const bad=spawnSync(process.execPath,[cli,file],{env:{...f.env,REGAL_TEST_DATABASE_URL:'postgresql://test:private-marker@127.0.0.1/live'},encoding:'utf8'});assert.equal(bad.status,1);assert.equal(JSON.parse(bad.stdout).configReady,false);assert.ok(!bad.stdout.includes('private-marker'));assert.equal(bad.stderr,'');assert.equal(fs.readFileSync(file,'utf8'),before);
  fs.writeFileSync(file,'{private-marker');const malformed=spawnSync(process.execPath,[cli,file],{env:f.env,encoding:'utf8'});assert.equal(malformed.status,1);assert.deepEqual(JSON.parse(malformed.stdout),{configReady:false,nativeAccepted:false,mode:'unknown',issues:['config-file']});assert.ok(!malformed.stdout.includes('private-marker'));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('rank thresholds are operator-configured once, defaults only absent, invalid closed profile refused',()=>{
 const f=fixture(),directory=require('../packages/rp/jobs/directory'),warehouse=require('../packages/rp/jobs/warehouse');
 const cfg={courier:50,senior:80,forwarder:200};
 const env={...f.env,REGAL_DELIVERY_RANK_THRESHOLDS:JSON.stringify(cfg)};
 assert.deepEqual(warehouse.options(env,f.config,f.office).thresholds,cfg);
 assert.equal(Object.isFrozen(warehouse.options(env,f.config,f.office).thresholds),true);
 assert.deepEqual(warehouse.options(f.env,f.config,f.office).thresholds,{courier:100,senior:400,forwarder:1000});
 assert.equal(inspect(env,f.config).configReady,true);
 for(const raw of ['', 'null','[]','{}','{"courier":50,"senior":80,"forwarder":80}','{"courier":"50","senior":80,"forwarder":200}','{"courier":50,"senior":80,"forwarder":1000000001}','{"courier":50,"senior":80,"forwarder":200,"private":"marker"}',' '.repeat(513)]){
  const invalid={...f.env,REGAL_DELIVERY_RANK_THRESHOLDS:raw};
  assert.equal(directory.options(invalid,f.config),null);
  assert.equal(warehouse.options(invalid,f.config,f.office),null);
  assert.equal(shared.options(invalid,f.config),null);
  const r=inspect(invalid,f.config);assert.equal(r.configReady,false);assert.ok(r.issues.includes('rank-thresholds'));assert.ok(!JSON.stringify(r).includes('marker'));
 }
});
test('complete synthetic profile passes configuration only, not GTA or road acceptance',()=>{
 const {env,config}=fixture(),r=inspect(env,config);
 assert.equal(r.configReady,true);assert.equal(r.nativeAccepted,false);assert.equal(r.roadLayer,'not-configured');assert.deepEqual(r.issues,[]);
 assert.equal(JSON.stringify(r).includes('fixture-secret'),false);
});
test('refuses public, production DB, QA, trial, and missing essential flags',()=>{
 const {env,config}=fixture();
 for(const [e,c,code] of [[env,{...config,announce:true},'closed-config'],[{...env,REGAL_TEST_DATABASE_URL:'postgresql://test:example@127.0.0.1/prod'},config,'closed-config'],[{...env,REGAL_QA_DATABASE_URL:'some-secret'},config,'qa-disabled'],[{...env,REGAL_COURIER_ENABLED:'1'},config,'trial-disabled'],[{...env,REGAL_INVENTORY_MOVE_ENABLED:'0'},config,'flag:REGAL_INVENTORY_MOVE_ENABLED']]){
  const r=inspect(e,c);assert.equal(r.configReady,false);assert.ok(r.issues.includes(code),JSON.stringify(r));assert.equal(JSON.stringify(r).includes('some-secret'),false);
 }
});
test('detects partial assortment, missing five-address group, invalid uniform, and competing interaction or spawn',()=>{
 const f=fixture(),{env,config}=f;
 const testChange=(key,val,issue)=>{const r=inspect({...env,[key]:JSON.stringify(val)},config);assert.equal(r.configReady,false);assert.ok(r.issues.includes(issue),JSON.stringify(r));};
 testChange('REGAL_DELIVERY_WAREHOUSE_ROUTES',f.routes.filter(r=>r.type!=='food'),'route-coverage');
 testChange('REGAL_DELIVERY_BATCH_ROUTES',[f.batches[0]],'batch-coverage');
 testChange('REGAL_DELIVERY_UNIFORM_COMPONENTS',[],'uniform');
 testChange('REGAL_DELIVERY_WAREHOUSE_ROUTES',[...f.routes.slice(0,3),{...f.routes[3],dropoff:{...f.school[0].bay.kiosk,x:1002}}],'warehouse'); // fragile cannot be city
 testChange('REGAL_DRIVING_SCHOOL_ROUTES',f.school.map(s=>({...s,bay:{...s.bay,kiosk:xyz(180)},points:s.points})),'interaction-overlap');
 testChange('REGAL_DELIVERY_TRANSPORT_BAYS',f.service.map((s,i)=>i?s:{...s,bay:{...s.bay,slot:f.pickup}}),'vehicle-overlap');
});
test('road is optional but an enabled unavailable profile is not ready',()=>{
 const {env,config}=fixture();const r=inspect({...env,REGAL_DELIVERY_ROAD_LAYER_ENABLED:'1'},config);
 assert.equal(r.roadLayer,'invalid');assert.ok(r.issues.includes('road-layer'));assert.equal(r.configReady,false);
});
test('read-only CLI prints fixed diagnostics, exits nonzero and never prints URL or config contents',()=>{
 const f=fixture(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'regal-profile-')),file=path.join(dir,'conf.json');
 try{
  fs.writeFileSync(file,JSON.stringify(f.config));const before=fs.readFileSync(file,'utf8');
  const r=spawnSync(process.execPath,[path.resolve(__dirname,'../tools/check-delivery-profile.cjs'),file],{env:{...f.env,REGAL_TEST_DATABASE_URL:'postgresql://test:private-marker@127.0.0.1/live'},encoding:'utf8'});
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).configReady,false);assert.ok(!r.stdout.includes('private-marker'));assert.equal(fs.readFileSync(file,'utf8'),before);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('combined server boot with native doubles and disposable PostgreSQL: builder, walk, A/B exams, scooter/van, batches, damage and return',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
 const {prepareParcels,professionXp}=require('../packages/rp/jobs/parcels'),{readCash}=require('../packages/rp/economy/cash'),{snapshot}=require('../packages/rp/inventory/move');
 const vm=require('node:vm'),base=path.join(__dirname,'../packages/rp'),db=new PGlite();
 t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareParcels(c);const store=new Store(c),id=(await store.create('fixture','full-profile','Анна','Север')).id;
 const f=fixture(),building=builder(f),dealerPoint=xyz(2500,1000);
 Object.assign(f.env,{REGAL_DEALER_ENABLED:'1',REGAL_DEALER_LOCATIONS:JSON.stringify([{id:'premium',point:dealerPoint,models:['blista']}])});
 Object.assign(f.env,{REGAL_CONSTRUCTION_UNIFORM_ENABLED:'1',REGAL_CONSTRUCTION_UNIFORM_COMPONENTS:JSON.stringify([3,4,6,8,11].map(k=>[k,2,0,0])),REGAL_CONSTRUCTION_HELMET:'[12,1]',REGAL_CONSTRUCTION_MATERIAL_ENABLED:'1',REGAL_CONSTRUCTION_MATERIAL_MODELS:JSON.stringify([{routeId:'bricks',model:123456,offset:[0.2,0,-0.1],rotation:[0,80,0]}])});
 f.env.REGAL_DELIVERY_RANK_THRESHOLDS=JSON.stringify({courier:50,senior:80,forwarder:200});
 f.routes[0].xp=80;f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes);for(const r of f.batches[0].routes)r.xp=40;f.env.REGAL_DELIVERY_BATCH_ROUTES=JSON.stringify(f.batches);
 assert.equal(inspect(f.env,f.config).configReady,true);
 const events=new Map(),commands=new Map(),peds=new Map(),vehicles=new Map(),pulses=[],out=[],warnings=[],clothing=new Map([3,4,6,8,11].map(k=>[k,{drawable:1,texture:0,palette:0}]));
 let seq=0,clock=1000,selected=false,client=null,spawnSelected,postSpawn;const props=new Map([[0,{drawable:30,texture:1}]]),data=new Map();
 const p={id:1,model:101,health:100,dimension:0,position:f.office,vehicle:null,seat:0,call:(name,args)=>{out.push({name,args});client?.emit(name,...args);},spawn(position){this.position=position;},outputChatBox(){},playAnimation(){return true;},playScenario(){return true;},stopAnimation(){return true;},getProp:k=>props.get(k),setProp:(k,drawable,texture)=>props.set(k,{drawable,texture}),getVariable:k=>data.get(k),setVariable:(k,v)=>data.set(k,v),getClothes:k=>clothing.get(k),setClothes:(k,drawable,texture,palette)=>clothing.set(k,{drawable,texture,palette})};
 const selectedIdentity=Object.freeze({owner:'fixture',characterId:id});
 const getContext=q=>selected&&q===p?{...selectedIdentity}:null;
 const getIdentity=q=>selected&&q===p?selectedIdentity:null;
 const range=items=>(pos,n,dim,cb)=>{for(const e of items)if(e.dimension===dim&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=n)cb(e);};
 const create=(pool,model,position,opts)=>{const entity={id:++seq,model,position,dimension:opts.dimension,heading:opts.heading,bodyHealth:1000,engineHealth:1000,occupants:[],velocity:{x:0,y:0,z:0},getOccupant(n){return this.occupants[n]||null;},getOccupants(){return this.occupants;},destroy(){pool.delete(this.id);}};pool.set(entity.id,entity);return entity;};
 const poolApi=pool=>({new:(...a)=>create(pool,...a),at:i=>pool.get(i),exists:e=>pool.get(e?.id)===e,forEachInRange:(...a)=>range(pool.values())(...a)});
 const mp={events:{add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),addCommand:(n,fn)=>commands.set(n,fn)},players:{forEachInRange:range([p]),at:i=>i===p.id?p:null,exists:q=>q===p},peds:poolApi(peds),vehicles:poolApi(vehicles),
 Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:k=>({mp_m_freemode_01:101,s_m_m_postal_01:102,a_m_y_business_01:103,s_m_m_autoshop_01:104,s_m_y_construct_01:105,faggio:201,speedo:202,blista:203})[k]};
 const schedule=(fn,ms)=>pulses.push({fn,ms});
 vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{mp,process:{env:f.env},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
   if(k==='./characters/session')return {install:(_mp,_store,spawn)=>{spawnSelected=spawn;return {ready(){},selectedContext:getContext,selectedIdentity:getIdentity};}};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   const real=require(path.join(base,k));
   if(['./vehicles/shared-activities','./jobs/directory','./jobs/warehouse','./jobs/transport-session','./driving-school/session','./jobs/construction-session','./inventory','./vehicles/dealer-adapter'].includes(k))return {...real,install:(m,o)=>{
    const adapter=real.install(m,{...o,now:()=>clock,schedule,pause:async ms=>{clock+=ms;client?.render();}});
    return k==='./jobs/construction-session'?{...adapter,refreshMaterial(p){postSpawn=adapter.refreshMaterial(p);return postSpawn;}}:adapter;
   }};
   return real;
 }});
 assert.deepEqual(warnings,[]);// One shared fleet enforcement handler and one independent dealer-session
 // retirement handler; no second fleet or dealer install.
 assert.equal(events.get('playerEnterVehicle').length,2);assert.equal(events.get('playerStartEnterVehicle').length,1);assert.equal(peds.size,15);
 for(const name of ['regal:jobs:request','regal:jobs:officeStart','regal:delivery:batchStart','regal:delivery:batchFinish','regal:school:officeStart','regal:inventory:requestOpen','regal:construction:start','regal:construction:pickup','regal:construction:build','regal:dealer:open'])assert.ok(events.has(name),name);
 let request=0;
 const invoke=async(ns,action,...args)=>{clock+=1200;const key='t'+(++request);for(const cb of events.get(ns+action)||[])await cb(p,key,...args);
   const res=out.findLast(o=>o.args[0]===key&&o.name===ns+(ns==='regal:jobs:'&&action!=='request'?'officeResult':ns==='regal:school:'?'officeResult':'result'));return res&&JSON.parse(res.args[1]);};
 const office=(action,...args)=>invoke('regal:jobs:',action,...args),delivery=(action,...args)=>invoke('regal:delivery:',action,...args),build=(action,...args)=>invoke('regal:construction:',action,...args);
 assert.equal(await office('request'),undefined);selected=true;
 const listing=await office('request');assert.equal(listing.jobs[0].id,'courier');assert.deepEqual(listing.jobs[1],{id:'construction',office:building.office&&{x:building.office.x,y:building.office.y,z:building.office.z,dimension:0},uniform:true});assert.equal(events.get('regal:jobs:request').length,1);assert.equal(listing.schools.length,2);assert.equal(listing.embeddedMap,true);
 const beforeRank=await office('officeOpen');assert.equal(beforeRank.service.rank.nextXp,'50');
 assert.equal((await office('officeStart','scooter')).code,'licenseRequired');
 // The actual packaged client talks to the actual registered server events.
 // Only the RAGE native surface, selection boundary and CEF transport are doubles.
 function connectClient(){
   const handlers=new Map(),keys=new Map(),intervals=new Map(),browsers=[],remote=[],waypoints=[],blips=[];let timerId=0;
   class Clock extends Date{static now(){return clock;}}
   const local={id:p.id,getHealth:()=>200,isDead:()=>false,get position(){return p.position;},get dimension(){return p.dimension;},get vehicle(){return p.vehicle;},get seat(){return p.seat;},get model(){return p.model;},isTypingInTextChat:false};
   const gui={cursor:{visible:false,show(a,b){this.visible=b;}},chat:{push(){}}};
   const native={events:{add(k,fn){handlers.set(k,[...(handlers.get(k)||[]),fn]);},callRemote(...a){remote.push(a);}},
     players:{local},keys:{bind(k,up,fn){keys.set(k,[...(keys.get(k)||[]),fn]);}},gui,
     game:{ui:{isPauseMenuActive:()=>false,setNewWaypoint(x,y){waypoints.push([x,y]);},setPauseMenuActive(){}}},
     Vector3:mp.Vector3,blips:{new(_type,position){const b={position,handle:1,route:false,destroyed:false,setRoute(v){this.route=v;},destroy(){this.destroyed=true;}};blips.push(b);return b;}},
     browsers:{new(url){const b={url,calls:[],destroyed:false,call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}
   };
   vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp:native,Date:Clock,setTimeout:()=>++timerId,clearTimeout(){},setInterval(fn){const id=++timerId;intervals.set(id,fn);return id;},clearInterval(id){intervals.delete(id);}});
   function emit(name,...args){for(const fn of handlers.get(name)||[])fn(...args);}
   async function drain(){let n=0;while(remote.length){assert.ok(++n<30,'bounded remote traffic');const [name,...args]=remote.shift();for(const fn of events.get(name)||[])await fn(p,...args);}}
   const render=()=>{emit('render');for(const fn of intervals.values())fn();};
   const tick=async(ms=100)=>{clock+=ms;render();await drain();};
   const press=async(key=0x45)=>{assert.equal(keys.get(key).length,1);keys.get(key)[0]();await drain();};
   const browser=name=>browsers.findLast(b=>!b.destroyed&&b.url.includes('/'+name+'/'));
   const state=(name,event)=>JSON.parse(browser(name).calls.findLast(a=>a[0]===event)[1]);
   return {emit,render,tick,press,drain,browser,state,waypoints,blips,gui};
 }
 async function enterClient(position){
   client=connectClient();postSpawn=null;
   // Invoke the real production spawn callback, then emit the selected
   // notification at the same boundary as characters/session.js.
   spawnSelected(p,{id,firstName:'Анна',lastName:'Север'},{owner:'fixture'});
   selected=true;client.emit('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));
   for(let n=0;!postSpawn&&n<100;n++)await new Promise(r=>setImmediate(r));
   assert.ok(postSpawn,'real post-selection refresh');await postSpawn;
   p.position=position;const hud=client.browser('hud');assert.ok(hud);
   client.emit('browserDomReady',hud);await client.drain();await client.tick(1200);
 }
 const hud=()=>client.state('hud','regal:hud:context').construction;
 const officeUI=()=>client.state('construction-office','regal:constructionOfficeUI:state');
 const action=async(name)=>{assert.equal(hud().action,name);await client.press();await client.tick();};
 clock+=1200;await enterClient(dealerPoint);
 assert.equal(client.state('hud','regal:hud:context').dealer,true);await client.press();const dealerBrowser=client.browser('dealer');assert.ok(dealerBrowser);
 client.emit('browserDomReady',dealerBrowser);const gen=dealerBrowser.calls.find(a=>a[0]==='regal:dealerUI:bind')[1];client.emit('regal:dealerUI:ready',gen);await client.tick(1150);
 const dealerState=JSON.parse(dealerBrowser.calls.findLast(a=>a[0]==='regal:dealerUI:state')[2]);assert.equal(dealerState.kind,'offers');assert.deepEqual(dealerState.offers,[]);assert.equal(dealerState.balance,'0');
 client.emit('regal:dealerUI:close',gen);await client.tick();assert.equal(dealerBrowser.destroyed,true);p.position=building.office;await client.tick(1200);
 await client.press(0x72);assert.ok(client.browser('jobs'));client.emit('regal:jobsUI:ready');
 assert.equal(client.state('jobs','regal:jobsUI:state').construction.uniform,true);
 client.emit('regal:jobsUI:mark','construction');assert.deepEqual(client.waypoints,[[building.office.x,building.office.y]]);await client.tick();
 await action('officeOpen');assert.ok(client.browser('construction-office'));client.emit('regal:constructionOfficeUI:ready');
 assert.equal(officeUI().mode,'start');assert.equal(officeUI().xp,'0');
 client.emit('regal:constructionOfficeUI:start');client.emit('regal:constructionOfficeUI:start');await client.drain();
 await client.tick(1200);await client.tick(1200);
 const D=require('../packages/rp/jobs/construction'),work=await D.activeShift(c,'fixture',id);
 assert.ok(work);assert.equal(props.get(0).drawable,12);assert.equal(client.browser('construction-office'),undefined);
 p.position=f.office;assert.notEqual((await office('officeStart','walk')).code,'started');
 p.position=f.school[0].bay.kiosk;assert.equal(commands.has('school'),false);
 assert.equal((await invoke('regal:school:','officeOpen')).status,'ready');
 const blockedSchoolKey=out.findLast(o=>o.name==='regal:school:officeResult').args[0];
 for(const fn of events.get('regal:school:officeStart'))await fn(p,blockedSchoolKey,'A');assert.equal(vehicles.size,0);
 p.position=building.pickup;await client.tick(1200);await action('pickup');
 const material=await D.activeTask(c,'fixture',id,work.shiftId);
 assert.ok(material);assert.equal(JSON.parse(data.get('regal:construction:material')).model,123456);
 assert.equal(hud().kind,'carrying');
 // Recreate the client runtime and release native session resources. The
 // same durable task must be returned by the real server sync, not a fixture.
 client=null;for(const fn of events.get('playerQuit')||[])await fn(p);selected=false;
 assert.equal(data.get('regal:construction:material'),'');
 // A fresh native freemode entity starts with its base outfit; the
 // previous temporary native outfit is not a persisted character outfit.
 for(const k of [3,4,6,8,11])clothing.set(k,{drawable:1,texture:0,palette:0});
 props.set(0,{drawable:30,texture:1});
 clock+=1200;await enterClient(building.site);
 assert.equal(hud().kind,'carrying');assert.equal(hud().action,'build');
 assert.equal((await D.activeTask(c,'fixture',id,work.shiftId)).taskId,material.taskId);
 assert.equal(JSON.parse(data.get('regal:construction:material')).model,123456);
 await c.query("UPDATE regal_construction_tasks SET started_at=clock_timestamp()-interval '10 seconds' WHERE task_id=$1",[material.taskId]);
 await action('build');assert.equal(hud().kind,'paid');assert.equal(hud().reward,'150');assert.equal(hud().completed,1);
 assert.equal(data.get('regal:construction:material'),'');
 const progress=client.browser('hud').calls.filter(a=>a[0]==='regal:hud:context').map(a=>JSON.parse(a[1]).construction);
 assert.ok(progress.some(s=>s?.kind==='building'&&s.progress>0&&s.progress<1));
 assert.equal((await build('build',work.shiftId,material.taskId)).code,'replayed');
 assert.equal((await c.query("SELECT COUNT(*)::int AS n FROM regal_cash_ledger WHERE source='job:construction'")).rows[0].n,1);
 p.position=building.office;await client.tick(4000);await action('officeOpen');client.emit('regal:constructionOfficeUI:ready');
 assert.equal(officeUI().mode,'active');assert.equal(officeUI().xp,'10');assert.equal(officeUI().canEnd,true);
 client.emit('regal:constructionOfficeUI:end');await client.drain();await client.tick();
 assert.equal(officeUI().mode,'report');assert.equal(officeUI().report.earned,'150');assert.equal(officeUI().report.completed,1);assert.equal(officeUI().report.xp,'10');
 assert.equal(props.get(0).drawable,30);assert.equal(clothing.get(3).drawable,1);
 client.emit('regal:constructionOfficeUI:close');await client.tick();assert.equal(client.gui.cursor.visible,false);
 assert.equal(await readCash(c,'fixture',id),'150');client=null;p.position=f.office;
 let shift=await office('officeStart','walk');assert.equal(shift.code,'started');assert.equal(shift.uniformStatus,'worn');
 p.position=building.office;assert.notEqual((await build('start')).code,'started');
 p.position=f.pickup;let offers=await delivery('open');assert.deepEqual(offers.offers.map(r=>r.type),['documents','food']);assert.deepEqual(offers.batches,[]);
 let job=await delivery('start','docs');assert.equal(job.code,'started');assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.parcelJobId===job.job.jobId).length,1);
 // Reconnect with the issued parcel, open inventory, then let its deadline
 // expire without closing the modal. The bundled bridge must request a new
 // authoritative inventory snapshot (and revision) after delivery sync.
 await enterClient(f.pickup);await client.press(0x49);client.emit('regal:inventoryUI:ready');await client.drain();
 const inv=()=>client.state('inventory','regal:inventoryUI:state');
 const issued=inv();assert.ok(issued.items.some(i=>i.parcelJobId===job.job.jobId));
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '901 seconds' WHERE job_id=$1",[job.job.jobId]);
 await client.tick(16000);assert.ok(client.browser('inventory'));const expired=inv();
 assert.ok(!expired.items.some(i=>i.parcelJobId===job.job.jobId));assert.equal(BigInt(expired.version),BigInt(issued.version)+1n);
 assert.equal(await professionXp(c,'fixture',id),'0');
 client.emit('regal:inventoryUI:close');await client.drain();client=null;p.position=f.pickup;
 job=await delivery('start','docs');assert.equal(job.code,'started');
 p.position=job.job.destination;assert.equal((await delivery('finish',job.job.jobId)).code,'tooSoon');
 // Advance persisted clock only in this throwaway test database.
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.job.jobId]);
 let receipt=await delivery('finish',job.job.jobId);assert.equal(receipt.code,'paid');assert.equal(await professionXp(c,'fixture',id),'80');
 const first=receipt.receipt.reward;
 p.position=f.office;let end=await office('officeEnd',shift.shift.shiftId);assert.equal(end.code,'ended');assert.equal(end.report.earned,first);assert.equal(clothing.get(3).drawable,1);
 // Real instructor offer and school state machine using a native vehicle double.
 const tick=async(ms)=>{clock+=ms;for(const x of pulses.filter(x=>x.ms===250))await x.fn();};
 const sweep=async()=>{clock+=500;for(const x of pulses.filter(x=>x.ms===500))await x.fn();};
 async function passExam(index,category,model){
   const route=f.school[index];p.position=route.bay.kiosk;
   const offer=await invoke('regal:school:','officeOpen');assert.equal(offer.status,'ready');
   const offerKey=out.findLast(o=>o.name==='regal:school:officeResult').args[0];
   for(const fn of events.get('regal:school:officeStart'))await fn(p,offerKey,category);
   const exam=[...vehicles.values()][0];assert.equal(exam.model,model);
   p.position=building.office;assert.equal((await build('start')).code,'activityBusy');
   p.vehicle=exam;exam.occupants=[p];p.position=exam.position=route.points[0];
   await tick(250);
   const last=route.points.at(-1).x,step=category==='A'?5:-5;
   for(let x=route.points[0].x+step;step>0?x<=last:x>=last;x+=step){p.position=exam.position=xyz(x);exam.velocity.x=x===last?0:step*2;await tick(500);}
   assert.equal(await require('../packages/rp/driving-school/licenses').hasLicense(c,'fixture',id,category),true);
   p.vehicle=null;exam.occupants=[];await sweep();assert.equal(vehicles.size,0);
 }
 await passExam(0,'A',201);
 p.position=f.office;shift=await office('officeStart','scooter');assert.equal(shift.code,'started');assert.equal(shift.service.rank.id,'senior');assert.equal(shift.service.rank.minXp,'80');assert.equal(shift.service.rank.nextXp,'200');assert.equal(vehicles.size,1);
 p.position=f.pickup;offers=await delivery('open');assert.ok(offers.offers.some(r=>r.scope==='city'));assert.equal(offers.rank,'senior');assert.deepEqual(offers.batches.map(g=>g.count),[3]);
 assert.equal((await delivery('batchStart','five')).code,'rankRequired');
 const started=await delivery('batchStart','three');assert.equal(started.code,'started');assert.equal(started.batch.jobs.length,3);
 const batch=started.batch;const subtotal=batch.jobs.reduce((s,j)=>s+BigInt(j.reward),0n);
 assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.item==='delivery_parcel').length,3);
 let count=0;
 for(const j of [...batch.jobs].reverse()){
   await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[j.jobId]);
   p.position=j.destination;receipt=await delivery('batchFinish',batch.batchId,j.jobId);assert.equal(receipt.code,'paid');
   if(++count===1){
     for(const fn of events.get('playerQuit')||[])fn(p);selected=false;await sweep();assert.equal(vehicles.size,0);selected=true;
     const restored=await delivery('sync');assert.equal(restored.code,'batch');assert.equal(restored.batch.paid,1);assert.equal(restored.batch.jobs.length,2);
     p.position=f.office;const restoredShift=await office('officeRestore',shift.shift.shiftId);assert.equal(restoredShift.code,'restored');assert.equal(restoredShift.service.rank.id,'senior');assert.equal(vehicles.size,1);
   }
 }
 const final=batch.jobs[0];assert.equal((await delivery('batchFinish',batch.batchId,final.jobId)).code,'replayed');
 assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.item==='delivery_parcel').length,0);
 p.position=f.office;end=await office('officeEnd',shift.shift.shiftId);assert.equal(end.code,'ended');assert.equal(end.report.deliveries,3);assert.equal(end.report.earned,String(subtotal));assert.equal(vehicles.size,0);
 assert.equal(await professionXp(c,'fixture',id),'200');assert.equal(await readCash(c,'fixture',id),String(150n+BigInt(first)+subtotal));
 assert.equal((await office('officeStart','van')).code,'licenseRequired');
 await passExam(1,'B',203);
 p.position=f.office;shift=await office('officeStart','van');assert.equal(shift.code,'started');assert.equal(shift.service.rank.id,'forwarder');assert.equal(shift.service.rank.minXp,'200');assert.equal([...vehicles.values()][0].model,202);
 p.position=f.pickup;offers=await delivery('open');assert.deepEqual(offers.batches.map(g=>g.count),[3,5]);
 // Observe a continuous driver and confirmed damage in the same service vehicle.
 const fragile=await delivery('start','fragile');assert.equal(fragile.code,'started');
 const van=[...vehicles.values()][0];p.vehicle=van;van.occupants=[p];p.position=van.position=f.pickup;
 await sweep();van.bodyHealth=850;await sweep();
 assert.ok(out.some(o=>o.name==='regal:delivery:damaged'&&o.args[0]===fragile.job.jobId));
 p.vehicle=null;van.occupants=[];assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.item==='delivery_parcel').length,0);
 assert.equal(await readCash(c,'fixture',id),String(150n+BigInt(first)+subtotal));assert.equal(await professionXp(c,'fixture',id),'200');
 const five=await delivery('batchStart','five');assert.equal(five.code,'started');assert.equal(five.batch.jobs.length,5);
 const totalFive=five.batch.jobs.reduce((s,j)=>s+BigInt(j.reward),0n);
 for(const j of five.batch.jobs){
   await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[j.jobId]);
   p.position=j.destination;assert.equal((await delivery('batchFinish',five.batch.batchId,j.jobId)).code,'paid');
 }
 van.position=f.service[1].bay.slot;p.position=f.office;
 end=await office('officeEnd',shift.shift.shiftId);assert.equal(end.code,'ended');assert.equal(end.report.deliveries,5);assert.equal(end.report.earned,String(totalFive));assert.equal(vehicles.size,0);
 assert.equal(await readCash(c,'fixture',id),String(150n+BigInt(first)+subtotal+totalFive));assert.equal(await professionXp(c,'fixture',id),'250');
 assert.deepEqual(warnings,[]);
});

test('actual walking-only server boot reads configured professional rank without service fleet or license migration',async t=>{
 const f=fixture(),base=path.join(__dirname,'../packages/rp'),vm=require('node:vm');
 for(const k of Object.keys(f.env))if(/^REGAL_(DRIVING_SCHOOL|SHARED_ACTIVITIES|DELIVERY_(TRANSPORT|CITY|FRAGILE|BATCH|PRICING|RECIPIENT_NPC|EMBEDDED_MAP|UNIFORM|ROAD_LAYER))/.test(k))delete f.env[k];
 f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes.slice(0,2));f.env.REGAL_DELIVERY_RANK_THRESHOLDS='{"courier":5,"senior":10,"forwarder":20}';
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),db=new PGlite();t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await require('../packages/rp/jobs/courier').prepareCourier(c);const store=new Store(c),id=(await store.create('walk','walk-profile','Анна','Север')).id;
 const events=new Map(),out=[],warnings=[],npc={};let clock=1000;
 const p={health:100,dimension:0,position:f.office,call:(name,args)=>out.push({name,args}),playAnimation(){return true;},stopAnimation(){return true;}};
 const mp={events:{add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),addCommand(){}},Vector3:class{},joaat:()=>102,peds:{new:()=>npc,exists:p=>p===npc}};
 vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{mp,process:{env:f.env},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
   if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:q=>q===p?{owner:'walk',characterId:id}:null})};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   const real=require(path.join(base,k));
   if(['./jobs/directory','./jobs/warehouse','./inventory'].includes(k))return {...real,install:(m,o)=>real.install(m,{...o,now:()=>clock,schedule:()=>{},pause:async ms=>{clock+=ms;}})};
   return real;
 }});
 let sequence=0;
 const invoke=async(ns,action,...args)=>{clock+=1200;const key='walk'+(++sequence);for(const cb of events.get(ns+action)||[])await cb(p,key,...args);const res=out.findLast(o=>o.args[0]===key&&o.name===ns+(ns==='regal:jobs:'?'officeResult':'result'));return res&&JSON.parse(res.args[1]);};
 const office=(...a)=>invoke('regal:jobs:',...a),delivery=(...a)=>invoke('regal:delivery:',...a);
 const before=await office('officeOpen');assert.equal(before.service.rank.nextXp,'5');assert.equal(before.service.transportAvailable,false);assert.equal(before.ordersReady,true);
 assert.equal(events.has('playerEnterVehicle'),false);assert.equal((await office('officeStart','scooter')).code,'invalid');
 const shift=await office('officeStart','walk');assert.equal(shift.code,'started');
 p.position=f.pickup;const job=await delivery('start','docs');assert.equal(job.code,'started');
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.job.jobId]);
 p.position=job.job.destination;assert.equal((await delivery('finish',job.job.jobId)).code,'paid');
 p.position=f.office;const ended=await office('officeEnd',shift.shift.shiftId);
 assert.equal(ended.code,'ended');assert.equal(ended.report.xp,'10');assert.equal(ended.service.rank.id,'senior');assert.equal(ended.service.xp,'10');assert.equal(ended.service.transportAvailable,false);
 assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=52')).rows.length,0);assert.deepEqual(warnings,[]);
});

test('restored narrow ordinary boot shares a lease and durable exclusion between walking and builder across reconnect',async t=>{
 const f=fixture(),base=path.join(__dirname,'../packages/rp'),vm=require('node:vm');
 for(const k of Object.keys(f.env))if(/^REGAL_(DRIVING_SCHOOL|SHARED_ACTIVITIES|DELIVERY_(TRANSPORT|CITY|FRAGILE|BATCH|PRICING|RECIPIENT_NPC|EMBEDDED_MAP|UNIFORM|ROAD_LAYER))/.test(k))delete f.env[k];
 const building=builder(f);f.env.REGAL_WALKING_CONSTRUCTION_ENABLED='1';f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes.slice(0,1));f.env.REGAL_DELIVERY_RANK_THRESHOLDS='{"courier":5,"senior":10,"forwarder":20}';
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),db=new PGlite();t.after(()=>db.close());
 let onPaidBeforeCommit=null;
 const c={query:(...args)=>db.query(...args),tx:(fn,guard)=>db.transaction(async t=>{const out=await fn(t);if(out?.code==='paid'&&onPaidBeforeCommit){const hook=onPaidBeforeCommit;onPaidBeforeCommit=null;await hook();}guard?.();return out;})};
 await require('../packages/rp/jobs/courier').prepareCourier(c);const store=new Store(c),id=(await store.create('walk','walk-profile','Анна','Север')).id;
 const events=new Map(),out=[],warnings=[],npc={};let clock=1000,onPause=null;
 let generation=Object.freeze({owner:'walk',characterId:id});const p={id:1,health:100,dimension:0,position:f.office,call:(name,args)=>out.push({name,args}),playAnimation(){return true;},stopAnimation(){return true;}};
 const mp={events:{add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),addCommand(){}},players:{at:i=>i===1?p:null,exists:q=>q===p},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z})}},joaat:()=>102,peds:{new:(model,position,o)=>Object.assign(npc,{id:1,model,position,dimension:o.dimension}),at:i=>i===1?npc:null,exists:p=>p===npc}};
 vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{mp,process:{env:f.env},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
   if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:q=>q===p?{...generation}:null,selectedIdentity:q=>q===p?generation:null})};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   const real=require(path.join(base,k));
   if(['./jobs/directory','./jobs/warehouse','./jobs/construction-session','./inventory'].includes(k))return {...real,install:(m,o)=>real.install(m,{...o,now:()=>clock,schedule:()=>{},pause:async ms=>{clock+=ms;if(onPause)await onPause();}})};
   return real;
 }});
 let sequence=0;
 const invoke=async(ns,action,...args)=>{clock+=1200;const key='walk'+(++sequence);for(const cb of events.get(ns+action)||[])await cb(p,key,...args);const res=out.findLast(o=>o.args[0]===key&&o.name===ns+(ns==='regal:jobs:'?'officeResult':'result'));return res&&JSON.parse(res.args[1]);};
 const office=(...a)=>invoke('regal:jobs:',...a),delivery=(...a)=>invoke('regal:delivery:',...a);
 const build=(...a)=>invoke('regal:construction:',...a);
 assert.equal(events.get('regal:jobs:request').length,1);
 p.position=building.office;const work=await build('start');assert.equal(work.code,'started');
 p.position=f.office;assert.equal((await office('officeStart','walk')).code,'activityBusy');
 generation=Object.freeze({...generation});
 assert.equal((await office('officeStart','walk')).code,'activityBusy');
 p.position=building.office;assert.equal((await build('end',work.shift.shiftId)).code,'ended');
 p.position=f.office;
 const before=await office('officeOpen');assert.equal(before.service.rank.nextXp,'5');assert.equal(before.service.transportAvailable,false);assert.equal(before.ordersReady,true);
 assert.equal(events.has('playerEnterVehicle'),false);assert.equal((await office('officeStart','scooter')).code,'invalid');
 const shift=await office('officeStart','walk');assert.equal(shift.code,'started');
 p.position=building.office;assert.equal((await build('start')).code,'activityBusy');
 generation=Object.freeze({...generation});assert.equal((await build('start')).code,'activityBusy');
 p.position=f.pickup;const job=await delivery('start','docs');assert.equal(job.code,'started');
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.job.jobId]);
 p.position=job.job.destination;
 // A real native death and spawn can leave the very same selected character
 // and wrapper alive before the next 100ms handoff sample.
 onPause=async()=>{onPause=null;p.health=0;for(const cb of events.get('playerDeath')||[])await cb(p);p.health=100;for(const cb of events.get('playerSpawn')||[])await cb(p);};
 assert.equal(await delivery('finish',job.job.jobId),undefined,'retired handoff must not reply or settle across respawn');
 const {readCash}=require('../packages/rp/economy/cash'),{snapshot}=require('../packages/rp/inventory/move');
 assert.equal(await readCash(c,'walk',id),'0');assert.equal((await snapshot(c,'walk',id)).items[0].parcelJobId,job.job.jobId);
 assert.equal((await delivery('sync')).job.jobId,job.job.jobId);
 onPaidBeforeCommit=async()=>{p.health=0;for(const cb of events.get('playerDeath')||[])await cb(p);p.health=100;for(const cb of events.get('playerSpawn')||[])await cb(p);};
 assert.equal(await delivery('finish',job.job.jobId),undefined,'revoked exact handoff before commit cannot report a stale payout');
 assert.equal(await readCash(c,'walk',id),'0','pre-COMMIT revocation must roll back cash');
 assert.equal((await snapshot(c,'walk',id)).items[0].parcelJobId,job.job.jobId);
 assert.equal((await delivery('sync')).job.jobId,job.job.jobId);
 const paid=await delivery('finish',job.job.jobId);assert.equal(paid.code,'paid');assert.equal(paid.receipt.reward,'100');
 const replay=await delivery('finish',job.job.jobId);assert.equal(replay.code,'replayed');assert.deepEqual(replay.receipt,paid.receipt);
 assert.equal(await readCash(c,'walk',id),'100');assert.equal((await snapshot(c,'walk',id)).items.length,0);
 p.position=f.office;const ended=await office('officeEnd',shift.shift.shiftId);
 assert.equal(ended.code,'ended');assert.equal(ended.report.xp,'10');assert.equal(ended.service.rank.id,'senior');assert.equal(ended.service.xp,'10');assert.equal(ended.service.transportAvailable,false);
 assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=52')).rows.length,0);assert.deepEqual(warnings,[]);
});

test('restored walking-only acceptance checker is configuration only and refuses unsafe settings',()=>{
 const f=fixture();
 for(const k of Object.keys(f.env))if(/^REGAL_(DRIVING_SCHOOL|SHARED_ACTIVITIES|DELIVERY_(TRANSPORT|CITY|FRAGILE|BATCH|PRICING|RECIPIENT_NPC|EMBEDDED_MAP|UNIFORM|ROAD_LAYER))/.test(k))delete f.env[k];
 f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes.slice(0,1));
 const inspect=require('../tools/check-delivery-walking-profile.cjs').inspect;
 assert.deepEqual(inspect(f.env,f.config),{configReady:true,nativeAccepted:false,activationAllowed:false,mode:'walking',issues:[]});
 assert.equal(inspect(f.env,{...f.config,port:22005}).configReady,false);
 assert.equal(inspect({...f.env,REGAL_COURIER_ENABLED:'1'},f.config).configReady,false);
 assert.equal(inspect({...f.env,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify(f.routes.slice(0,2))},f.config).configReady,false);
});
test('restored narrow profile rejects overlap, advanced features and partial flags',()=>{
 const f=fixture();builder(f);
 for(const k of Object.keys(f.env))if(/^REGAL_(DRIVING_SCHOOL|SHARED_ACTIVITIES|DELIVERY_(TRANSPORT|CITY|FRAGILE|BATCH|PRICING|RECIPIENT_NPC|EMBEDDED_MAP|UNIFORM|ROAD_LAYER))/.test(k))delete f.env[k];
 f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes.slice(0,1));
 f.env.REGAL_WALKING_CONSTRUCTION_ENABLED='1';
 const profile=require('../packages/rp/jobs/walking-construction-profile');
 assert.ok(profile.options(f.env,f.config));
 for(const k of ['REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_DEALER_ENABLED'])assert.equal(profile.options({...f.env,[k]:'1'},f.config),null);
 assert.equal(profile.options({...f.env,REGAL_DELIVERY_ORDERS_ENABLED:'0'},f.config),null);
 assert.equal(profile.options(f.env,{...f.config,port:22005}),null);
 builder(f,f.office);assert.equal(profile.options(f.env,f.config),null);
});
test('standalone boot registers builder only for an explicitly valid profile; disabled or incomplete never spawns foreman',()=>{
 const f=fixture();builder(f);
 const standalone=Object.fromEntries(Object.entries(f.env).filter(([k])=>!/^REGAL_(DELIVERY|DRIVING_SCHOOL|SHARED_ACTIVITIES)/.test(k)));
 const vm=require('node:vm'),base=path.join(__dirname,'../packages/rp');
 function boot(env){
  const events=new Map(),peds=new Map(),warnings=[];
  const mp={events:{add:(n,fn)=>events.set(n,fn),addCommand(){}},joaat:()=>105,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},peds:{new:(model,position,o)=>{const p={id:1,model,position,dimension:o.dimension,destroy(){peds.delete(1);}};peds.set(1,p);return p;},at:i=>peds.get(i),exists:p=>peds.get(p?.id)===p}};
  vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{mp,process:{env},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
   if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:()=>null})};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
   if(k==='./characters/database')throw Error('Boot must not open the database');
   if(k==='./inventory')return {install:()=>({})};return require(path.join(base,k));
  }});
  return {events,peds,warnings};
 }
 const valid=boot(standalone);assert.equal(valid.events.has('regal:construction:start'),true);assert.equal(valid.events.has('regal:jobs:request'),true);assert.equal(valid.peds.size,1);assert.deepEqual(valid.warnings,[]);
 for(const env of [{...standalone,REGAL_CONSTRUCTION_ENABLED:'0'},{...standalone,REGAL_CONSTRUCTION_FOREMAN:'{}'},{...standalone,REGAL_SHARED_ACTIVITIES_ENABLED:'1'},{...standalone,REGAL_DELIVERY_ORDERS_ENABLED:'1'}]){
  const failed=boot(env);assert.equal(failed.events.has('regal:construction:start'),false);assert.equal(failed.peds.size,0);
 }
});

const dealer=require('../packages/rp/vehicles/dealer-adapter');
const dealerEnv=(env,point)=>({...env,REGAL_DEALER_ENABLED:'1',REGAL_DEALER_LOCATIONS:JSON.stringify([{id:'premium',point,models:['blista']}])});
test('closed dealer accepts validated mixed configuration and rejects every reserved interaction and checkpoint',()=>{
 const f=fixture(),b=builder(f),safe=xyz(2500,1000);
 const good=dealer.options(dealerEnv(f.env,safe),f.config);assert.ok(good);assert.deepEqual(good[0].point,safe);
 for(const p of [f.office,f.pickup,...f.routes.map(r=>r.dropoff),...f.batches.flatMap(g=>g.routes.map(r=>r.dropoff)),...f.service.map(r=>r.bay.slot),...f.school.map(r=>r.bay.kiosk),...f.school.map(r=>r.bay.slot),...f.school.flatMap(r=>r.points),b.office,b.pickup,b.site]){
  const point=xyz(p.x,p.y);assert.equal(dealer.options(dealerEnv(f.env,point),f.config),null,JSON.stringify(point));
 }
 assert.equal(dealer.options(dealerEnv(f.env,xyz(f.school[0].points[2].x+10)),f.config),null);
 assert.ok(dealer.options(dealerEnv(f.env,xyz(f.school[0].points[2].x+10.01)),f.config));
 assert.equal(dealer.options(dealerEnv(f.env,xyz(b.site.x+8,b.site.y)),f.config),null);
 assert.ok(dealer.options(dealerEnv(f.env,xyz(b.site.x+8.01,b.site.y)),f.config));
});
test('dealer accepts individually valid walking delivery, motor delivery, school or standalone construction',()=>{
 const f=fixture(),b=builder(f),safe=xyz(2500,1000);
 const buildOnly=standaloneEnv(f.env);
 assert.ok(dealer.options(dealerEnv(buildOnly,safe),f.config));assert.equal(dealer.options(dealerEnv(buildOnly,b.site),f.config),null);
 const schoolOnly=Object.fromEntries(Object.entries(f.env).filter(([k])=>!/^REGAL_(DELIVERY|CONSTRUCTION|SHARED_ACTIVITIES)/.test(k)));
 assert.ok(dealer.options(dealerEnv(schoolOnly,safe),f.config));assert.equal(dealer.options(dealerEnv(schoolOnly,f.school[0].points[1]),f.config),null);
 const motor=Object.fromEntries(Object.entries(f.env).filter(([k])=>!/^REGAL_(DRIVING_SCHOOL|CONSTRUCTION|SHARED_ACTIVITIES)/.test(k)));
 assert.ok(dealer.options(dealerEnv(motor,safe),f.config));assert.equal(dealer.options(dealerEnv(motor,f.service[0].bay.slot),f.config),null);
 const walk={...motor,REGAL_DELIVERY_TRANSPORT_ENABLED:'0',REGAL_DELIVERY_CITY_ENABLED:'0',REGAL_DELIVERY_FRAGILE_ENABLED:'0',REGAL_DELIVERY_BATCH_ENABLED:'0',REGAL_DELIVERY_RECIPIENT_NPC_ENABLED:'0',REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify(f.routes.slice(0,2))};
 assert.ok(dealer.options(dealerEnv(walk,safe),f.config));assert.equal(dealer.options(dealerEnv(walk,f.pickup),f.config),null);
});
test('dealer refuses partial or inconsistent active profiles without registering events or accessing storage',()=>{
 const f=fixture();builder(f);const safe=xyz(2500,1000);
 for(const patch of [{REGAL_SHARED_ACTIVITIES_ENABLED:'0'},{REGAL_DRIVING_SCHOOL_ENABLED:'0'},{REGAL_DELIVERY_ORDERS_ENABLED:'0'},{REGAL_DELIVERY_TRANSPORT_ENABLED:'0'},{REGAL_DELIVERY_OFFICE_POINT:'{}'},{REGAL_DELIVERY_BATCH_ROUTES:'[]'},{REGAL_CONSTRUCTION_ROUTES:'[]'},{REGAL_DRIVING_SCHOOL_ROUTES:'[]'},{REGAL_DELIVERY_TRANSPORT_BAYS:'[]'},{REGAL_DELIVERY_UNIFORM_COMPONENTS:'[]'},{REGAL_COURIER_ENABLED:'1'},{REGAL_DRIVING_SCHOOL_ENABLED:'maybe'}]){
  const env=dealerEnv({...f.env,...patch},safe);assert.equal(dealer.options(env,f.config),null,JSON.stringify(patch));
  assert.equal(dealer.install({events:{add(){throw Error('must not register');}}},{env,config:f.config,getStore:()=>{throw Error('must not read');}}),null);
 }
 const only={...dealerEnv(standaloneEnv(f.env),safe),REGAL_CONSTRUCTION_ENABLED:'0',REGAL_CONSTRUCTION_MATERIAL_ENABLED:'1'};assert.equal(dealer.options(only,f.config),null);
});
test('closed mixed dealer install only registers contract and publishes confirmed dealer points; no initialization',()=>{
 const f=fixture(),b=builder(f),safe=xyz(2500,1000);let reads=0;
 f.env.REGAL_GARAGE_ENABLED='1';f.env.REGAL_GARAGE_BAY=JSON.stringify({kiosk:xyz(2700,1000),slot:xyz(2720,1000),heading:90,dimension:0});
 const env=dealerEnv(f.env,safe),handlers=new Map(),calls=[];
 const player={call:(...args)=>calls.push(args)},stranger={call(){throw Error('not authorized');}};
 const view=dealer.install({events:{add:(name,fn)=>handlers.set(name,fn)}},{env,config:f.config,getStore:()=>{reads++;throw Error('must not initialize');},getContext:p=>p===player?{owner:'fixture',characterId:'1'}:null});
 assert.ok(view);assert.deepEqual([...handlers.keys()],['regal:dealer:open','regal:dealer:buy','regal:dealer:settle','regal:dealer:recover','regal:dealer:ack','regal:dealer:close','playerStartEnterVehicle','playerStartExitVehicle','playerEnterVehicle','playerExitVehicle','playerDeath','playerSpawn','playerQuit']);
 view.announce(stranger);for(const n of ['playerStartEnterVehicle','playerEnterVehicle','playerStartExitVehicle','playerExitVehicle','playerDeath','playerSpawn'])handlers.get(n)(player);view.announce(player);assert.deepEqual(calls,[['regal:dealer:points',[JSON.stringify([{id:'premium',point:safe}])]]]);assert.equal(reads,0);
 assert.equal(dealer.options(dealerEnv(f.env,xyz(2708,1000)),f.config),null);
 assert.equal(dealer.options(dealerEnv(f.env,xyz(2730,1000)),f.config),null);
 assert.ok(dealer.options(dealerEnv(f.env,xyz(2730.01,1000)),f.config));
 assert.equal(dealer.options(dealerEnv(f.env,b.site),f.config),null);
});
test('dealer point clearance uses dimension and true 3D separation, not a fictional map',()=>{
 const f=fixture(),safe=xyz(2500,1000),schoolOnly=Object.fromEntries(Object.entries(f.env).filter(([k])=>!/^REGAL_(DELIVERY|CONSTRUCTION|SHARED_ACTIVITIES)/.test(k)));
 schoolOnly.REGAL_DRIVING_SCHOOL_ROUTES=JSON.stringify(f.school.map(r=>({...r,bay:{...r.bay,dimension:1},points:r.points.map(p=>({...p,dimension:1}))})));
 assert.ok(dealer.options(dealerEnv(schoolOnly,f.school[0].points[1]),f.config));
 assert.ok(dealer.options(dealerEnv(f.env,{...f.school[0].points[2],z:41}),f.config));
 assert.equal(dealer.options(dealerEnv(f.env,{...f.school[0].points[2],z:40}),f.config),null);
 assert.ok(dealer.options(dealerEnv(f.env,safe),f.config));
});
