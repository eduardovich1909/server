'use strict';
// Managed-runtime adapter only owns processes it started, and requests their
// cooperative authenticated stop. No arbitrary PID signal, shell or DB restore.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {validateStatus}=require('./pulse-monitor-client.cjs');
const {evaluateUpdate}=require('./pulse-update-policy.cjs');
const SHA=/^[a-f0-9]{40}$/,BOOT=/^[a-f0-9]{32}$/,TOKEN=/^[a-f0-9]{64}$/;
const STATES=new Set(['reserved','refused','attempted','blocked','updated','rolled-back','rollback-attempted']);
const valid=(v,re)=>typeof v==='string'&&re.test(v);
const same=(a,b)=>a&&b&&a.sha===b.sha&&a.bootId===b.bootId;
function createAttemptJournal(root){
 const info=fs.lstatSync(root);if(!info.isDirectory()||info.isSymbolicLink())throw Error('Invalid private journal directory');root=fs.realpathSync(root);
 const file=sha=>path.join(root,sha+'.json');
 function syncDirectory(){const fd=fs.openSync(root,'r');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 function read(sha){try{const p=file(sha),st=fs.lstatSync(p);if(!st.isFile()||st.size>1024)return null;const v=JSON.parse(fs.readFileSync(p,'utf8'));return v?.version===1&&v.target===sha&&valid(v.previous,SHA)&&valid(v.bootId,BOOT)&&STATES.has(v.state)?v:null;}catch(e){if(e.code==='ENOENT')return undefined;return null;}}
 function write(sha,value,first){let temp;try{temp=first?file(sha):path.join(root,'.'+crypto.randomBytes(16).toString('hex')+'.tmp');const fd=fs.openSync(temp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}if(!first)fs.renameSync(temp,file(sha));syncDirectory();return true;}catch(_){if(!first&&temp)try{fs.unlinkSync(temp);}catch(_){}return false;}}
 function reserve(target,previous,bootId){if(!valid(target,SHA)||!valid(previous,SHA)||target===previous||!valid(bootId,BOOT))return false;const old=read(target);if(old!==undefined&&old?.state!=='refused')return false;return write(target,{version:1,target,previous,bootId,state:'reserved'},old===undefined);}
 function record(target,state){if(!valid(target,SHA)||!STATES.has(state))return false;const v=read(target);const allowed={reserved:['refused','attempted','blocked'],attempted:['updated','rollback-attempted','blocked'],'rollback-attempted':['rolled-back','blocked']};if(!v||!allowed[v.state]?.includes(state))return false;return write(target,{...v,state},false);}
 return Object.freeze({reserve,record});
}
function createManagedAdapter({token,env,releases,verifyTarget,monitor,stop,spawnOwned,portsFree,resourceReady,dbHealth,journal,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),makeBootId=()=>crypto.randomBytes(16).toString('hex'),stopTimeoutMs=20000}={}){
 if(!valid(token,TOKEN)||!env||!releases||['prepare','verify','compatibility'].some(k=>typeof releases[k]!=='function')||[verifyTarget,monitor,stop,spawnOwned,portsFree,resourceReady,dbHealth,now,sleep,makeBootId].some(f=>typeof f!=='function')||typeof journal?.reserve!=='function'||typeof journal?.record!=='function'||!Number.isInteger(stopTimeoutMs)||stopTimeoutMs<100||stopTimeoutMs>60000)throw Error('Invalid managed runtime adapter');
 let current=null,pendingTarget=null;const known=new Map();
 const time=()=>now();const alive=r=>!!r&&!r.exited&&!!r.child&&r.child.exitCode===null&&r.child.signalCode===null;
 const remember=r=>{if(!r||!valid(r.sha,SHA)||typeof r.releaseId!=='string'||!r.releaseId.length)return null;known.set(r.releaseId,r);return r;};
 const resolve=r=>{const x=r&&known.get(r.releaseId);return x&&x.sha===r.sha?x:null;};
 async function readMonitor(){if(!alive(current))return null;const r=await monitor({token});const s=r?.ok===true?validateStatus(r.status,time()):null;return same(s,current)?s:null;}
 async function waitExit(r){const steps=Math.ceil(stopTimeoutMs/100);for(let n=0;n<steps;n++){if(r.exited||!alive(r))return true;await sleep(100);}return r.exited||!alive(r);}
 async function startRecord(release){
  if(current&&alive(current)||!await portsFree())return null;
  const bootId=makeBootId();if(!valid(bootId,BOOT)||current&&bootId===current.bootId)return null;
  const rec={sha:release.sha,bootId,release,child:null,exited:true};current=rec;
  try{
   if(!await releases.verify(release))return rec;
   if(!await portsFree())return null;
   // Give the trusted runtime only its project variables and ordinary OS
   // essentials, not supervisor/API credentials, preload or interpreter hooks.
   const projectEnv=Object.fromEntries(Object.entries(env).filter(([k,v])=>typeof v==='string'&&(/^(?:PATH|HOME|USER|LOGNAME|LANG|LC_[A-Z_]+|TZ|TMPDIR|TMP|TEMP)$/.test(k)||/^REGAL_[A-Z0-9_]+$/.test(k)&&!/^REGAL_(?:QA_|MONITOR_|PULSE_MANAGED(?:_RUNTIME)?$)/.test(k))));
   const {runtimeEnv}=require('../packages/rp/characters/qa-profile');const childEnv=runtimeEnv(projectEnv,false);
   Object.assign(childEnv,{REGAL_AUTH_ENABLED:'1',REGAL_MONITOR_ENABLED:'1',REGAL_MONITOR_STOP_ENABLED:'1',REGAL_PULSE_MANAGED_RUNTIME:'1',REGAL_MONITOR_TOKEN:token,REGAL_MONITOR_BUILD_SHA:release.sha,REGAL_MONITOR_BOOT_ID:bootId});
   const child=await spawnOwned(release,childEnv,bootId);if(!child||typeof child.once!=='function')return rec;rec.child=child;rec.exited=child.exitCode!==null||child.signalCode!==null;
   const finish=()=>{rec.exited=true;};child.once('exit',finish);child.once('error',finish);
  }catch(_){/* Explicit failed attempt of known release. Never force any process. */}
  return rec;
 }
 async function startInitial(release){if(current||!remember(release)||!await releases.verify(release)||!await dbHealth()||!await portsFree())return null;const r=await startRecord(release);return r?{sha:r.sha,bootId:r.bootId}:null;}
 async function prepareReleases({current:old,target}){if(!alive(current)||!same(old,current)||!valid(target?.sha,SHA))return null;const previous=current.release;if(!await releases.verify(previous))return null;const candidate=remember(await releases.prepare(target.sha));if(!candidate||!await releases.verify(candidate)||!await releases.compatibility(previous,candidate))return null;return {previous,candidate,rollbackCompatible:{previousSha:previous.sha,targetSha:candidate.sha,compatible:true}};}
 async function stopOwned(rec,reason){if(!alive(rec)||rec!==current)return 'unknown';let q;try{q=await stop({token,sha:rec.sha,bootId:rec.bootId,reason,authorized:true});}catch(_){}
  if(q?.outcome==='refused'&&q.ok===true&&same(q,rec)&&alive(rec))return 'refused';
  if(q?.outcome==='not-sent'&&alive(rec))return 'refused';
  // HTTP acceptance (or timeout) is not proof of stop. Observe only own child.
  if(!await waitExit(rec)||!await portsFree())return 'unknown';return 'exited';}
 async function beginRestart({expected,candidate:want,previous:old,maxAgeMs,requiredEmptyMs}){
  const candidate=resolve(want),previous=resolve(old),rec=current;
  if(!candidate||!previous||!alive(rec)||!same(expected,rec)||previous!==rec.release||maxAgeMs!==5000||requiredEmptyMs!==60000)return {kind:'refused'};
  const target=await verifyTarget();if(!target||target.sha!==candidate.sha||!await releases.verify(previous)||!await releases.verify(candidate)||!await releases.compatibility(previous,candidate)||!await dbHealth())return {kind:'refused'};
  // Last fresh GET followed by server-side synchronous guarded POST. No OS stop from supervisor.
  const s=await readMonitor();if(!s||!same(s,expected)||!evaluateUpdate({...s,operation:'idle'},target,time()).eligible)return {kind:'refused'};
  if(!journal.reserve(candidate.sha,previous.sha,rec.bootId))return {kind:'refused'};pendingTarget=candidate.sha;
  const result=await stopOwned(rec,'update');if(result==='refused'){journal.record(candidate.sha,'refused');pendingTarget=null;return {kind:'refused'};}if(result!=='exited'){journal.record(candidate.sha,'blocked');return {kind:'unknown'};}
  if(!journal.record(candidate.sha,'attempted'))return {kind:'unknown'};
  const started=await startRecord(candidate);if(!started){journal.record(candidate.sha,'blocked');return {kind:'unknown'};}return {kind:'started',sha:started.sha,bootId:started.bootId};
 }
 async function waitForReady({sha,bootId,timeoutMs}){const steps=Math.ceil(timeoutMs/250);for(let n=0;n<steps;n++){if(!same(current,{sha,bootId})||!alive(current))return {kind:'failed'};const s=await readMonitor();if(s&&s.state==='ready'&&s.dbHealthy===true&&Number.isSafeInteger(s.players)&&await resourceReady()&&alive(current)){
    const confirmed=await readMonitor();if(confirmed&&confirmed.state==='ready'&&confirmed.dbHealthy===true&&Number.isSafeInteger(confirmed.players))return {kind:'ready',monitor:confirmed,serviceReady:true};}
   await sleep(250);}return {kind:'failed'};}
 async function getRollbackSafety(failed){const rec=current;if(!same(rec,failed))return null;if(!alive(rec)){return await portsFree()?{kind:'not-serving',sha:rec.sha,bootId:rec.bootId,observedAt:time(),owned:true}:null;}
  const s=await readMonitor();return s&&s.players===0?{kind:'empty',monitor:s}:null;}
 async function preflightRollback({previous,failed}){const prev=resolve(previous);if(!prev||!same(current,failed)||!pendingTarget||current.sha!==pendingTarget||!await releases.verify(prev)||!await releases.compatibility(prev,current.release)||!await dbHealth())return null;return {healthy:true,sha:prev.sha,releaseId:prev.releaseId};}
 async function beginRollback({failed,previous:old,maxAgeMs}){const previous=resolve(old),rec=current;if(!previous||!same(rec,failed)||rec.sha!==pendingTarget||maxAgeMs!==5000||!await preflightRollback({previous:old,failed}))return {kind:'refused'};const safety=await getRollbackSafety(failed);if(!safety)return {kind:'refused'};
  if(!journal.record(pendingTarget,'rollback-attempted'))return {kind:'refused'};
  if(safety.kind==='empty'){const r=await stopOwned(rec,'rollback');if(r==='refused')return {kind:'refused'};if(r!=='exited')return {kind:'unknown'};}
  else if(alive(rec)||!await portsFree())return {kind:'unknown'};
  const restored=await startRecord(previous);return restored?{kind:'started',sha:restored.sha,bootId:restored.bootId}:{kind:'unknown'};}
 function recordOutcome(result){if(!pendingTarget)return;const state=result?.status==='updated'?'updated':result?.status==='rolled-back'?'rolled-back':['rollback-failed','rollback-deferred','restart-unknown','blocked'].includes(result?.status)?'blocked':null;if(!state)return;journal.record(pendingTarget,state);pendingTarget=null;}
 return Object.freeze({startInitial,readMonitor,getVerifiedTarget:verifyTarget,prepareReleases,beginRestart,waitForReady,getRollbackSafety,preflightRollback,beginRollback,recordOutcome});
}
module.exports={createManagedAdapter,createAttemptJournal};
