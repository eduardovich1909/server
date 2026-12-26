'use strict';
// Controller only. The explicitly authorized trusted adapter owns observations,
// verified release provenance, durable attempt journal, bounded I/O deadlines,
// and atomic process lifecycle guards. No shell, kill, DB mutation or network
// access here. See method contracts below; a refusal proves no stop occurred.
const PROFILE='regal-test',MAX_AGE=5000,EMPTY=60000,MAX_ATTEMPTS=256;
const sha=v=>typeof v==='string'&&v.length===40&&/^[a-f0-9]{40}$/.test(v);
const opaque=v=>typeof v==='string'&&v.length>=1&&v.length<=128&&/^[a-zA-Z0-9_.:-]+$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const fresh=(at,now)=>integer(at)&&integer(now)&&at<=now&&now-at<=MAX_AGE;
const status=(s,reason)=>Object.freeze({status:s,reason});
function verified(v){return !!v&&sha(v.sha)&&v.main===true&&v.requiredChecks==='success'&&v.postMerge==='success';}
function monitor(v,now){
 return !!v&&v.version===1&&v.profile===PROFILE&&sha(v.sha)&&opaque(v.bootId)&&fresh(v.observedAt,now)&&
  ['starting','ready','degraded','stopping'].includes(v.state)&&
  (v.players===null||integer(v.players))&&(v.emptyForMs===null||integer(v.emptyForMs))&&
  [true,false,null].includes(v.dbHealthy);
}
function emptyReady(v,now){return monitor(v,now)&&v.state==='ready'&&v.players===0&&integer(v.emptyForMs)&&v.emptyForMs>=EMPTY&&v.dbHealthy===true;}
const same=(a,b)=>!!a&&!!b&&a.sha===b.sha&&a.bootId===b.bootId;
const identity=v=>Object.freeze({sha:v.sha,bootId:v.bootId});
function release(v,expected){return v&&v.sha===expected&&opaque(v.releaseId)?Object.freeze({sha:v.sha,releaseId:v.releaseId}):null;}
function releases(v,current,target){
 const previous=release(v?.previous,current.sha),candidate=release(v?.candidate,target.sha),compat=v?.rollbackCompatible;
 return previous&&candidate&&previous.releaseId!==candidate.releaseId&&compat?.compatible===true&&compat.previousSha===previous.sha&&compat.targetSha===candidate.sha?{previous,candidate}:null;
}
function started(result,expected,old){
 return result?.kind==='started'&&result.sha===expected&&opaque(result.bootId)&&result.bootId!==old.bootId?identity(result):null;
}
function ready(result,expected,now,notBefore){
 return result?.kind==='ready'&&result.serviceReady===true&&monitor(result.monitor,now)&&same(result.monitor,expected)&&result.monitor.state==='ready'&&result.monitor.dbHealthy===true&&integer(result.monitor.players)&&result.monitor.observedAt>=notBefore;
}
function rollbackSafety(v,failed,now,notBefore){
 if(v?.kind==='empty'&&monitor(v.monitor,now)&&same(v.monitor,failed)&&v.monitor.players===0&&v.monitor.observedAt>=notBefore){
  // Exact fresh scoped observation; copy so an adapter cannot mutate it later.
  return Object.freeze({kind:'empty',monitor:Object.freeze({...v.monitor})});
 }
 if(v?.kind==='not-serving'&&same(v,failed)&&v.owned===true&&fresh(v.observedAt,now)&&v.observedAt>=notBefore){
  return Object.freeze({kind:'not-serving',...failed,observedAt:v.observedAt,owned:true});
 }
 return null;
}
function createUpdateController(adapter,{now=Date.now,readinessTimeoutMs=90000}={}){
 const required=['getVerifiedTarget','readMonitor','prepareReleases','beginRestart','waitForReady','getRollbackSafety','preflightRollback','beginRollback'];
 if(!adapter||required.some(k=>typeof adapter[k]!=='function')||typeof now!=='function'||!integer(readinessTimeoutMs)||readinessTimeoutMs<1000||readinessTimeoutMs>600000)throw TypeError('Missing trusted Pulse update adapter contract');
 let busy=false,blocked=false,lastTime=-1;const attemptedTargets=new Set(),knownBoots=new Set();
 function time(){try{const n=now();if(!integer(n)||n<lastTime)return null;lastTime=n;return n;}catch(_){return null;}}
 async function checkReady(expected,notBefore){
  try{return ready(await adapter.waitForReady({...expected,timeoutMs:readinessTimeoutMs}),expected,time(),notBefore);}catch(_){return false;}
 }
 async function restore(failed,previous,notBefore,prior){
  // Candidate failure is not by itself authority to stop it. The adapter
  // confirms fresh zero connected players or exact owned failed process not
  // serving. It must serialize admission/stop and recheck this proof inside
  // beginRollback; never force kill or touch an unrecognized process.
  try{
   let safety=rollbackSafety(await adapter.getRollbackSafety(failed),failed,time(),notBefore);
   if(!safety){blocked=true;return status('rollback-deferred','candidate-not-safe-to-stop');}
   const preflight=await adapter.preflightRollback({previous,failed});
   if(preflight?.healthy!==true||preflight.sha!==previous.sha||preflight.releaseId!==previous.releaseId){blocked=true;return status('rollback-deferred','previous-release-not-healthy');}
   safety=rollbackSafety(await adapter.getRollbackSafety(failed),failed,time(),notBefore);
   if(!safety){blocked=true;return status('rollback-deferred','candidate-not-safe-to-stop');}
   const beginAt=time();if(beginAt===null){blocked=true;return status('rollback-deferred','clock-unknown');}
   const result=await adapter.beginRollback({failed,previous,safety,maxAgeMs:MAX_AGE});
   if(result?.kind==='refused'){blocked=true;return status('rollback-deferred','rollback-guard-refused');}
   const restored=started(result,previous.sha,failed);
   if(!restored||restored.bootId===prior.bootId||knownBoots.has(restored.bootId)){blocked=true;return status('rollback-failed','rollback-not-confirmed');}
   knownBoots.add(restored.bootId);
   if(!await checkReady(restored,beginAt)){blocked=true;return status('rollback-failed','rollback-not-ready');}
   return status('rolled-back','previous-release-ready');
  }catch(_){blocked=true;return status('rollback-failed','rollback-outcome-unknown');}
 }
 async function run(){
  if(blocked)return status('blocked','operator-reconciliation-required');
  if(busy)return status('busy','single-flight');
  busy=true;let restartBoundary=false;
  try{
   const verification=await adapter.getVerifiedTarget();
   if(!verified(verification))return status('deferred','target-unverified');
   const target=Object.freeze({sha:verification.sha});
   const observed=await adapter.readMonitor();
   if(!emptyReady(observed,time()))return status('deferred','current-not-fresh-healthy-empty');
   const current=identity(observed);
   if(current.sha===target.sha)return status('deferred','already-current');
   if(attemptedTargets.has(target.sha)||attemptedTargets.size>=MAX_ATTEMPTS)return status('deferred','target-already-attempted-or-journal-full');
   // Prepare and verify two known immutable releases, including compatibility
   // of previous code with candidate schema/data. No process stop at this step.
   const prepared=releases(await adapter.prepareReleases({current,target}),current,target);
   if(!prepared)return status('deferred','rollback-compatibility-unverified');
   const latest=await adapter.getVerifiedTarget();
   if(!verified(latest)||latest.sha!==target.sha)return status('deferred','target-changed');
   const recheck=await adapter.readMonitor();
   if(!emptyReady(recheck,time())||!same(recheck,current)||recheck.observedAt<observed.observedAt)return status('deferred','current-changed-or-not-empty');
   const beginAt=time();if(beginAt===null)return status('deferred','clock-unknown');
   attemptedTargets.add(target.sha);knownBoots.add(current.bootId);restartBoundary=true;
   let result;
   // Adapter must atomically re-read exact old SHA+bootId, ready, DB health,
   // players==0 and continuous >=60s within <=5s, exact latest verified target, protect against new arrivals
   // through stop, durably reserve target attempt, and never force kill.
   // A refused result explicitly asserts no lifecycle mutation was performed.
   try{result=await adapter.beginRestart({expected:current,candidate:prepared.candidate,previous:prepared.previous,maxAgeMs:MAX_AGE,requiredEmptyMs:EMPTY});}
   catch(_){blocked=true;return status('restart-unknown','restart-outcome-unknown');}
   if(result?.kind==='refused'){attemptedTargets.delete(target.sha);return status('deferred','restart-guard-refused');}
   const candidate=started(result,target.sha,current);
   if(!candidate||knownBoots.has(candidate.bootId)){blocked=true;return status('restart-unknown','candidate-identity-unverified');}
   knownBoots.add(candidate.bootId);
   if(await checkReady(candidate,beginAt))return status('updated','candidate-ready');
   return await restore(candidate,prepared.previous,beginAt,current);
  }catch(_){if(restartBoundary){blocked=true;return status('restart-unknown','restart-outcome-unknown');}return status('deferred','adapter-preparation-unavailable');}
  finally{busy=false;}
 }
 return Object.freeze({run});
}
module.exports={createUpdateController};
