'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {options,install,handleMarker}=require('../packages/rp/qa/diagnostics');
const config={bind:'127.0.0.1',port:22105,announce:false};
const env={REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',
  REGAL_QA_DATABASE_URL:'postgres://QA@127.0.0.1/regal_qa'};

test('diagnostics fail closed outside explicit local isolated QA and a server-only account allowlist',()=>{
  assert.equal(options(env,config).owners.has('account:7'),true);
  for(const [changes,settings] of [
    [{REGAL_QA_DIAGNOSTICS_ENABLED:'0'},config],
    [{REGAL_AUTH_ENABLED:'0'},config],
    [{REGAL_TEST_DATABASE_URL:'other'},config],
    [{REGAL_QA_DATABASE_URL:'postgres://QA@127.0.0.1/regal_test'},config],
    [{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,anyone'},config],
    [{},{...config,announce:true}],
    [{},{...config,bind:'0.0.0.0'}],
    [{},{...config,port:22005}]
  ])assert.equal(options({...env,...changes},settings),null);
  const {runtimeEnv}=require('../packages/rp/characters/qa-profile');
  assert.equal(runtimeEnv(env,false).REGAL_QA_DIAGNOSTICS_ENABLED,undefined);
});

test('RAGE handlers read only selected allowed actor and report allowlisted sanitized results',()=>{
  const handlers={},replies=[];
  let tick=100;
  const on=(name,fn)=>{handlers[name]=fn;};
  install({events:{add:on}},{owners:new Set(['account:7']),getContext:p=>p.context,now:()=>tick});
  const run=handlers['regal:qa:run'];
  const request=(id='one',scenario='selected-actor')=>JSON.stringify({version:1,requestId:id,scenario});
  const player={call:(...args)=>replies.push(args),dimension:0,position:{x:1,y:2,z:3},health:92};
  run(player,request()); assert.equal(replies.length,0);
  player.context={owner:'account:8',characterId:'4'};run(player,request());assert.equal(replies.length,0);
  player.context={owner:'account:7',characterId:'4'};
  const attacks=['['.repeat(500),JSON.stringify({version:1,requestId:'one',scenario:'selected-actor',target:'4'}),request('one','anything')];
  for(const rejected of attacks)run(player,rejected);
  run(player,request(),request());assert.equal(replies.length,0);
  run(player,request());run(player,request('two'));assert.equal(replies.length,1);
  assert.deepEqual(replies[0],['regal:qa:report',[JSON.stringify({
    version:1,requestId:'one',scenario:'selected-actor',source:'rage-server',status:'pass',
    checks:[{id:'world-dimension',status:'pass'},{id:'position-readable',status:'pass'},{id:'health-readable',status:'pass'}]
  })]]);
  tick+=2000;player.dimension=4;delete player.health;run(player,request('two'));
  const report=JSON.parse(replies[1][1][0]);
  assert.equal(report.status,'fail');
  assert.deepEqual(report.checks,[{id:'world-dimension',status:'fail'},{id:'position-readable',status:'pass'},{id:'health-readable',status:'unavailable'}]);
  assert.equal(JSON.stringify(report).includes('account:7'),false);
});

test('local marker is immutable and exposes only exact GET route and public diagnostic profile',()=>{
  const invoke=(method,url)=>{const response={setHeader(){},end(data){this.data=data;}};
    handleMarker({method,url},response);return response;};
  const get=invoke('GET','/regal-qa/marker');
  assert.equal(get.statusCode,200);
  assert.deepEqual(JSON.parse(get.data),{protocol:'regal-qa-v1',profile:'isolated-qa',gamePort:22105,resourcePort:22106,enabled:true});
  assert.equal(invoke('POST','/regal-qa/marker').statusCode,404);
  assert.equal(invoke('GET','/regal-qa/marker?run=1').statusCode,404);
});

test('native read-only QA command makes exactly one bounded report available via a private run ID',()=>{
  let t=100;
  const events={}, commands={};
  const {createReports}=require('../packages/rp/qa/diagnostics');
  const reports=createReports(()=>t);
  install({events:{add:(k,f)=>events[k]=f,addCommand:(k,f)=>commands[k]=f}},
    {owners:new Set(['account:7']),getContext:p=>p.context,now:()=>t,reports});
  const runId='a'.repeat(32), wrong='b'.repeat(32), seen=[];
  const p={context:{owner:'account:8',characterId:'1'},dimension:0,position:{x:1,y:2,z:3},health:92,
    call(){},outputChatBox:m=>seen.push(m)};
  const lookup=(method,path)=>{
    const res={setHeader(){},end(data){this.data=data;}};
    handleMarker({method,url:path},res,reports);
    return res;
  };
  const path='/regal-qa/result/'+runId;
  commands.regalqa(p,runId);
  assert.equal(lookup('GET',path).statusCode,404);
  p.context={owner:'account:7',characterId:'1'};
  commands.regalqa(p,runId+' other');
  assert.equal(lookup('GET',path).statusCode,404);
  commands.regalqa(p,runId);
  const fetched=lookup('GET',path);
  assert.equal(fetched.statusCode,200);
  assert.equal(JSON.parse(fetched.data).source,'rage-server');
  assert.equal(JSON.parse(fetched.data).requestId,runId);
  assert.equal(lookup('GET','/regal-qa/result/'+wrong).statusCode,404);
  assert.equal(lookup('POST',path).statusCode,404);
  assert.equal(seen.length,1);
  t+=10*60*1000+1;
  assert.equal(lookup('GET',path).statusCode,404);
});
