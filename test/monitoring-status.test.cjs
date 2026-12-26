'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {options,createStatus,createAdmissionFence,handleStatus}=require('../packages/rp/monitoring/status');
const env={REGAL_MONITOR_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://fixture:private@127.0.0.1/regal_test',
  REGAL_MONITOR_TOKEN:'a'.repeat(64),REGAL_MONITOR_BUILD_SHA:'b'.repeat(40),REGAL_MONITOR_BOOT_ID:'c'.repeat(32)};
const conf={bind:'127.0.0.1',announce:false,port:22005};
function fixture(stop=false,requestStop,withFence=true){
  let t=0,epoch=1700000000000,healthy=true;const mp={players:{length:0,toArray(){assert.fail('no player identities');}},events:{add(){}}};
  const profile=options({...env,REGAL_MONITOR_STOP_ENABLED:stop?'1':'0'},conf),status=createStatus(mp,profile,{readDbHealth:()=>healthy,monotonic:()=>t,now:()=>epoch+t,requestStop,admissionFence:withFence?createAdmissionFence(mp):null});
  return {mp,profile,status,advance:n=>t+=n,health:v=>healthy=v,tick:()=>status.tick()};
}
test('explicit private ordinary profile, exact proof/token; QA/public/other port or invalid token denied',()=>{
  assert.ok(options(env,conf));
  for(const patch of [{REGAL_MONITOR_ENABLED:'0'},{REGAL_AUTH_ENABLED:'0'},{REGAL_QA_DATABASE_URL:'fixture'},{REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL.replace('regal_test','regal_prod')},
    {REGAL_MONITOR_TOKEN:'A'.repeat(64)},{REGAL_MONITOR_TOKEN:'a'.repeat(63)+'\n'},{REGAL_MONITOR_BUILD_SHA:'b'.repeat(39)},{REGAL_MONITOR_BOOT_ID:'c'.repeat(31)}])assert.equal(options({...env,...patch},conf),null);
  for(const patch of [{announce:true},{bind:'0.0.0.0'},{port:22105},{port:22006}])assert.equal(options(env,{...conf,...patch}),null);
});
test('actual bounded continuous observed zero is eligible only after 60 seconds; join/quit and gaps reset',async()=>{
  const f=fixture();assert.equal(f.status.snapshot().state,'starting');await f.tick();
  assert.equal(f.status.snapshot().emptyForMs,0);assert.equal(f.status.snapshot().state,'ready');
  for(let i=0;i<59;i++){f.advance(1000);await f.tick();}
  assert.equal(f.status.snapshot().emptyForMs,59000);f.advance(1000);await f.tick();assert.equal(f.status.snapshot().emptyForMs,60000);
  f.status.invalidate();assert.equal(f.status.snapshot().emptyForMs,null);
  f.advance(1000);await f.tick();assert.equal(f.status.snapshot().emptyForMs,0);
  f.mp.players.length=1;assert.equal(f.status.snapshot().emptyForMs,null);await f.tick();assert.equal(f.status.snapshot().players,1);
  f.mp.players.length=0;f.status.invalidate();await f.tick();assert.equal(f.status.snapshot().emptyForMs,0);
  f.advance(3000);assert.equal(f.status.snapshot().players,null);assert.equal(f.status.snapshot().emptyForMs,null);await f.tick();assert.equal(f.status.snapshot().emptyForMs,0);
});
test('unknown native count or DB health never claims zero interval/ready; exact protected HTTP DTO',async()=>{
  const f=fixture();await f.tick();f.mp.players.length='0';f.advance(1000);await f.tick();assert.equal(f.status.snapshot().players,null);assert.equal(f.status.snapshot().state,'degraded');
  f.mp.players.length=0;f.health(false);f.advance(1000);await f.tick();assert.equal(f.status.snapshot().dbHealthy,false);assert.equal(f.status.snapshot().emptyForMs,null);
  f.health(true);f.advance(1000);await f.tick();assert.equal(f.status.snapshot().state,'ready');assert.equal(f.status.snapshot().emptyForMs,0);
  function call(auth,method='GET',url='/regal-monitor/status'){
    const response={setHeader(){},end(data){this.data=data;}};
    handleStatus({method,url,headers:{authorization:auth}},response,f.profile,f.status);return response;
  }
  assert.equal(call(undefined).statusCode,401);assert.equal(call('Bearer '+'b'.repeat(64)).statusCode,401);
  assert.equal(call('Bearer '+env.REGAL_MONITOR_TOKEN,'POST').statusCode,404);
  const res=call('Bearer '+env.REGAL_MONITOR_TOKEN);assert.equal(res.statusCode,200);assert.deepEqual(JSON.parse(res.data),{version:1,profile:'regal-test',sha:env.REGAL_MONITOR_BUILD_SHA,bootId:env.REGAL_MONITOR_BOOT_ID,state:'ready',players:0,observedAt:1700000003000,emptyForMs:0,dbHealthy:true});
  assert.ok(!res.data.includes(env.REGAL_MONITOR_TOKEN));assert.ok(!res.data.includes('private'));
  f.status.markStopping();assert.equal(f.status.snapshot().state,'stopping');assert.equal(f.status.snapshot().emptyForMs,null);
});
test('hung DB probe expires to unknown without overlapping; stale result not accepted',async()=>{
  let t=0,pending,probes=0;const mp={players:{length:0}},profile=options(env,conf);
  const status=createStatus(mp,profile,{readDbHealth:()=>{probes++;return new Promise(r=>pending=r);},monotonic:()=>t,now:()=>100+t});
  const first=status.tick();t=2000;status.tick();assert.equal(probes,1);assert.equal(status.snapshot().dbHealthy,null);assert.notEqual(status.snapshot().state,'ready');
  pending(true);await first;assert.equal(status.snapshot().dbHealthy,null);
  t=2100;const second=status.tick();assert.equal(probes,2);pending(true);await second;assert.equal(status.snapshot().state,'ready');assert.equal(status.snapshot().emptyForMs,0);
});
test('actual isolated ephemeral loopback HTTP requires exact Bearer and does not serve other routes',async t=>{
  const http=require('node:http'),f=fixture();await f.tick();
  const server=http.createServer((req,res)=>handleStatus(req,res,f.profile,f.status));
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const port=server.address().port;
  const get=(path,auth)=>new Promise((resolve,reject)=>{
    const req=http.get({hostname:'127.0.0.1',port,path,headers:auth?{Authorization:auth}:{}},res=>{
      let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({code:res.statusCode,body,headers:res.headers}));
    });req.on('error',reject);
  });
  const denied=await get('/regal-monitor/status');assert.equal(denied.code,401);assert.equal(denied.body,'');
  const auth='Bearer '+env.REGAL_MONITOR_TOKEN;
  assert.equal((await get('/regal-monitor/status?x=1',auth)).code,404);
  const accepted=await get('/regal-monitor/status',auth);assert.equal(accepted.code,200);assert.equal(accepted.headers['cache-control'],'no-store');
  assert.equal(JSON.parse(accepted.body).players,0);assert.ok(!accepted.body.includes(env.REGAL_MONITOR_TOKEN));
});
test('explicit read-only count changes without lifecycle event or clock rollback cannot bridge empty interval',async()=>{
  const f=fixture();await f.tick();f.advance(1000);await f.tick();assert.equal(f.status.snapshot().emptyForMs,1000);
  f.mp.players.length=1;assert.equal(f.status.snapshot().emptyForMs,null);
  f.mp.players.length=0;await f.tick();assert.equal(f.status.snapshot().emptyForMs,0);
  f.advance(-100);assert.equal(f.status.snapshot().emptyForMs,null);
  await f.tick();assert.equal(f.status.snapshot().emptyForMs,0);
});

async function stopHttp(t,f){
  const http=require('node:http'),server=http.createServer((req,res)=>handleStatus(req,res,f.profile,f.status));
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const auth='Bearer '+env.REGAL_MONITOR_TOKEN;
  return (body,headers={},method='POST',path='/regal-monitor/stop',beforeEnd=()=>{})=>new Promise((resolve,reject)=>{
    const req=http.request({hostname:'127.0.0.1',port:server.address().port,method,path,
      headers:{Authorization:auth,'Content-Type':'application/json',...headers}},res=>{
      let data='';res.on('data',chunk=>data+=chunk);res.on('end',()=>resolve({code:res.statusCode,data}));
    });req.on('error',reject);req.flushHeaders();beforeEnd();req.end(body);
  });
}
const stopBody=(reason='update',patch={})=>JSON.stringify({sha:env.REGAL_MONITOR_BUILD_SHA,bootId:env.REGAL_MONITOR_BOOT_ID,reason,...patch});
test('guarded update requires exact authorized fresh 60-second empty state; one-shot stopping before callback',async t=>{
  let calls=0,seen;const f=fixture(true,terms=>{calls++;seen=terms;assert.equal(f.status.snapshot().state,'stopping');return true;});
  const send=await stopHttp(t,f);await f.tick();
  assert.equal((await send(stopBody(),{Authorization:'Bearer '+'b'.repeat(64)})).code,401);
  assert.equal((await send(stopBody(),{},'GET')).code,404);
  assert.equal((await send(stopBody('update',{pid:1}))).code,400);
  assert.equal((await send(stopBody().replace('{','{"sha":"'+env.REGAL_MONITOR_BUILD_SHA+'",'))).code,400);
  assert.equal((await send(stopBody(),{'Content-Type':'text/plain'})).code,400);
  assert.equal((await send(' '.repeat(300))).code,413);
  assert.equal((await send(stopBody('update',{bootId:'d'.repeat(32)}))).code,409);
  const refused=await send(stopBody());assert.equal(refused.code,409);assert.deepEqual(JSON.parse(refused.data),{version:1,accepted:false,sha:env.REGAL_MONITOR_BUILD_SHA,bootId:env.REGAL_MONITOR_BOOT_ID,state:'refused'});
  for(let i=0;i<60;i++){f.advance(1000);await f.tick();}
  assert.equal(f.status.snapshot().emptyForMs,60000);
  // A player can arrive during request body delivery; the final live recheck is mandatory.
  assert.equal((await send(stopBody(),{},'POST','/regal-monitor/stop',()=>{f.mp.players.length=1;})).code,409);
  assert.equal(calls,0);f.mp.players.length=0;f.status.invalidate();await f.tick();
  for(let i=0;i<60;i++){f.advance(1000);await f.tick();}
  const accepted=await send(stopBody());assert.equal(accepted.code,202);
  assert.deepEqual(JSON.parse(accepted.data),{version:1,accepted:true,sha:env.REGAL_MONITOR_BUILD_SHA,bootId:env.REGAL_MONITOR_BOOT_ID,state:'stopping'});
  assert.deepEqual(seen,JSON.parse(stopBody()));assert.ok(Object.isFrozen(seen));assert.equal(calls,1);
  assert.equal((await send(stopBody())).code,503);assert.equal(calls,1);
});
test('rollback allowed only fresh exact empty candidate; degraded DB may be allowed by trusted synchronous policy',async t=>{
  let calls=0;const f=fixture(true,terms=>{calls++;assert.equal(terms.reason,'rollback');return true;});const send=await stopHttp(t,f);
  f.health(false);await f.tick();assert.equal(f.status.snapshot().state,'degraded');
  f.advance(3000);assert.equal((await send(stopBody('rollback'))).code,409);
  f.mp.players.length=undefined;await f.tick();assert.equal((await send(stopBody('rollback'))).code,409);
  f.mp.players.length=1;await f.tick();assert.equal((await send(stopBody('rollback'))).code,409);
  f.mp.players.length=0;await f.tick();assert.equal((await send(stopBody('rollback'))).code,202);assert.equal(calls,1);
});
test('read-only default or missing callback cannot stop; ambiguous callback fails closed without replay',async t=>{
  let calls=0;const disabled=fixture(false,()=>{calls++;return true;}),none=fixture(true),ambiguous=fixture(true,()=>{calls++;return Promise.resolve(true);});
  for(const f of [disabled,none]){await f.tick();const send=await stopHttp(t,f);assert.equal((await send(stopBody('rollback'))).code,404);}
  await ambiguous.tick();const send=await stopHttp(t,ambiguous);assert.equal((await send(stopBody('rollback'))).code,503);
  assert.equal(ambiguous.status.snapshot().state,'stopping');assert.equal((await send(stopBody('rollback'))).code,503);assert.equal(calls,1);
});
test('managed stop without registered admission fence remains read-only',async t=>{
  let calls=0;const f=fixture(true,()=>{calls++;return true;},false);await f.tick();const send=await stopHttp(t,f);
  assert.equal((await send(stopBody('rollback'))).code,404);assert.equal(calls,0);
});
test('incoming connection resets empty even when pool stays zero; fence rejects new arrivals only after accepted stop',async t=>{
  const {createAdmissionFence}=require('../packages/rp/monitoring/status');
  let tNow=0,incoming,calls=0;const mp={players:{length:0},events:{add:(name,handler)=>{assert.equal(name,'incomingConnection');incoming=handler;}}};
  const fence=createAdmissionFence(mp),profile=options({...env,REGAL_MONITOR_STOP_ENABLED:'1'},conf);
  const status=createStatus(mp,profile,{admissionFence:fence,readDbHealth:()=>true,monotonic:()=>tNow,now:()=>1700000000000+tNow,
    requestStop:()=>{calls++;assert.equal(incoming('private','identity'),true);return true;}});
  const f={status,profile},send=await stopHttp(t,f);await status.tick();
  for(let i=0;i<60;i++){tNow+=1000;await status.tick();}
  assert.equal(status.snapshot().emptyForMs,60000);
  assert.equal(incoming('private','identity'),false);assert.equal(status.snapshot().emptyForMs,null);
  await status.tick();assert.equal(status.snapshot().emptyForMs,0);assert.equal((await send(stopBody())).code,409);
  for(let i=0;i<60;i++){tNow+=1000;await status.tick();}
  const accepted=await send(stopBody());assert.equal(accepted.code,202);assert.equal(calls,1);assert.equal(incoming('private','identity'),true);
  assert.ok(!accepted.data.includes('private'));assert.equal((await send(stopBody())).code,503);assert.equal(calls,1);
});
test('native arrival between preliminary and fenced final snapshot refuses and reopens without signaling',async t=>{
  const {createAdmissionFence}=require('../packages/rp/monitoring/status');
  let tNow=0,incoming,calls=0,reads=0,race=false;const mp={players:{get length(){if(race&&++reads===2)return 1;return 0;}},events:{add:(name,handler)=>{incoming=handler;}}};
  const profile=options({...env,REGAL_MONITOR_STOP_ENABLED:'1'},conf),fence=createAdmissionFence(mp);
  const status=createStatus(mp,profile,{admissionFence:fence,readDbHealth:()=>true,monotonic:()=>tNow,now:()=>1700000000000+tNow,requestStop:()=>{calls++;return true;}});
  await status.tick();for(let i=0;i<60;i++){tNow+=1000;await status.tick();}
  const send=await stopHttp(t,{profile,status});race=true;assert.equal((await send(stopBody())).code,409);assert.equal(calls,0);
  race=false;assert.equal(incoming('private'),false);await status.tick();assert.equal(status.snapshot().emptyForMs,0);
});
test('failed registration or a fence belonging to a different native host cannot enable stop',async t=>{
  assert.equal(createAdmissionFence({events:{add(){throw Error('unavailable');}}}),null);
  assert.equal(createAdmissionFence({events:{add(){return false;}}}),null);
  let calls=0;const mp={players:{length:0},events:{add(){}}},other={players:{length:0},events:{add(){}}};
  const profile=options({...env,REGAL_MONITOR_STOP_ENABLED:'1'},conf);
  const status=createStatus(mp,profile,{readDbHealth:()=>true,monotonic:()=>0,now:()=>100,admissionFence:createAdmissionFence(other),requestStop:()=>{calls++;return true;}});
  await status.tick();const send=await stopHttp(t,{profile,status});assert.equal((await send(stopBody('rollback'))).code,404);assert.equal(calls,0);
});
