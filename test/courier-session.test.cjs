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
function fixture(getStore,ctx,prepare=prepareCourier){
  let time=0,context=ctx;
  const events=new Map(),outputs=[];
  const p={health:100,position:{...route.pickup},dimension:0,call:(name,args)=>outputs.push([name,...args])};
  const getContext=actor=>actor===p?context:null;
  const api=install({events:{add:(name,fn)=>events.set(name,fn)}},{route,getStore,getContext,now:()=>time,prepare});
  return {events,outputs,p,api,select:v=>context=v,advance:()=>time+=1001,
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
  await next.events.get(NS+'finish')(next.p,'replay',jobId);
  assert.equal(next.last().code,'replayed');
  next.advance();await next.events.get(NS+'start')(next.p,'new');
  const newer=next.last().job;
  assert.notEqual(newer.jobId,jobId);
  next.advance();await next.events.get(NS+'finish')(next.p,'old',jobId);
  assert.equal(next.last().code,'replayed');
  assert.deepEqual(next.last().job,newer);
  assert.equal(await readCash(c,'alice',a.id),'250');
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
test('manifest disables courier; boot only registers on verified test settings',()=>{
  const base=path.join(__dirname,'..','packages','rp'),source=fs.readFileSync(path.join(base,'index.js'),'utf8');
  assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_COURIER_ENABLED,false);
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
