'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40);
function fixture(){
 let now=100000,monitor={version:1,profile:'regal-test',sha:A,bootId:'old-boot',state:'ready',players:0,observedAt:now,emptyForMs:60000,dbHealthy:true},target={sha:B,main:true,requiredChecks:'success',postMerge:'success'};
 const calls=[],previous={sha:A,releaseId:'old-release'},candidate={sha:B,releaseId:'candidate-release'},proof={previous,candidate,rollbackCompatible:{previousSha:A,targetSha:B,compatible:true}};
 const adapter={
  async getVerifiedTarget(){calls.push('target');return {...target};},async readMonitor(){calls.push('monitor');return {...monitor};},
  async prepareReleases(x){calls.push(['prepare',x]);return proof;},
  async beginRestart(x){calls.push(['restart',x]);return {kind:'started',sha:B,bootId:'candidate-boot'};},
  async waitForReady(x){calls.push(['ready',x]);return {kind:'ready',monitor:{...monitor,sha:x.sha,bootId:x.bootId,observedAt:now},serviceReady:true};},
  async getRollbackSafety(failed){calls.push(['safety',failed]);return {kind:'empty',monitor:{...monitor,sha:failed.sha,bootId:failed.bootId,state:'degraded',observedAt:now,dbHealthy:false}};},
  async preflightRollback(x){calls.push(['preflight',x]);return {healthy:true,...previous};},
  async beginRollback(x){calls.push(['rollback',x]);return {kind:'started',sha:A,bootId:'restored-boot'};}
 };
 return {adapter,calls,proof,previous,candidate,patch:v=>monitor={...monitor,...v},target:v=>target={...target,...v},advance:n=>now+=n,now:()=>now,make:()=>require('../tools/pulse-update-controller.cjs').createUpdateController(adapter,{now:()=>now})};
}
const ops=f=>f.calls.map(x=>Array.isArray(x)?x[0]:x);
test('requires fresh ready monitor, actual continuous empty >=60s, healthy DB and verified latest main',async()=>{
 for(const patch of [{observedAt:94999},{emptyForMs:59999},{emptyForMs:null},{players:null},{players:1},{dbHealthy:false},{state:'starting'},{profile:'qa'},{bootId:null}]){
  const f=fixture();f.patch(patch);assert.equal((await f.make().run()).status,'deferred');assert.equal(ops(f).includes('prepare'),false);
 }
 const f=fixture();f.target({postMerge:'pending'});assert.equal((await f.make().run()).status,'deferred');assert.equal(ops(f).includes('restart'),false);
});
test('single-flight prepares immutable releases without interruption and rechecks player join/latest main/current boot',async()=>{
 for(const change of ['players','boot','target']){
  const f=fixture(),original=f.adapter.prepareReleases;let release;const gate=new Promise(r=>release=r);
  f.adapter.prepareReleases=async x=>{const result=await original(x);await gate;return result;};
  const controller=f.make(),first=controller.run();await new Promise(r=>setImmediate(r));assert.equal((await controller.run()).status,'busy');
  if(change==='players')f.patch({players:1,emptyForMs:0});if(change==='boot')f.patch({bootId:'new-old'});if(change==='target')f.target({sha:C});
  release();assert.equal((await first).status,'deferred');assert.equal(ops(f).includes('restart'),false);
 }
});
test('requires exact rollback compatibility before stop; success exact target new boot and service-ready',async()=>{
 const unsafe=fixture();unsafe.proof.rollbackCompatible.compatible=false;assert.equal((await unsafe.make().run()).status,'deferred');assert.equal(ops(unsafe).includes('restart'),false);
 const f=fixture(),c=f.make();assert.equal((await c.run()).status,'updated');
 const call=f.calls.find(x=>x[0]==='restart')[1];assert.deepEqual(call.expected,{sha:A,bootId:'old-boot'});assert.equal(call.requiredEmptyMs,60000);assert.equal(call.maxAgeMs,5000);assert.deepEqual(call.candidate,f.candidate);
 assert.equal((await c.run()).status,'deferred');assert.equal(ops(f).filter(x=>x==='restart').length,1);
});
test('candidate failure restores only exact previous immutable release after fresh safe proof and preflight',async()=>{
 const f=fixture(),ready=f.adapter.waitForReady;f.adapter.waitForReady=async x=>x.sha===B?{kind:'failed'}:ready(x);
 const c=f.make();assert.equal((await c.run()).status,'rolled-back');assert.deepEqual(ops(f).slice(-5),['safety','preflight','safety','rollback','ready']);
 const rollback=f.calls.find(x=>x[0]==='rollback')[1];assert.deepEqual(rollback.failed,{sha:B,bootId:'candidate-boot'});assert.deepEqual(rollback.previous,f.previous);
 assert.equal((await c.run()).status,'deferred');assert.equal(ops(f).filter(x=>x==='restart').length,1);
});
test('candidate cannot be stopped if players present or safety changes during rollback preflight',async()=>{
 for(const changed of [false,true]){
  const f=fixture();f.adapter.waitForReady=async()=>({kind:'failed'});let reads=0;
  f.adapter.getRollbackSafety=async failed=>({kind:'empty',monitor:{version:1,profile:'regal-test',...failed,state:'degraded',players:changed&&++reads===1?0:1,observedAt:f.now(),emptyForMs:null,dbHealthy:false}});
  const c=f.make();assert.equal((await c.run()).status,'rollback-deferred');assert.equal(ops(f).includes('rollback'),false);assert.equal((await c.run()).status,'blocked');
 }
});
test('unknown restart is not retried and rollback failures remain blocked; verified owned failed process can restore',async()=>{
 const unknown=fixture();unknown.adapter.beginRestart=async()=>{throw Error('lost result');};const u=unknown.make();assert.equal((await u.run()).status,'restart-unknown');assert.equal((await u.run()).status,'blocked');
 const f=fixture();f.adapter.waitForReady=async()=>({kind:'failed'});f.adapter.getRollbackSafety=async failed=>({kind:'not-serving',...failed,observedAt:f.now(),owned:true});
 const c=f.make();assert.equal((await c.run()).status,'rollback-failed');assert.equal(ops(f).includes('rollback'),true);assert.equal((await c.run()).status,'blocked');
});
test('adapter atomic restart guard refusal means no stop or rollback and permits later safe recheck',async()=>{
 const f=fixture(),start=f.adapter.beginRestart;f.adapter.beginRestart=async()=>({kind:'refused'});const c=f.make();
 assert.equal((await c.run()).status,'deferred');assert.equal(ops(f).includes('ready'),false);f.adapter.beginRestart=start;assert.equal((await c.run()).status,'updated');
});
test('wrong boot, stale or absent service-ready proof never counts as update success',async()=>{
 for(const patch of [{monitor:{bootId:'wrong'}},{serviceReady:false},{monitor:{observedAt:94000}},{monitor:{dbHealthy:null}}]){
  const f=fixture(),original=f.adapter.waitForReady;
  f.adapter.waitForReady=async x=>{const r=await original(x);return x.sha===B?{...r,...patch,monitor:{...r.monitor,...patch.monitor}}:r;};
  assert.equal((await f.make().run()).status,'rolled-back');
 }
 const f=fixture();f.adapter.beginRestart=async()=>({kind:'started',sha:B,bootId:'old-boot'});const c=f.make();
 assert.equal((await c.run()).status,'restart-unknown');assert.equal(ops(f).includes('safety'),false);assert.equal((await c.run()).status,'blocked');
});
test('atomic rollback refusal is deferred, never reported restored; previous DB preflight failure also blocks rollback',async()=>{
 const f=fixture();f.adapter.waitForReady=async()=>({kind:'failed'});f.adapter.beginRollback=async()=>({kind:'refused'});const c=f.make();
 assert.equal((await c.run()).status,'rollback-deferred');assert.equal((await c.run()).status,'blocked');
 const b=fixture();b.adapter.waitForReady=async()=>({kind:'failed'});b.adapter.preflightRollback=async()=>({healthy:false,...b.previous});assert.equal((await b.make().run()).status,'rollback-deferred');assert.equal(ops(b).includes('rollback'),false);
});
