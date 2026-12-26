'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {readMonitorStatus,validateStatus,requestGuardedStop}=require('../tools/pulse-monitor-client.cjs');
const token='a'.repeat(64),now=100000;
const status={version:1,profile:'regal-test',sha:'b'.repeat(40),bootId:'c'.repeat(32),state:'ready',players:0,
 observedAt:now-1000,emptyForMs:10000,dbHealthy:true};
function fake({code=200,headers={'content-type':'application/json'},body=JSON.stringify(status),hang=false,error=false}={}){
 const calls=[],requests=[];
 const request=(options,callback)=>{
  calls.push(options);const req=new EventEmitter();req.destroyed=false;
  req.destroy=()=>{req.destroyed=true;};req.end=payload=>{req.payload=payload;queueMicrotask(()=>{
   if(hang)return;if(error){req.emit('error',Error('fixture secret '+token));return;}
   const res=new PassThrough();res.statusCode=code;res.headers=headers;callback(res);res.end(body);
  });};requests.push(req);return req;
 };return {request,calls,requests};
}
test('monitor uses fixed authenticated loopback GET and returns exact fresh immutable observation, unknown never zero',async()=>{
 const f=fake();const r=await readMonitorStatus({token,now:()=>now,request:f.request});
 assert.equal(r.ok,true);assert.deepEqual(r.status,status);assert.ok(Object.isFrozen(r.status));
 assert.equal(f.calls.length,1);const c=f.calls[0];
 assert.equal(c.hostname,'127.0.0.1');assert.equal(c.port,22007);assert.equal(c.path,'/regal-monitor/status');assert.equal(c.method,'GET');
 assert.equal(c.headers.Authorization,'Bearer '+token);assert.equal(c.agent,false);
 const unknown={...status,players:null,emptyForMs:null,dbHealthy:null,state:'starting',sha:'d'.repeat(64)};
 const u=await readMonitorStatus({token,now:()=>now,request:fake({body:JSON.stringify(unknown)}).request});
 assert.equal(u.ok,true);assert.equal(u.status.players,null);assert.equal(u.status.dbHealthy,null);
 assert.equal(u.status.operation,undefined);
});
test('strict DTO rejects malformed, extra, stale/future, unknown profile, inconsistent empty count',()=>{
 for(const patch of [{version:2},{profile:'regal-qa'},{sha:'b'.repeat(39)},{bootId:'c'.repeat(31)},{state:'running'},{players:'0'},
  {players:-1},{players:1},{players:null},{emptyForMs:-1},{dbHealthy:'true'},{observedAt:now-5001},{observedAt:now+1},{extra:true}])
  assert.equal(validateStatus({...status,...patch},now),null);
 assert.equal(validateStatus({...status,observedAt:now-5000},now).observedAt,now-5000);
 assert.equal(validateStatus({...status,players:1,emptyForMs:null},now).players,1);
});
test('redirect, unauthorized, malformed, compressed, oversized, transport and timeout return sanitized unknown without retries',async()=>{
 for(const specimen of [{code:302,headers:{location:'http://example.test'}},{code:401},{body:'{bad'},
  {headers:{'content-type':'text/html'}},{headers:{'content-type':'application/json','content-encoding':'gzip'}},
  {body:'x'.repeat(4097)},{headers:{'content-type':'application/json','content-length':'9999999'}},{error:true}]){
  const f=fake(specimen);const r=await readMonitorStatus({token,now:()=>now,request:f.request});
  assert.equal(r.ok,false);assert.equal(r.status,undefined);assert.equal(f.calls.length,1);assert.ok(!JSON.stringify(r).includes(token));
 }
 const f=fake({hang:true});const r=await readMonitorStatus({token,request:f.request,timeoutMs:20});assert.equal(r.ok,false);assert.equal(r.reason,'timeout');assert.equal(f.requests[0].destroyed,true);
 const bad=fake();assert.equal((await readMonitorStatus({token:'bad',request:bad.request})).ok,false);assert.equal(bad.calls.length,0);
});

test('guarded stop requires explicit supervised authority, exact fixed POST body and accepted/refused echo',async()=>{
 const terms={sha:status.sha,bootId:status.bootId,reason:'update'};
 const accepted={version:1,accepted:true,sha:terms.sha,bootId:terms.bootId,state:'stopping'};
 const f=fake({code:202,body:JSON.stringify(accepted)});
 const r=await requestGuardedStop({token,...terms,authorized:true,request:f.request});
 assert.deepEqual(r,{ok:true,outcome:'accepted',sha:terms.sha,bootId:terms.bootId,state:'stopping'});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].hostname,'127.0.0.1');assert.equal(f.calls[0].port,22007);
 assert.equal(f.calls[0].path,'/regal-monitor/stop');assert.equal(f.calls[0].method,'POST');
 assert.deepEqual(JSON.parse(f.requests[0].payload),terms);assert.equal(f.calls[0].headers.Authorization,'Bearer '+token);
 const refused=fake({code:409,body:JSON.stringify({...accepted,accepted:false,state:'refused'})});
 assert.equal((await requestGuardedStop({token,...terms,authorized:true,request:refused.request})).outcome,'refused');
 const no=fake();assert.equal((await requestGuardedStop({token,...terms,request:no.request})).outcome,'not-sent');assert.equal(no.calls.length,0);
});
test('guarded stop timeout, mismatched echo, redirects and unknown response are ambiguous with no retry',async()=>{
 const terms={sha:status.sha,bootId:status.bootId,reason:'rollback'},accepted={version:1,accepted:true,sha:terms.sha,bootId:terms.bootId,state:'stopping'};
 for(const specimen of [{code:202,body:JSON.stringify({...accepted,bootId:'d'.repeat(32)})},{code:200,body:JSON.stringify(accepted)},
   {code:302},{code:503,body:''},{code:409,body:JSON.stringify(accepted)},{hang:true}]){
   const f=fake(specimen),r=await requestGuardedStop({token,...terms,authorized:true,request:f.request,timeoutMs:20});
   assert.equal(r.ok,false);assert.equal(r.outcome,'unknown');assert.equal(f.calls.length,1);
   assert.ok(!JSON.stringify(r).includes(token));
 }
});
