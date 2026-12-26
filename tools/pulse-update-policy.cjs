'use strict';
// Pure safety decision only. A trusted, authorized Pulse adapter must supply
// actual current observations and exact GitHub verification. This module
// doesn't connect, obtain permission, start/stop processes or attest inputs.
const SHA=/^[a-f0-9]{40}$/;
const PROFILE='regal-test';
const MAX_AGE_MS=5000,MIN_EMPTY_MS=60000;
const safeTime=n=>Number.isSafeInteger(n)&&n>=0;
const fresh=(observedAt,now)=>safeTime(now)&&safeTime(observedAt)&&observedAt<=now&&now-observedAt<=MAX_AGE_MS;
const validSha=s=>typeof s==='string'&&SHA.test(s);
const validBoot=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
const reject=reason=>({eligible:false,reason});
function evaluateUpdate(installed,verified,now){
 if(!verified||verified.main!==true||!validSha(verified.sha)||verified.requiredChecks!=='success'||verified.postMerge!=='success')return reject('target-unverified');
 if(!installed||installed.version!==1||installed.profile!==PROFILE)return reject('profile-unknown');
 if(!fresh(installed.observedAt,now))return reject('stale');
 if(!validSha(installed.sha)||!validBoot(installed.bootId))return reject('installed-unknown');
 if(installed.state!=='ready')return reject('not-ready');
 if(installed.operation!=='idle')return reject('busy');
 if(installed.dbHealthy!==true)return reject('db-unhealthy');
 if(!Number.isSafeInteger(installed.players)||installed.players<0)return reject('players-unknown');
 if(installed.players!==0)return reject('players-present');
 if(installed.sha===verified.sha)return reject('already-current');
 if(!Number.isSafeInteger(installed.emptyForMs)||installed.emptyForMs<MIN_EMPTY_MS)return reject('empty-not-established');
 return {eligible:true,reason:'ready',profile:PROFILE,expectedCurrent:installed.sha,expectedBootId:installed.bootId,target:verified.sha,decidedAt:now};
}
function verifyUpdated(expected,installed,now){
 return !!expected&&expected.eligible===true&&expected.profile===PROFILE&&safeTime(expected.decidedAt)&&validSha(expected.expectedCurrent)&&validSha(expected.target)&&expected.expectedCurrent!==expected.target&&validBoot(expected.expectedBootId)&&!!installed&&installed.version===1&&installed.profile===PROFILE&&installed.state==='ready'&&installed.operation==='idle'&&installed.dbHealthy===true&&validBoot(installed.bootId)&&installed.bootId!==expected.expectedBootId&&installed.sha===expected.target&&fresh(installed.observedAt,now)&&installed.observedAt>=expected.decidedAt;
}
module.exports={evaluateUpdate,verifyUpdated};
