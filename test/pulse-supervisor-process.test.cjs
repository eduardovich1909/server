'use strict';
// Actual child lifecycles and HTTP wire using disposable fake RAGE native pool
// and DB oracle. Never starts RAGE, PostgreSQL, Pulse or the real service port.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),{fork}=require('node:child_process');
const {createManagedAdapter,createAttemptJournal}=require('../tools/pulse-managed-supervisor.cjs'),{createUpdateController}=require('../tools/pulse-update-controller.cjs'),{readMonitorStatus,requestGuardedStop}=require('../tools/pulse-monitor-client.cjs');
const A='a'.repeat(40),B='b'.repeat(40),TOKEN='e'.repeat(64),pause=n=>new Promise(r=>setTimeout(r,n));
test('actual isolated fake child lifecycle: authenticated HTTP guarded update, failed candidate and rollback to fresh healthy child',{skip:process.platform!=='linux'},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'regal-supervisor-process-')),file=path.join(dir,'child.cjs'),children=[];
 t.after(async()=>{for(const child of children)if(child.exitCode===null&&child.signalCode===null){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(500)]);}fs.rmSync(dir,{recursive:true,force:true});});
 const statusPath=require.resolve('../packages/rp/monitoring/status');
 fs.writeFileSync(file,`'use strict';const m=require(${JSON.stringify(statusPath)}),http=require('node:http');(async()=>{const p=m.options(process.env,{bind:'127.0.0.1',announce:false,port:22005});if(!p)process.exit(2);let mono=0;let stop=false;const mp={players:{length:0},events:{add(){}}};const admissionFence=m.createAdmissionFence(mp);const status=m.createStatus(mp,p,{admissionFence,monotonic:()=>mono,readDbHealth:()=>process.env.FIXTURE_DB_HEALTH==='1',requestStop:()=>{if(stop)return false;stop=true;return process.kill(process.pid,'SIGTERM')}});for(let n=0;n<63;n++){mono=n*1000;await status.tick();}const s=http.createServer((q,r)=>m.handleStatus(q,r,p,status));s.listen(0,'127.0.0.1',()=>process.send({port:s.address().port}));})().catch(()=>process.exit(3));`);
 const releases=new Map([A,B].map(sha=>[sha,{sha,releaseId:sha,source:dir,runtime:dir,proof:{}}]));const actions=[];let active=null,port=null;const journal=createAttemptJournal(dir);
 const request=(opts,cb)=>http.request({...opts,port},cb);
 const adapter=createManagedAdapter({token:TOKEN,env:{REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},journal,stopTimeoutMs:3000,
  releases:{prepare:async sha=>releases.get(sha),verify:async r=>releases.get(r.sha)===r,compatibility:async()=>true},verifyTarget:async()=>({sha:B,main:true,requiredChecks:'success',postMerge:'success'}),
  portsFree:async()=>!active||active.exitCode!==null||active.signalCode!==null,resourceReady:async()=>true,dbHealth:async()=>true,
  spawnOwned:async(r,env)=>{actions.push(['start',r.sha]);const child=fork(file,[],{env:{...env,FIXTURE_DB_HEALTH:r.sha===B?'0':'1'},stdio:['ignore','ignore','ignore','ipc']});children.push(child);active=child;port=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('fixture launch timeout')),2000);child.once('message',m=>{clearTimeout(timeout);resolve(m.port)});child.once('error',e=>{clearTimeout(timeout);reject(e)});child.once('exit',()=>{clearTimeout(timeout);reject(Error('fixture process exited early'))});});return child;},
  monitor:args=>readMonitorStatus({...args,request}),stop:args=>{actions.push(['stop',args.reason,args.sha]);return requestGuardedStop({...args,request});}});
 const initial=await adapter.startInitial(releases.get(A));assert.equal(initial.sha,A);assert.equal((await adapter.waitForReady({...initial,timeoutMs:1000})).kind,'ready');
 const controller=createUpdateController(adapter,{readinessTimeoutMs:1000});const r=await controller.run();adapter.recordOutcome(r);assert.deepEqual(r,{status:'rolled-back',reason:'previous-release-ready'});assert.deepEqual(actions,[['start',A],['stop','update',A],['start',B],['stop','rollback',B],['start',A]]);
 const current=await adapter.readMonitor();assert.equal(current.sha,A);assert.notEqual(current.bootId,initial.bootId);assert.equal(current.dbHealthy,true);assert.equal(children[0].signalCode,'SIGTERM');assert.equal(children[1].signalCode,'SIGTERM');
});
