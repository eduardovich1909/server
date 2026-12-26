'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {inspect}=require('../tools/check-school-profile.cjs');
// Synthetic geometry only; never real GTA operator data.
const p=(x,y=0,dimension=0)=>({x,y,z:0,dimension});
const route=(category,model,x)=>({id:'exam-'+category.toLowerCase(),category,model,maxSeconds:120,
 bay:{kiosk:p(x,0),slot:p(x,20),heading:90,dimension:0},points:[p(x,20),p(x,45),p(x,70)]});
const routes=[route('A','faggio',0),route('B','blista',100)];
const env={REGAL_AUTH_ENABLED:'1',REGAL_DRIVING_SCHOOL_ENABLED:'1',REGAL_DRIVING_SCHOOL_NPC_ENABLED:'1',REGAL_COURIER_ENABLED:'0',REGAL_WELCOME_SUPPLY_ENABLED:'0',REGAL_TEST_DATABASE_URL:'postgres://fixture:PRIVATE_SENTINEL@127.0.0.1/regal_test',REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(routes)};
const config={bind:'127.0.0.1',announce:false,port:22205,'enable-nodejs':true};
const checked=(patch={},conf=config)=>inspect({...env,...patch},conf);
const changed=(rs)=>checked({REGAL_DRIVING_SCHOOL_ROUTES:JSON.stringify(rs)});
test('standalone candidate passes syntax only, including same exact instructor kiosk with independent slots',()=>{
 assert.deepEqual(checked(),{configReady:true,nativeAccepted:false,mode:'standalone',issues:[]});
 const shared=structuredClone(routes);shared[1].bay.kiosk=shared[0].bay.kiosk;
 assert.equal(changed(shared).configReady,true);
});
test('reject ordinary and QA profiles, invalid/overlapping ports, explicit trial, competing systems and malformed flags',()=>{
 for(const patch of [{REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa'},{regal_qa_diagnostics_enabled:'1'},{REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL.replace('regal_test','regal_prod')},{REGAL_COURIER_ENABLED:'1'},{REGAL_COURIER_ENABLED:undefined},{REGAL_WELCOME_SUPPLY_ENABLED:'1'},{REGAL_DRIVING_SCHOOL_NPC_ENABLED:'0'},{REGAL_DELIVERY_OFFICE_ENABLED:'1'},{REGAL_SHARED_ACTIVITIES_ENABLED:'1'},{REGAL_CONSTRUCTION_ENABLED:'1'},{REGAL_GARAGE_ENABLED:'1'},{REGAL_DEALER_ENABLED:'1'},{REGAL_MONITOR_ENABLED:'1'},{REGAL_DELIVERY_CITY_ENABLED:'yes'}]){
  const r=checked(patch);assert.equal(r.configReady,false);assert.equal(r.nativeAccepted,false);assert.ok(r.issues.length);
 }
 for(const patch of [{port:22004},{port:22005},{port:22105},{port:22107},{port:65535},{announce:true},{bind:'0.0.0.0'},{'enable-nodejs':false},{fqdn:'external.example'},{'fastdl-host':'external.example'}])assert.equal(checked({}, {...config,...patch}).configReady,false);
});
test('exact production parser denies invalid categories/models/routes and preflight denies unsafe geometry',()=>{
 const copy=()=>structuredClone(routes);
 for(const mutate of [r=>r.pop(),r=>r[1].category='A',r=>r[0].model='blista',r=>r[0].points[1]=p(0,22),r=>r[0].points[1]=p(0,700),r=>r[0].points[0]=p(0,40),r=>r[0].bay.heading=360,r=>r[0].bay.dimension=1,r=>{r[0].bay.dimension=1;r[0].points=r[0].points.map(x=>({...x,dimension:1}));}]){
  const r=copy();mutate(r);assert.equal(changed(r).configReady,false);
 }
 for(const [mutate,issue] of [
  [r=>r[1].bay.kiosk=p(3,0),'interaction-overlap'],
  [r=>{r[1].bay.slot=p(1,20);r[1].points[0]=p(1,20);},'vehicle-overlap'],
  [r=>r[1].bay.kiosk=p(0,22),'vehicle-overlap'],
  [r=>r[0].points[1]=p(100,20),'route-overlap'],
  [r=>r[0].points[1]=p(100,0),'route-overlap'],
  [r=>r[0].points[1]=p(100,45),'route-overlap']
 ]){const r=copy();mutate(r);assert.ok(changed(r).issues.includes(issue),issue);}
});
test('CLI is read-only and only prints fixed diagnostic codes; explicit standalone mode required',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'school-profile-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'conf.json');const raw=JSON.stringify(config);fs.writeFileSync(file,raw);
 const cli=path.join(__dirname,'../tools/check-school-profile.cjs');
 const run=(args,patch={})=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',env:{...env,...patch}});
 assert.equal(run(['--standalone-school',file]).status,0);
 assert.equal(run([file]).status,1);
 const bad=run(['--standalone-school',file],{REGAL_TEST_DATABASE_URL:'PRIVATE_SENTINEL'});assert.equal(bad.status,1);assert.doesNotMatch(bad.stdout+bad.stderr,/PRIVATE_SENTINEL|\/tmp\//);
 assert.deepEqual(JSON.parse(bad.stdout).nativeAccepted,false);assert.equal(fs.readFileSync(file,'utf8'),raw);
});
