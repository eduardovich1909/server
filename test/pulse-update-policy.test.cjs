'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {evaluateUpdate,verifyUpdated}=require('../tools/pulse-update-policy.cjs');
const current='a'.repeat(40),next='b'.repeat(40),t=100000;
const installed={profile:'regal-test',sha:current,phase:'ready',players:0,observedAt:t-1000,operation:'idle'};
const verified={sha:next,main:true,requiredChecks:'success',postMerge:'success'};
test('only an exact verified newer main and fresh zero-player ready observation can qualify',()=>{
 assert.deepEqual(evaluateUpdate(installed,verified,t),{eligible:true,reason:'ready',profile:'regal-test',expectedCurrent:current,target:next,decidedAt:t});
 for(const [patch,reason] of [[{profile:'production'},'profile-unknown'],[{players:1},'players-present'],[{players:undefined},'players-unknown'],[{players:'0'},'players-unknown'],[{sha:undefined},'installed-unknown'],[{phase:'starting'},'not-ready'],[{operation:'updating'},'busy'],[{observedAt:t-5001},'stale'],[{observedAt:t+1},'stale'],[{sha:next},'already-current']]){
  assert.deepEqual(evaluateUpdate({...installed,...patch},verified,t),{eligible:false,reason});
 }
 for(const patch of [{main:false},{requiredChecks:'pending'},{postMerge:'pending'},{sha:'b'.repeat(7)}])assert.deepEqual(evaluateUpdate(installed,{...verified,...patch},t),{eligible:false,reason:'target-unverified'});
 assert.equal(evaluateUpdate(null,verified,t).eligible,false);
});
test('post-update success requires fresh ready observation of the exact target',()=>{
 const expected=evaluateUpdate(installed,verified,t);assert.equal(verifyUpdated(expected,{...installed,sha:next,observedAt:t+100},t+200),true);
 for(const patch of [{profile:'regal-qa'},{observedAt:t-1},{sha:current},{sha:undefined},{phase:'starting'},{operation:'updating'},{observedAt:t-10000},{observedAt:t+300}])assert.equal(verifyUpdated(expected,{...installed,sha:next,observedAt:t+100,...patch},t+200),false);
 assert.equal(verifyUpdated({eligible:false},{...installed,sha:next},t),false);
});
