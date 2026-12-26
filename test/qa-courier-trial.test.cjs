'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const courier=require('../packages/rp/jobs/session');
const {runtimeEnv}=require('../packages/rp/characters/qa-profile');
const {Store}=require('../packages/rp/characters/store');
const {readCash}=require('../packages/rp/economy/cash');
const env={REGAL_AUTH_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgresql://qa_fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',
 REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32),REGAL_QA_COURIER_TRIAL_ENABLED:'1'};
const config={bind:'127.0.0.1',announce:false,port:22105};
const proof={database:'regal_qa',role:'qa_fixture',sessionRole:'qa_fixture',isolated:true};
const ordinary={REGAL_AUTH_ENABLED:'1',REGAL_COURIER_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://fixture@127.0.0.1/regal_test'};
test('QA courier opt-in uses exact existing trial route, no mixed or inherited ordinary profile',()=>{
 const q=courier.qaOptions(env,config);assert.ok(q);
 assert.deepEqual(q.route,courier.options(ordinary,{...config,port:22005}));
 assert.equal(courier.options({...env,REGAL_COURIER_ENABLED:'1'},config),null);
 for(const patch of [{REGAL_QA_COURIER_TRIAL_ENABLED:'0'},{REGAL_TEST_DATABASE_URL:ordinary.REGAL_TEST_DATABASE_URL},{REGAL_COURIER_ENABLED:'1'},
  {REGAL_COURIER_ROUTE:'{}'},{REGAL_DELIVERY_OFFICE_ENABLED:'1'},{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},{REGAL_QA_BOOT_ID:undefined},
  {REGAL_QA_DATABASE_URL:ordinary.REGAL_TEST_DATABASE_URL},{regal_test_database_url:ordinary.REGAL_TEST_DATABASE_URL}]){
  assert.equal(courier.qaOptions({...env,...patch},config),null);
 }
 assert.equal(courier.qaOptions(env,{...config,port:22205}),null);
 assert.equal(courier.qaOptions(env,{...config,announce:true}),null);
 assert.equal(runtimeEnv(env,true).REGAL_QA_COURIER_TRIAL_ENABLED,'1');
 assert.equal(runtimeEnv({...env,REGAL_COURIER_ENABLED:'1'},true).REGAL_QA_COURIER_TRIAL_ENABLED,undefined);
 assert.equal(runtimeEnv({...env,REGAL_TEST_DATABASE_URL:ordinary.REGAL_TEST_DATABASE_URL},true).REGAL_QA_COURIER_TRIAL_ENABLED,undefined);
 assert.equal(runtimeEnv({...env,regal_qa_courier_trial_enabled:'1'},false).regal_qa_courier_trial_enabled,undefined);
});
function fixture(profile,getStore){
 let time=0,existsHook=()=>{};const events=new Map(),players=new Map(),identity=new Map(),frames=[];
 const mp={players:{at:id=>players.get(id),exists:p=>{const present=players.get(p.id)===p;existsHook(p);return present;}},events:{add:(k,f)=>events.set(k,f)}};
 const api=courier.installQa(mp,{profile,getStore,getIdentity:p=>identity.get(p),now:()=>time});
 function actor(nativeId,owner,characterId){
  const p={id:nativeId,health:100,vehicle:null,dimension:0,position:{...profile.route.pickup},call:(event,args)=>frames.push([p,event,args])};
  players.set(nativeId,p);identity.set(p,Object.freeze({owner,characterId}));return p;
 }
 const remote=(p,name,...args)=>events.get('regal:courier:'+name)(p,...args);
 const last=()=>JSON.parse(frames.at(-1)[2][1]);
 return {api,actor,remote,last,frames,identity,events,players,onExists:fn=>existsHook=fn,advance(){time+=1001;}};
}
test('foreign account never announces/listings/loads; real QA DB proof required before courier preparation',async()=>{
 const profile=courier.qaOptions(env,config);
 for(const bad of [{...proof,database:'regal_test'},{...proof,role:'other'},{...proof,sessionRole:'other'},{...proof,isolated:false}]){
  let loads=0,queries=0,transactions=0;
  const f=fixture(profile,async()=>{loads++;return {connection:{query:async()=>{queries++;return {rows:[bad]};},tx:async()=>{transactions++;assert.fail('must not prepare');}}};});
  const alien=f.actor(1,'account:8','1');
  f.api.announce(alien);assert.equal(f.api.directory(alien),null);await f.remote(alien,'sync','x');assert.equal(loads,0);assert.equal(f.frames.length,0);
  const allowed=f.actor(2,'account:7','2');await f.remote(allowed,'sync','x');assert.equal(loads,1);assert.equal(queries,1);assert.equal(transactions,0);assert.equal(f.last().code,'unavailable');
 }
 assert.throws(()=>fixture({route:profile.route},()=>assert.fail('unbranded QA')));
 let release;const pendingStore=new Promise(r=>release=r);
 const f=fixture(profile,()=>pendingStore),p=f.actor(3,'account:7','1');
 const pending=f.remote(p,'sync','selected');f.identity.set(p,Object.freeze({owner:'account:8',characterId:'1'}));
 release({connection:{query:async()=>({rows:[{...proof,isolated:false}]}),tx:()=>assert.fail('no preparation')}});
 await pending;assert.equal(f.frames.length,0);
});
test('existing exact trial route and one payout in disposable QA fixture; no foreign mutation or replay duplication',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());
 // PGlite has its own in-memory database identity; only the real-PG QA
 // prerequisite query is injected. All migration/job/cash SQL is actual.
 let activeReads=0;
 const c={query:async(sql,...args)=>{
  if(typeof sql==='string'&&sql.includes("j.state='active'")&&sql.startsWith('SELECT'))activeReads++;
  const result=await db.query(sql,...args);
  if(typeof sql==='string'&&sql.startsWith('SELECT current_database() AS database')){
   assert.equal(result.rows.length,1);assert.equal(typeof result.rows[0].isolated,'boolean');
   return {rows:[proof]};
  }
  return result;
 },tx:fn=>db.transaction(fn)};
 const {migrate}=require('../packages/rp/characters/store');await migrate(c);
 const store=new Store(c),a=await store.create('account:7','qa-a','Анна','Север'),b=await store.create('account:8','qa-b','Иван','Южный');
 const profile=courier.qaOptions(env,config);
 const realProof=fixture(profile,async()=>({connection:{query:(...args)=>db.query(...args),tx:()=>assert.fail('non-QA DB must not prepare')}}));
 const unqualified=realProof.actor(99,'account:7',a.id);
 await realProof.remote(unqualified,'sync','proof-denied');assert.equal(realProof.last().code,'unavailable');
 const f=fixture(profile,async()=>store);
 const alien=f.actor(1,'account:8',b.id),p=f.actor(2,'account:7',a.id);
 await f.remote(alien,'start','foreign');assert.equal(f.frames.length,0);
 await f.remote(p,'sync','sync');assert.deepEqual(f.last().pickup,profile.route.pickup);
 const stale=f.actor(4,'account:7',a.id),beforeReads=activeReads,beforeFrames=f.frames.length;let checks=0;
 f.onExists(actor=>{if(actor===stale&&++checks===4)f.players.set(stale.id,{id:stale.id});});
 await f.remote(stale,'sync','replaced');assert.equal(activeReads,beforeReads);assert.equal(f.frames.length,beforeFrames);
 f.onExists(()=>{});
 f.advance();await f.remote(p,'start','start');const job=f.last().job;assert.equal(job.reward,profile.route.reward);
 p.position={...profile.route.dropoff};f.advance();await f.remote(p,'finish','early',job.jobId);assert.equal(f.last().code,'tooSoon');
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '91 seconds' WHERE job_id=$1",[job.jobId]);
 f.advance();await f.remote(p,'finish','done',job.jobId);assert.equal(f.last().code,'paid');
 assert.equal(await readCash(c,'account:7',a.id),profile.route.reward);assert.equal(await readCash(c,'account:8',b.id),'0');
 f.events.get('playerQuit')(p);const next=f.actor(3,'account:7',a.id);
 await f.remote(next,'finish','replay',job.jobId);assert.equal(f.last().code,'replayed');
 assert.equal(await readCash(c,'account:7',a.id),profile.route.reward);
});

test('actual boot installs only the explicitly opted-in QA trial adapter and its current directory; no ordinary profession',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
 function boot(e,c){
  const events=new Map(),p={id:1,health:100,dimension:0},i=Object.freeze({owner:'account:7',characterId:'1'});
  const mp={events:{add:(k,f)=>events.set(k,f),addCommand(){}},players:{at:id=>id===1?p:null,exists:x=>x===p}};
  const modules={
   fs:{readFileSync:()=>JSON.stringify(c)},path,
   './characters/session':{install:()=>({ready(){},selectedContext:()=>i,selectedIdentity:()=>i})},
   './accounts/store':{loader:()=>({})},'./accounts/session':{installAuth:()=>({ready(){}})},
   './qa/features':require('../packages/rp/qa/features'),
   './qa/diagnostics':{options:()=>null},
   './jobs/session':courier,'./jobs/directory':require('../packages/rp/jobs/directory')
  };
  vm.runInNewContext(source,{mp,process:{env:e},console:{warn(){}},require:k=>{assert.ok(modules[k],k);return modules[k];}});
  return events;
 }
 const enabled=boot(env,config);
 for(const name of ['regal:courier:sync','regal:courier:start','regal:courier:finish','regal:jobs:request'])assert.equal(typeof enabled.get(name),'function');
 for(const name of ['regal:jobs:officeOpen','regal:delivery:request','regal:garage:spawn'])assert.equal(enabled.has(name),false);
 for(const [e,c] of [[{...env,REGAL_QA_COURIER_TRIAL_ENABLED:'0'},config],[{...env,REGAL_COURIER_ENABLED:'1'},config],[env,{...config,port:22205}]]){
  const disabled=boot(e,c);assert.equal(disabled.has('regal:courier:sync'),false);assert.equal(disabled.has('regal:jobs:request'),false);
 }
});
