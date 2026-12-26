'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {options,install}=require('../packages/rp/jobs/session');
const {Store}=require('../packages/rp/characters/store');
const {readCash}=require('../packages/rp/economy/cash');
const {prepareCourier}=require('../packages/rp/jobs/courier');
const NS='regal:courier:';
const route={id:'fixture',pickup:{x:0,y:0,z:30,dimension:0},dropoff:{x:100,y:0,z:30,dimension:0},reward:'250',minSeconds:30,maxSeconds:900};
const env={REGAL_COURIER_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_COURIER_ROUTE:JSON.stringify(route),REGAL_TEST_DATABASE_URL:'postgresql://regal_fixture@127.0.0.1:35432/regal_test'};
const conf={bind:'127.0.0.1',announce:false};
function fixture(getStore,ctx,prepare=prepareCourier,activeRoute=route,installAdapter=install){
  let time=0,context=ctx;
  const events=new Map(),outputs=[];
  const p={id:1,health:100,position:{...activeRoute.pickup},dimension:0,call:(name,args)=>outputs.push([name,...args])};
  const getContext=actor=>actor===p?context:null;
  let pooled=p,existsHook=()=>{};
  const api=installAdapter({events:{add:(name,fn)=>events.set(name,fn)},players:{at:id=>id===p.id?pooled:null,exists:q=>{existsHook(q);return q===p;}}},{route:activeRoute,getStore,getIdentity:getContext,now:()=>time,prepare});
  return {events,outputs,p,api,select:v=>context=v,advance:()=>time+=1001,pool:v=>pooled=v,onExists:fn=>existsHook=fn,
    last:()=>{const [event,request,payload]=outputs.at(-1);assert.equal(event,NS+'result');return {request,...JSON.parse(payload)};}};
}
test('courier route is explicit, authorized, local and never read from client',()=>{
  assert.deepEqual(options(env,conf),route);
  for(const [e,c] of [
    [{...env,REGAL_COURIER_ENABLED:'0'},conf],
    [{...env,REGAL_AUTH_ENABLED:'0'},conf],
    [{...env,REGAL_QA_DATABASE_URL:'other'},conf],
    [{...env,REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL.replace('regal_test','postgres')},conf],
    [{...env,REGAL_COURIER_ROUTE:'oops'},conf],
    [{...env,REGAL_COURIER_ROUTE:JSON.stringify({...route,reward:'0'})},conf],
    [env,{...conf,announce:true}], [env,{...conf,bind:'0.0.0.0'}]
  ])assert.equal(options(e,c),null);
  const x=options({...env,REGAL_COURIER_ROUTE:JSON.stringify({...route,dropoff:{...route.dropoff,private:'omit'}})},conf);
  assert.deepEqual(x,route);
});
test('closed trial has a configured airport-to-Legion route without a manual route variable',()=>{
  const {position}=require('../packages/rp/characters/spawns');
  const {REGAL_COURIER_ROUTE:unused,...trialEnv}=env;
  const expected={id:'airport_legion_trial',pickup:{x:position('airport').x,y:position('airport').y,z:position('airport').z,dimension:0},
    dropoff:{x:position('legion').x,y:position('legion').y,z:position('legion').z,dimension:0},reward:'250',minSeconds:90,maxSeconds:2700};
  const trial=options(trialEnv,conf);
  assert.deepEqual(trial,expected);
  assert.ok(Object.isFrozen(trial)&&Object.isFrozen(trial.pickup)&&Object.isFrozen(trial.dropoff));
  for(const [e,c] of [[{...trialEnv,REGAL_COURIER_ENABLED:'0'},conf], [{...trialEnv,REGAL_AUTH_ENABLED:'0'},conf],
    [{...trialEnv,REGAL_QA_DATABASE_URL:'forbidden'},conf], [{...trialEnv,REGAL_TEST_DATABASE_URL:'postgresql://user@127.0.0.1/production'},conf],
    [{...trialEnv,REGAL_COURIER_ROUTE:''},conf], [{...trialEnv,REGAL_COURIER_ROUTE:'null'},conf],
    [trialEnv,{...conf,announce:true}], [trialEnv,{...conf,bind:'0.0.0.0'}]])assert.equal(options(e,c),null);
  assert.deepEqual(options(env,conf),route,'explicit valid override still wins');
});
test('real storage through adapter: sync, native pickup, arrival, receipt and reconnect',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareCourier(c);
  const store=new Store(c);
  const a=await store.create('alice','create-a','Ирина','Пряхина');
  const ctx={owner:'alice',characterId:a.id};
  let loads=0;const f=fixture(async()=>{loads++;return store;},ctx);
  const {events,p,outputs}=f;
  f.api.announce(p);assert.deepEqual(outputs.pop(),[NS+'available']);
  await events.get(NS+'start')(p,'attempt','250','fake');assert.equal(loads,0);
  p.dimension=1;await events.get(NS+'start')(p,'attempt');assert.equal(loads,0);p.dimension=0;
  f.select(null);await events.get(NS+'sync')(p,'bad');assert.equal(loads,0);f.select(ctx);
  await events.get(NS+'sync')(p,'sync');
  assert.deepEqual(f.last(),{request:'sync',code:'ready',pickup:route.pickup,reward:'250'});
  await events.get(NS+'start')(p,'spam');assert.equal(outputs.length,1);
  f.advance();await events.get(NS+'start')(p,'start');
  const ready=f.last();assert.equal(ready.code,'started');assert.match(ready.job.jobId,/^[0-9a-f]{32}$/);
  assert.equal(ready.job.reward,'250');assert.notEqual(ready.job.jobId,'start');
  const jobId=ready.job.jobId;
  p.position={...route.dropoff};f.advance();await events.get(NS+'finish')(p,'early',jobId);
  assert.equal(f.last().code,'tooSoon');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[jobId]);
  f.advance();await events.get(NS+'finish')(p,'done',jobId);
  assert.deepEqual(f.last(),{request:'done',code:'paid',receipt:{jobId,reward:'250',balanceAfter:'250'},pickup:route.pickup,reward:'250'});
  assert.equal(await readCash(c,'alice',a.id),'250');
  events.get('playerQuit')(p);
  const next=fixture(async()=>store,ctx);
  await next.events.get(NS+'recover')(next.p,'historical',jobId);
  assert.deepEqual(next.last(),{request:'historical',code:'recovered',receipt:{jobId,reward:'250',balanceAfter:'250'},pickup:route.pickup,reward:'250'});
  assert.equal(await readCash(c,'alice',a.id),'250');
  const other=await store.create('bob','bob','Пётр','Север'),foreign=fixture(async()=>store,{owner:'bob',characterId:other.id});
  await foreign.events.get(NS+'recover')(foreign.p,'foreign',jobId);assert.equal(foreign.last().code,'unknown');
  next.advance();
  await next.events.get(NS+'finish')(next.p,'replay',jobId);
  assert.equal(next.last().code,'replayed');
  next.advance();await next.events.get(NS+'start')(next.p,'new');
  const newer=next.last().job;
  assert.notEqual(newer.jobId,jobId);
  next.advance();await next.events.get(NS+'recover')(next.p,'old-receipt',jobId);
  assert.equal(next.last().code,'recovered');assert.deepEqual(next.last().job,newer);
  next.advance();await next.events.get(NS+'recover')(next.p,'active-unknown',newer.jobId);
  assert.deepEqual(next.last(),{request:'active-unknown',code:'unknown'});
  await c.query("UPDATE regal_cash_ledger SET balance_after=balance_after+1 WHERE operation_key=$1",['courier:'+jobId]);
  next.advance();await next.events.get(NS+'recover')(next.p,'contradictory',jobId);
  assert.deepEqual(next.last(),{request:'contradictory',code:'unknown'});
  await c.query("UPDATE regal_cash_ledger SET balance_after=balance_after-1 WHERE operation_key=$1",['courier:'+jobId]);
  next.advance();await next.events.get(NS+'finish')(next.p,'old',jobId);
  assert.equal(next.last().code,'replayed');
  assert.deepEqual(next.last().job,newer);
  assert.equal(await readCash(c,'alice',a.id),'250');
});
test('configured airport-legion trial uses server coordinates and pays the test reward once',async t=>{
  const {PGlite}=require('@electric-sql/pglite');const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await prepareCourier(c);const store=new Store(c);const a=await store.create('trial','create-trial','Михаил','Соколов');
  const {REGAL_COURIER_ROUTE:unused,...trialEnv}=env;const trial=options(trialEnv,conf);
  const f=fixture(async()=>store,{owner:'trial',characterId:a.id},prepareCourier,trial);
  await f.events.get(NS+'sync')(f.p,'sync');assert.deepEqual(f.last().pickup,trial.pickup);
  f.advance();await f.events.get(NS+'start')(f.p,'start');const job=f.last().job;
  assert.deepEqual(job.destination,trial.dropoff);assert.equal(job.reward,'250');
  f.advance();await f.events.get(NS+'finish')(f.p,'wrong-place',job.jobId);assert.equal(f.last().code,'position');
  f.p.position={...trial.dropoff};f.advance();await f.events.get(NS+'finish')(f.p,'early',job.jobId);assert.equal(f.last().code,'tooSoon');
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '91 seconds' WHERE job_id=$1",[job.jobId]);
  f.advance();await f.events.get(NS+'finish')(f.p,'paid',job.jobId);assert.equal(f.last().code,'paid');assert.equal(f.last().receipt.reward,'250');
  f.advance();await f.events.get(NS+'finish')(f.p,'repeat',job.jobId);assert.equal(f.last().code,'replayed');
  assert.equal(await readCash(c,'trial',a.id),'250');
});
test('disconnect and leaving pickup while initialization waits do not create or disclose jobs',async()=>{
  for(const disconnect of [true,false]){
    let end;const pending=new Promise(r=>end=r);let queries=0;
    const f=fixture(()=>pending,{owner:'alice',characterId:'1'},async()=>{});
    const first=f.events.get(NS+'start')(f.p,'first');
    await f.events.get(NS+'start')(f.p,'spam');
    if(disconnect)f.events.get('playerQuit')(f.p);else f.p.position.x=30;
    end({connection:{tx:async()=>{queries++;throw Error('must not act');}}});
    await first;assert.equal(queries,0);
    if(disconnect)assert.deepEqual(f.outputs,[]);else assert.equal(f.last().code,'position');
  }
});
test('manifest enables courier trial on closed build; boot only registers on verified test settings',()=>{
  const base=path.join(__dirname,'..','packages','rp'),source=fs.readFileSync(path.join(base,'index.js'),'utf8');
  assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_COURIER_ENABLED,true);
  function boot(e,config){
    let installed=0,warnings=0;
    vm.runInNewContext(source,{process:{env:e},console:{warn:()=>warnings++},mp:{events:{add(){},addCommand(){}}},
      require:k=>{
        if(k==='fs')return {readFileSync:()=>JSON.stringify(config)};
        if(k==='path')return path;
        if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:()=>null})};
        if(k==='./accounts/store')return {loader:()=>({})};
        if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
        if(k==='./jobs/session')return {options,install:(_mp,x)=>{assert.deepEqual(x.route,route);installed++;}};
        throw Error('Unexpected boot path '+k);
      }});
    return {installed,warnings};
  }
  assert.deepEqual(boot(env,conf),{installed:1,warnings:0});
  assert.deepEqual(boot({...env,REGAL_COURIER_ENABLED:'0'},conf),{installed:0,warnings:0});
  assert.deepEqual(boot(env,{...conf,announce:true}),{installed:0,warnings:1});
});
test('trial payout rolls back cash and job when actual native player leaves during cash SQL, then exact replay pays once',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());
 let f,arm=false;
 const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(tx=>fn({query:async(...a)=>{
  const r=await tx.query(...a);
  if(arm&&typeof a[0]==='string'&&a[0].startsWith('INSERT INTO regal_cash_ledger')){arm=false;f.p.position={...route.pickup};}
  return r;
 }}))};
 await prepareCourier(c);const store=new Store(c),a=await store.create('alice','stale','Анна','Север');
 f=fixture(async()=>store,Object.freeze({owner:'alice',characterId:a.id}));
 await f.events.get(NS+'start')(f.p,'start');const job=f.last().job;
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position={...route.dropoff};f.advance();arm=true;
 await f.events.get(NS+'finish')(f.p,'late',job.jobId);
 assert.equal(await readCash(c,'alice',a.id),'0');
 assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[job.jobId])).rows[0].state,'active');
 f.p.position={...route.dropoff};f.advance();await f.events.get(NS+'finish')(f.p,'actual',job.jobId);
 assert.equal(f.last().code,'paid');assert.equal(await readCash(c,'alice',a.id),'250');
 f.p.position={...route.pickup};f.advance();await f.events.get(NS+'finish')(f.p,'replay',job.jobId);
 assert.equal(f.last().code,'replayed');assert.equal(await readCash(c,'alice',a.id),'250');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
});
test('same scalar selected identity replaced while waiting for sync cannot disclose old context',async()=>{
 let release,queries=0;
 const a=Object.freeze({owner:'alice',characterId:'1'}),f=fixture(()=>new Promise(r=>release=r),a,async()=>{});
 const pending=f.events.get(NS+'sync')(f.p,'old');while(!release)await Promise.resolve();
 f.select(Object.freeze({...a}));release({connection:{query:async()=>{queries++;return {rows:[]};}}});await pending;
 assert.equal(queries,0);assert.deepEqual(f.outputs,[]);
});
test('native actor rekey or lifecycle event while waiting revokes old request before DB read',async()=>{
 for(const revoke of [f=>{f.p.id=9;},f=>f.events.get('playerDeath')(f.p),f=>f.events.get('playerStartEnterVehicle')(f.p)]){
  let release,queries=0;
  const f=fixture(()=>new Promise(r=>release=r),Object.freeze({owner:'alice',characterId:'1'}),async()=>{});
  const pending=f.events.get(NS+'sync')(f.p,'old');while(!release)await Promise.resolve();
  revoke(f);release({connection:{query:async()=>{queries++;return {rows:[]};}}});await pending;
  assert.equal(queries,0);assert.deepEqual(f.outputs,[]);
 }
});

test('late native exists callback replacing the selected pool wrapper cannot authorize sync read',async()=>{
 let reads=0,exists=0;
 const f=fixture(async()=>({connection:{query:async()=>{reads++;return {rows:[]};}}}),Object.freeze({owner:'alice',characterId:'1'}),async()=>{});
 f.onExists(()=>{if(++exists===4)f.pool({id:f.p.id});});
 await f.events.get(NS+'sync')(f.p,'late-pool');
 assert.equal(reads,0);assert.deepEqual(f.outputs,[]);
});

test('last native exists callback in payout guard replacing pool wrapper rolls back actual cash and exact job',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());
 let f,arm=false,exists=0;
 const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(tx=>fn({query:async(...a)=>{
  const result=await tx.query(...a);
  if(typeof a[0]==='string'&&a[0].startsWith("UPDATE regal_courier_jobs SET state='paid'")){arm=true;exists=0;}
  return result;
 }}))};
 await prepareCourier(c);const store=new Store(c),a=await store.create('alice','late-pool','Анна','Север');
 f=fixture(async()=>store,Object.freeze({owner:'alice',characterId:a.id}));
 f.onExists(()=>{if(arm&&++exists===4){arm=false;f.pool({id:f.p.id});}});
 await f.events.get(NS+'start')(f.p,'start');const job=f.last().job;
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position={...route.dropoff};f.advance();await f.events.get(NS+'finish')(f.p,'late',job.jobId);
 assert.equal(await readCash(c,'alice',a.id),'0');
 assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[job.jobId])).rows[0].state,'active');
 f.pool(f.p);f.onExists(()=>{});f.advance();await f.events.get(NS+'finish')(f.p,'paid',job.jobId);
 assert.equal(f.last().code,'paid');assert.equal(await readCash(c,'alice',a.id),'250');
 f.advance();await f.events.get(NS+'finish')(f.p,'replay',job.jobId);
 assert.equal(f.last().code,'replayed');assert.equal(await readCash(c,'alice',a.id),'250');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
});

test('read-only receipt recovery discards late old selected identity and performs no fresh route read',async()=>{
 let release,reads=0;
 const initial=Object.freeze({owner:'alice',characterId:'1'});
 const f=fixture(async()=>({connection:{query:(sql,args)=>{
  reads++;assert.match(sql,/regal_cash_ledger/);assert.deepEqual(args,['alice','1','a'.repeat(32)]);
  return new Promise(resolve=>{release=resolve;});
 },tx:()=>assert.fail('receipt recovery never starts a payout transaction')}}),initial,async()=>{});
 await f.events.get(NS+'recover')(f.p,'invalid','forged');assert.equal(reads,0);
 const pending=f.events.get(NS+'recover')(f.p,'bound','a'.repeat(32));
 while(!release)await Promise.resolve();
 f.select(Object.freeze({...initial}));
 release({rows:[{jobId:'a'.repeat(32),reward:'250',balanceAfter:'250'}]});
 await pending;assert.equal(reads,1);assert.deepEqual(f.outputs,[]);
});
