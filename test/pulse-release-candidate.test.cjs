'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {verifyReleaseCandidate,reviewedWorkflows}=require('../tools/pulse-release-candidate.cjs');
const repo='/repos/eduardovich1909/server',sha='a'.repeat(40),parent='b'.repeat(40),now=100000;
const workflowNames=['test.yml','dealer-visual.yml','private-ui-visual.yml'];
const paths=workflowNames.map(n=>'.github/workflows/'+n);
const pgSteps=['Check real PostgreSQL core, fuel and bank transactions',
  'Check real PostgreSQL pre-COMMIT authorization revocation',
  'Check real PostgreSQL courier and construction payout revocation'];

function fixture({files=[{filename:'CHANGELOG.md',status:'modified'}],runIndexes=[0],mutate}={}){
 const calls=[],ref={ref:'refs/heads/main',object:{type:'commit',sha}},data={
  [repo+'/git/ref/heads/main']:ref,
  [repo+'/git/commits/'+sha]:{sha,parents:[{sha:parent}]},
  [repo+'/contents/.github/workflows?ref='+sha]:paths.map((p,i)=>({type:'file',path:p,sha:reviewedWorkflows[p].blob})),
  [repo+'/compare/'+parent+'...'+sha]:{status:'ahead',ahead_by:1,behind_by:0,base_commit:{sha:parent},merge_base_commit:{sha:parent},files},
  [repo+'/actions/workflows?per_page=100']:{total_count:3,workflows:paths.map((p,i)=>({id:i+1,path:p,state:'active'}))},
  [repo+'/actions/runs?branch=main&event=push&head_sha='+sha+'&per_page=100']:{total_count:runIndexes.length,workflow_runs:runIndexes.map(i=>({
    id:100+i,workflow_id:i+1,path:paths[i]+'@main',head_sha:sha,head_branch:'main',event:'push',status:'completed',conclusion:'success',
    repository:{full_name:'eduardovich1909/server'},head_repository:{full_name:'eduardovich1909/server'}}))}
 };
 for(const i of runIndexes){
  const names=reviewedWorkflows[paths[i]].jobs;
  data[repo+'/actions/runs/'+(100+i)+'/jobs?filter=latest&per_page=100']={total_count:names.length,jobs:names.map((name,n)=>({
    id:1000+i*10+n,run_id:100+i,name,head_sha:sha,status:'completed',conclusion:'success',
    steps:i===0?pgSteps.map(name=>({name,status:'completed',conclusion:'success'})):[]}))};
 }
 const request=async p=>{calls.push(p);if(!Object.prototype.hasOwnProperty.call(data,p))throw Error('unapproved path');let v=data[p];if(mutate)v=mutate(p,v,calls);return {statusCode:200,json:v};};
 return {request,calls,data};
}
test('reviewed workflow digests match the exact repository workflow contracts',()=>{
 for(const p of paths){
  const bytes=fs.readFileSync(path.join(__dirname,'..',p));
  const blob=crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  assert.equal(reviewedWorkflows[p].blob,blob);
 }
});
test('exact main push standard+real PostgreSQL job success yields proof only; no browser absent when unrelated',async()=>{
 const f=fixture(),r=await verifyReleaseCandidate({expectedSha:sha,now:()=>now,request:f.request});
 assert.equal(r.ok,true);assert.equal(r.proof.sha,sha);assert.equal(r.proof.main,true);
 assert.equal(r.proof.requiredChecks,'success');assert.equal(r.proof.postMerge,'success');assert.equal(r.proof.observedAt,now);
 assert.equal(r.proof.deployed,undefined);assert.equal(f.calls.filter(p=>p.endsWith('/git/ref/heads/main')).length,2);
 assert.deepEqual(r.proof.workflows,[{path:paths[0],runId:100}]);
});
test('browser paths, rename source and shared style require exact relevant workflows; unexpected triggered browser must pass',async()=>{
 const f=fixture({files:[{filename:'client_packages/regal/theme-cinematic.css',status:'modified'}],runIndexes:[0,1,2]});
 assert.equal((await verifyReleaseCandidate({request:f.request,now:()=>now})).ok,true);
 const missing=fixture({files:[{filename:'docs/moved.md',previous_filename:'client_packages/regal/phone/index.html',status:'renamed'}]});
 assert.equal((await verifyReleaseCandidate({request:missing.request,now:()=>now})).ok,false);
 const unexpected=fixture({runIndexes:[0,1],mutate:(p,v)=>p.includes('/runs?')?({...v,workflow_runs:v.workflow_runs.map((r,i)=>i?{...r,status:'queued',conclusion:null}:r)}):v});
 assert.equal((await verifyReleaseCandidate({request:unexpected.request,now:()=>now})).ok,false);
});
test('no proof for moved main, missing/truncated evidence, wrong repo/SHA/PR, failed/skipped job or changed workflow',async()=>{
 const mutants=[
  (p,v,c)=>p.endsWith('/git/ref/heads/main')&&c.filter(x=>x===p).length===2?{...v,object:{...v.object,sha:'c'.repeat(40)}}:v,
  (p,v)=>p.includes('/contents/')?v.map((x,i)=>i?x:{...x,sha:'c'.repeat(40)}):v,
  (p,v)=>p.includes('/actions/workflows?')?{...v,total_count:4}:v,
  (p,v)=>p.includes('/compare/')?{...v,files:Array.from({length:300},(_,i)=>({filename:'file'+i,status:'modified'}))}:v,
  (p,v)=>p.includes('/actions/runs?')?{...v,total_count:101}:v,
  (p,v)=>p.includes('/actions/runs?')?{...v,workflow_runs:v.workflow_runs.map(r=>({...r,event:'pull_request'}))}:v,
  (p,v)=>p.includes('/actions/runs?')?{...v,workflow_runs:v.workflow_runs.map(r=>({...r,head_sha:parent}))}:v,
  (p,v)=>p.includes('/actions/runs?')?{...v,workflow_runs:v.workflow_runs.map(r=>({...r,repository:{full_name:'foreign/repo'}}))}:v,
  (p,v)=>p.includes('/actions/runs?')?{...v,workflow_runs:v.workflow_runs.map(r=>({...r,conclusion:'failure'}))}:v,
  (p,v)=>p.includes('/jobs?')?{...v,jobs:v.jobs.map(j=>({...j,steps:j.steps.map(s=>({...s,conclusion:'skipped'}))}))}:v
 ];
 for(const mutate of mutants){
  const f=fixture({mutate});const r=await verifyReleaseCandidate({request:f.request,now:()=>now});
  assert.equal(r.ok,false);assert.equal(r.proof,undefined);
 }
 const f=fixture();assert.equal((await verifyReleaseCandidate({expectedSha:parent,request:f.request,now:()=>now})).ok,false);
 assert.equal((await verifyReleaseCandidate({request:async()=>{throw Error('secret raw message');}})).ok,false);
});
test('required new real PostgreSQL regression steps missing, skipped, failed or duplicated cannot authorize release',async()=>{
 for(const name of pgSteps.slice(1))for(const mode of ['missing','skipped','failed','duplicate']){
  const f=fixture({mutate:(p,v)=>p.includes('/jobs?')?{...v,jobs:v.jobs.map(j=>({...j,
   steps:mode==='missing'?j.steps.filter(s=>s.name!==name):
     mode==='duplicate'?[...j.steps,...j.steps.filter(s=>s.name===name)]:
     j.steps.map(s=>s.name===name?{...s,conclusion:mode==='skipped'?'skipped':'failure'}:s)
  }))}:v});
  const result=await verifyReleaseCandidate({request:f.request,now:()=>now});
  assert.equal(result.ok,false,name+' '+mode);assert.equal(result.proof,undefined);
 }
});
test('lightweight main poll reads only fixed official exact reference, rejects malformed and unavailable',async()=>{
 const {readMainSha}=require('../tools/pulse-release-candidate.cjs');
 const f=fixture();
 assert.deepEqual(await readMainSha({request:f.request}),{ok:true,sha});
 assert.deepEqual(f.calls,[repo+'/git/ref/heads/main']);
 for(const body of [{ref:'refs/heads/other',object:{type:'commit',sha}},{ref:'refs/heads/main',object:{type:'tag',sha}},
  {ref:'refs/heads/main',object:{type:'commit',sha:'a'.repeat(39)}},null]){
  const calls=[];
  const r=await readMainSha({request:async p=>{calls.push(p);return {statusCode:200,json:body};}});
  assert.equal(r.ok,false);assert.equal(r.sha,undefined);assert.deepEqual(calls,[repo+'/git/ref/heads/main']);
 }
 for(const request of [async()=>({statusCode:302,json:{ref:'refs/heads/main',object:{type:'commit',sha}}}),
  async()=>{throw Error('fixture private error');}]){
  const r=await readMainSha({request});assert.equal(r.ok,false);assert.ok(!JSON.stringify(r).includes('fixture private error'));
 }
});
