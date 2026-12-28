'use strict';
// Public GitHub REST evidence reader only. No local git mutation, deployment,
// environment-supplied success flags, arbitrary repo/URL, credentials or logs.
// Official API: docs.github.com/en/rest/git/refs, /rest/commits/commits,
// /rest/actions/workflow-runs and /rest/actions/workflow-jobs.
const https=require('https');
const REPO='eduardovich1909/server',BASE='/repos/'+REPO;
const SHA=/^[a-f0-9]{40}$/,validSha=v=>typeof v==='string'&&SHA.test(v);
const validId=v=>Number.isSafeInteger(v)&&v>0;
const MAX_BYTES=4*1024*1024,HTTP_TIMEOUT=5000;
// Exact reviewed Git blobs; standard workflow adds mandatory real-PG guards.
// If any workflow contract changes, automatic proof fails closed until
// these path filters/job requirements are reviewed against the new blob.
const reviewedWorkflows=Object.freeze({
  '.github/workflows/test.yml':Object.freeze({blob:'cd28f23cbe542d66d0b3a6017abf7130a7d7bb59',jobs:Object.freeze(['checks']),paths:null}),
  '.github/workflows/dealer-visual.yml':Object.freeze({blob:'0ad2573559ef4883a136f3dfce788d3cd6068842',jobs:Object.freeze(['browser']),
    paths:Object.freeze(['client_packages/regal/dealer/**','client_packages/regal/characters/fonts.css','client_packages/regal/theme-cinematic.css','tools/check-dealer-visual.py','.github/workflows/dealer-visual.yml'])}),
  '.github/workflows/private-ui-visual.yml':Object.freeze({blob:'976e6536c82a91181914bc1ad7314a73ce77517b',
    jobs:Object.freeze(['browser (refuel)','browser (phone)','browser (customs)','browser (fleeca)','browser (jobs)']),
    paths:Object.freeze(['client_packages/regal/refuel/**','client_packages/regal/phone/**','client_packages/regal/customs/**','client_packages/regal/fleeca/**',
      'client_packages/regal/jobs/**','client_packages/regal/map/**','client_packages/regal/characters/fonts.css','client_packages/regal/theme-cinematic.css',
      'tools/check-refuel-visual.py','tools/check-phone-visual.py','tools/check-customs-visual.py','tools/check-fleeca-visual.py','tools/check-jobs-visual.py',
      'tools/fixtures/fleeca-a2.json','.github/workflows/private-ui-visual.yml'])})
});
const workflowPaths=Object.keys(reviewedWorkflows);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const known=p=>Object.prototype.hasOwnProperty.call(reviewedWorkflows,p);
const unavailable=reason=>({ok:false,reason});
function githubGet(path,timeoutMs=HTTP_TIMEOUT,maxBytes=MAX_BYTES){
  // All paths are generated internally below; never follow server links.
  return new Promise(resolve=>{
    let req,res,done=false;
    const finish=(result,abort=false)=>{
      if(done)return;done=true;clearTimeout(timer);
      if(abort){try{res?.destroy();}catch(_){}try{req?.destroy();}catch(_){}}
      resolve(result);
    };
    const fail=()=>finish(null,true),timer=setTimeout(fail,timeoutMs);
    try{
      req=https.request({protocol:'https:',hostname:'api.github.com',port:443,method:'GET',path,agent:false,
        headers:{Accept:'application/vnd.github+json','Accept-Encoding':'identity','User-Agent':'REGAL-Pulse-release-reader','X-GitHub-Api-Version':'2022-11-28'}},incoming=>{
        if(done){try{incoming.destroy();}catch(_){}return;}
        res=incoming;res.on('error',fail);res.on('aborted',fail);
        if(res.statusCode!==200||res.headers?.['content-encoding']&&res.headers['content-encoding']!=='identity'){fail();return;}
        const length=res.headers?.['content-length'];
        if(length!==undefined&&(typeof length!=='string'||!/^\d{1,8}$/.test(length)||Number(length)>maxBytes)){fail();return;}
        const chunks=[];let count=0;
        res.on('data',c=>{if(done)return;const bytes=Buffer.isBuffer(c)?c:Buffer.from(c);count+=bytes.length;if(count>maxBytes){fail();return;}chunks.push(bytes);});
        res.on('end',()=>{if(done)return;try{
          if(length!==undefined&&Number(length)!==count){fail();return;}
          finish({statusCode:200,json:JSON.parse(Buffer.concat(chunks).toString('utf8'))});
        }catch(_){fail();}});
      });
      req.on('error',fail);req.end();
    }catch(_){fail();}
  });
}
const exactMain=v=>object(v)&&v.ref==='refs/heads/main'&&v.object?.type==='commit'&&validSha(v.object.sha)?v.object.sha:null;
const mainGet=path=>githubGet(path,2000,16384);
// Cheap observation only; it does not prove CI or installed state. A caller
// must verify the full exact release candidate separately before any update.
async function readMainSha({request=mainGet}={}){
  if(typeof request!=='function')return unavailable('invalid-input');
  try{
    const response=await request(BASE+'/git/ref/heads/main');
    if(!response||response.statusCode!==200)return unavailable('api-unavailable');
    const sha=exactMain(response.json);
    return sha?{ok:true,sha}:unavailable('main-unverified');
  }catch(_){return unavailable('api-unavailable');}
}
const complete=(v,key)=>object(v)&&Array.isArray(v[key])&&v[key].length<100&&v.total_count===v[key].length;
const fileName=v=>typeof v==='string'&&v.length>0&&v.length<=1024&&!v.startsWith('/')&&!/[\u0000-\u001f\\]/.test(v)&&v.split('/').every(x=>x!=='.'&&x!=='..'&&x.length>0);
function changedFiles(diff,parent){
  // GitHub compare returns at most 300 changed files on the first page.
  // At the cap we cannot distinguish completeness; deny (never guess).
  if(!object(diff)||diff.status!=='ahead'||diff.behind_by!==0||!Number.isSafeInteger(diff.ahead_by)||diff.ahead_by<1||
    diff.base_commit?.sha!==parent||diff.merge_base_commit?.sha!==parent||!Array.isArray(diff.files)||diff.files.length<1||diff.files.length>=300)return null;
  const names=new Set();
  for(const f of diff.files){
    if(!object(f)||!fileName(f.filename)||!['added','removed','modified','renamed','copied','changed'].includes(f.status))return null;
    names.add(f.filename);
    if(['renamed','copied'].includes(f.status)||f.previous_filename!==undefined){
      if(!fileName(f.previous_filename))return null;
      names.add(f.previous_filename);
    }
  }
  return [...names];
}
function requiredPaths(files){
  return workflowPaths.filter(p=>reviewedWorkflows[p].paths===null||reviewedWorkflows[p].paths.some(pattern=>
    files.some(f=>pattern.endsWith('/**')?f.startsWith(pattern.slice(0,-2)):f===pattern)));
}
function validJobs(body,run,p,target){
  if(!complete(body,'jobs')||body.jobs.length!==reviewedWorkflows[p].jobs.length)return false;
  const names=new Set();
  for(const job of body.jobs){
    if(!object(job)||!validId(job.id)||job.run_id!==run.id||job.head_sha!==target||
      job.status!=='completed'||job.conclusion!=='success'||!reviewedWorkflows[p].jobs.includes(job.name)||names.has(job.name))return false;
    names.add(job.name);
    // Every reviewed real PostgreSQL step must actually pass, not just an
    // overall green run missing, skipping or duplicating required work.
    if(p==='.github/workflows/test.yml'){
      if(!Array.isArray(job.steps))return false;
      for(const required of ['Check real PostgreSQL core, fuel and bank transactions',
        'Check real PostgreSQL pre-COMMIT authorization revocation',
        'Check real PostgreSQL courier and construction payout revocation']){
        const steps=job.steps.filter(s=>s?.name===required);
        if(steps.length!==1||steps[0].status!=='completed'||steps[0].conclusion!=='success')return false;
      }
    }
  }
  return true;
}
async function verifyReleaseCandidate({expectedSha,request=githubGet,now=Date.now}={}){
  if((expectedSha!==undefined&&!validSha(expectedSha))||typeof request!=='function'||typeof now!=='function')return unavailable('invalid-input');
  // The injected request is a trusted offline test seam, never input from a
  // UI/environment or asserted check status. Production uses fixed HTTPS GET.
  async function get(path){const response=await request(BASE+path);if(!response||response.statusCode!==200)throw Error('api-unavailable');return response.json;}
  try{
    const target=exactMain(await get('/git/ref/heads/main'));
    if(!target||expectedSha!==undefined&&expectedSha!==target)return unavailable('main-unverified');
    const commit=await get('/git/commits/'+target);
    if(!object(commit)||commit.sha!==target||!Array.isArray(commit.parents)||!commit.parents.length||!validSha(commit.parents[0]?.sha))return unavailable('commit-unverified');
    const parent=commit.parents[0].sha;
    const content=await get('/contents/.github/workflows?ref='+target);
    if(!Array.isArray(content)||content.length!==workflowPaths.length)return unavailable('workflow-contract-changed');
    const matched=new Set();
    for(const item of content){
      if(!object(item)||item.type!=='file'||!known(item.path)||matched.has(item.path)||item.sha!==reviewedWorkflows[item.path].blob)return unavailable('workflow-contract-changed');
      matched.add(item.path);
    }
    const files=changedFiles(await get('/compare/'+parent+'...'+target),parent);
    if(!files)return unavailable('changes-unverified');
    const required=requiredPaths(files);
    const workflows=await get('/actions/workflows?per_page=100');
    if(!complete(workflows,'workflows')||workflows.workflows.length!==workflowPaths.length)return unavailable('workflows-unverified');
    const byId=new Map(),pathsSeen=new Set();
    for(const w of workflows.workflows){
      if(!object(w)||!validId(w.id)||!known(w.path)||w.state!=='active'||byId.has(w.id)||pathsSeen.has(w.path))return unavailable('workflows-unverified');
      byId.set(w.id,w.path);pathsSeen.add(w.path);
    }
    const runs=await get('/actions/runs?branch=main&event=push&head_sha='+target+'&per_page=100');
    if(!complete(runs,'workflow_runs'))return unavailable('runs-unverified');
    const evidence=[],seen=new Set(),covered=new Set();
    for(const run of runs.workflow_runs){
      const p=run&&byId.get(run.workflow_id);
      if(!p||!validId(run.id)||seen.has(run.id)||run.head_sha!==target||run.head_branch!=='main'||run.event!=='push'||
        run.repository?.full_name!==REPO||run.head_repository?.full_name!==REPO||
        ![p,p+'@main',p+'@refs/heads/main'].includes(run.path))return unavailable('runs-unverified');
      // Any triggered exact workflow which is not complete/success prevents
      // proof, even if its reviewed path filter would not have required it.
      if(run.status!=='completed'||run.conclusion!=='success')return unavailable('checks-not-success');
      seen.add(run.id);covered.add(p);evidence.push({path:p,runId:run.id});
    }
    if(required.some(p=>!covered.has(p)))return unavailable('required-run-missing');
    for(const run of runs.workflow_runs){
      const jobs=await get('/actions/runs/'+run.id+'/jobs?filter=latest&per_page=100');
      if(!validJobs(jobs,run,byId.get(run.workflow_id),target))return unavailable('jobs-unverified');
    }
    if(exactMain(await get('/git/ref/heads/main'))!==target)return unavailable('main-changed');
    const observedAt=now();if(!Number.isSafeInteger(observedAt)||observedAt<0)return unavailable('invalid-clock');
    return {ok:true,proof:Object.freeze({sha:target,main:true,requiredChecks:'success',postMerge:'success',observedAt,
      workflows:Object.freeze(evidence.map(Object.freeze))})};
  }catch(_){return unavailable('api-unavailable');}
}
module.exports={readMainSha,verifyReleaseCandidate,reviewedWorkflows};
