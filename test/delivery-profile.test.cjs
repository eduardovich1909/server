'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {inspect}=require('../tools/check-delivery-profile.cjs');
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
test('full-profile server boot with native doubles and disposable PostgreSQL: walk, A/B exams, scooter/van, batches, damage and return',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
 const {prepareParcels,professionXp}=require('../packages/rp/jobs/parcels'),{readCash}=require('../packages/rp/economy/cash'),{snapshot}=require('../packages/rp/inventory/move');
 const vm=require('node:vm'),base=path.join(__dirname,'../packages/rp'),db=new PGlite();
 t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareParcels(c);const store=new Store(c),id=(await store.create('fixture','full-profile','Анна','Север')).id;
 const f=fixture();f.routes[0].xp=400;f.env.REGAL_DELIVERY_WAREHOUSE_ROUTES=JSON.stringify(f.routes);for(const r of f.batches[0].routes)r.xp=200;f.env.REGAL_DELIVERY_BATCH_ROUTES=JSON.stringify(f.batches);
 assert.equal(inspect(f.env,f.config).configReady,true);
 const events=new Map(),commands=new Map(),peds=new Map(),vehicles=new Map(),pulses=[],out=[],warnings=[],clothing=new Map([3,4,6,8,11].map(k=>[k,{drawable:1,texture:0,palette:0}]));
 let seq=0,clock=1000,selected=false;
 const p={id:1,model:101,health:100,dimension:0,position:f.office,vehicle:null,seat:0,call:(name,args)=>out.push({name,args}),outputChatBox(){},playAnimation(){return true;},stopAnimation(){return true;},getClothes:k=>clothing.get(k),setClothes:(k,drawable,texture,palette)=>clothing.set(k,{drawable,texture,palette})};
 const getContext=q=>selected&&q===p?{owner:'fixture',characterId:id}:null;
 const range=items=>(pos,n,dim,cb)=>{for(const e of items)if(e.dimension===dim&&Math.hypot(pos.x-e.position.x,pos.y-e.position.y,pos.z-e.position.z)<=n)cb(e);};
 const create=(pool,model,position,opts)=>{const entity={id:++seq,model,position,dimension:opts.dimension,heading:opts.heading,bodyHealth:1000,engineHealth:1000,occupants:[],velocity:{x:0,y:0,z:0},getOccupant(n){return this.occupants[n]||null;},getOccupants(){return this.occupants;},destroy(){pool.delete(this.id);}};pool.set(entity.id,entity);return entity;};
 const poolApi=pool=>({new:(...a)=>create(pool,...a),at:i=>pool.get(i),exists:e=>pool.get(e?.id)===e,forEachInRange:(...a)=>range(pool.values())(...a)});
 const mp={events:{add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),addCommand:(n,fn)=>commands.set(n,fn)},players:{forEachInRange:range([p])},peds:poolApi(peds),vehicles:poolApi(vehicles),
 Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:k=>({mp_m_freemode_01:101,s_m_m_postal_01:102,a_m_y_business_01:103,s_m_m_autoshop_01:104,faggio:201,speedo:202,blista:203})[k]};
 const schedule=(fn,ms)=>pulses.push({fn,ms});
 vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{mp,process:{env:f.env},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
   if(k==='fs')return {readFileSync:()=>JSON.stringify(f.config)};if(k==='path')return path;
   if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:getContext})};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   const real=require(path.join(base,k));
   if(['./vehicles/shared-activities','./jobs/directory','./jobs/warehouse','./jobs/transport-session','./driving-school/session','./inventory'].includes(k))return {...real,install:(m,o)=>real.install(m,{...o,now:()=>clock,schedule,pause:async ms=>{clock+=ms;}})};
   return real;
 }});
 assert.deepEqual(warnings,[]);assert.equal(events.get('playerEnterVehicle').length,1);assert.equal(peds.size,14);
 for(const name of ['regal:jobs:request','regal:jobs:officeStart','regal:delivery:batchStart','regal:delivery:batchFinish','regal:school:officeStart','regal:inventory:requestOpen'])assert.ok(events.has(name),name);
 let request=0;
 const invoke=async(ns,action,...args)=>{clock+=1200;const key='t'+(++request);for(const cb of events.get(ns+action)||[])await cb(p,key,...args);
   const res=out.findLast(o=>o.args[0]===key&&o.name===ns+(ns==='regal:jobs:'&&action!=='request'?'officeResult':ns==='regal:school:'?'officeResult':'result'));return res&&JSON.parse(res.args[1]);};
 const office=(action,...args)=>invoke('regal:jobs:',action,...args),delivery=(action,...args)=>invoke('regal:delivery:',action,...args);
 assert.equal(await office('request'),undefined);selected=true;
 const listing=await office('request');assert.equal(listing.jobs[0].id,'courier');assert.equal(listing.schools.length,2);assert.equal(listing.embeddedMap,true);
 assert.equal((await office('officeStart','scooter')).code,'licenseRequired');
 let shift=await office('officeStart','walk');assert.equal(shift.code,'started');assert.equal(shift.uniformStatus,'worn');
 p.position=f.pickup;let offers=await delivery('open');assert.deepEqual(offers.offers.map(r=>r.type),['documents','food']);assert.deepEqual(offers.batches,[]);
 let job=await delivery('start','docs');assert.equal(job.code,'started');assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.parcelJobId===job.job.jobId).length,1);
 p.position=job.job.destination;assert.equal((await delivery('finish',job.job.jobId)).code,'tooSoon');
 // Advance persisted clock only in this throwaway test database.
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.job.jobId]);
 let receipt=await delivery('finish',job.job.jobId);assert.equal(receipt.code,'paid');assert.equal(await professionXp(c,'fixture',id),'400');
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
   p.vehicle=exam;exam.occupants=[p];p.position=exam.position=route.points[0];
   await tick(250);
   const last=route.points.at(-1).x,step=category==='A'?5:-5;
   for(let x=route.points[0].x+step;step>0?x<=last:x>=last;x+=step){p.position=exam.position=xyz(x);exam.velocity.x=x===last?0:step*2;await tick(500);}
   assert.equal(await require('../packages/rp/driving-school/licenses').hasLicense(c,'fixture',id,category),true);
   p.vehicle=null;exam.occupants=[];await sweep();assert.equal(vehicles.size,0);
 }
 await passExam(0,'A',201);
 p.position=f.office;shift=await office('officeStart','scooter');assert.equal(shift.code,'started');assert.equal(vehicles.size,1);
 p.position=f.pickup;offers=await delivery('open');assert.ok(offers.offers.some(r=>r.scope==='city'));assert.deepEqual(offers.batches.map(g=>g.count),[3]);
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
     p.position=f.office;assert.equal((await office('officeRestore',shift.shift.shiftId)).code,'restored');assert.equal(vehicles.size,1);
   }
 }
 const final=batch.jobs[0];assert.equal((await delivery('batchFinish',batch.batchId,final.jobId)).code,'replayed');
 assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.item==='delivery_parcel').length,0);
 p.position=f.office;end=await office('officeEnd',shift.shift.shiftId);assert.equal(end.code,'ended');assert.equal(end.report.deliveries,3);assert.equal(end.report.earned,String(subtotal));assert.equal(vehicles.size,0);
 assert.equal(await professionXp(c,'fixture',id),'1000');assert.equal(await readCash(c,'fixture',id),String(BigInt(first)+subtotal));
 assert.equal((await office('officeStart','van')).code,'licenseRequired');
 await passExam(1,'B',203);
 p.position=f.office;shift=await office('officeStart','van');assert.equal(shift.code,'started');assert.equal([...vehicles.values()][0].model,202);
 p.position=f.pickup;offers=await delivery('open');assert.deepEqual(offers.batches.map(g=>g.count),[3,5]);
 // Observe a continuous driver and confirmed damage in the same service vehicle.
 const fragile=await delivery('start','fragile');assert.equal(fragile.code,'started');
 const van=[...vehicles.values()][0];p.vehicle=van;van.occupants=[p];p.position=van.position=f.pickup;
 await sweep();van.bodyHealth=850;await sweep();
 assert.ok(out.some(o=>o.name==='regal:delivery:damaged'&&o.args[0]===fragile.job.jobId));
 p.vehicle=null;van.occupants=[];assert.equal((await snapshot(c,'fixture',id)).items.filter(s=>s.item==='delivery_parcel').length,0);
 assert.equal(await readCash(c,'fixture',id),String(BigInt(first)+subtotal));assert.equal(await professionXp(c,'fixture',id),'1000');
 const five=await delivery('batchStart','five');assert.equal(five.code,'started');assert.equal(five.batch.jobs.length,5);
 const totalFive=five.batch.jobs.reduce((s,j)=>s+BigInt(j.reward),0n);
 for(const j of five.batch.jobs){
   await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[j.jobId]);
   p.position=j.destination;assert.equal((await delivery('batchFinish',five.batch.batchId,j.jobId)).code,'paid');
 }
 van.position=f.service[1].bay.slot;p.position=f.office;
 end=await office('officeEnd',shift.shift.shiftId);assert.equal(end.code,'ended');assert.equal(end.report.deliveries,5);assert.equal(end.report.earned,String(totalFive));assert.equal(vehicles.size,0);
 assert.equal(await readCash(c,'fixture',id),String(BigInt(first)+subtotal+totalFive));assert.equal(await professionXp(c,'fixture',id),'1050');
 assert.deepEqual(warnings,[]);
});
