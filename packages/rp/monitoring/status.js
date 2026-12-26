'use strict';
// Private ordinary test-runtime monitoring. Read-only by default; optional
// exact guarded cooperative stop for a trusted supervisor. No player
// enumeration, arbitrary command/PID, native gameplay acceptance or public route.
const {timingSafeEqual}=require('crypto');
const {testConfig}=require('../characters/domain');
const PORT=22007,INTERVAL=1000,MAX_GAP=2500,PROBE_DEADLINE=1500,DB_FRESH=2500;
const profiles=new WeakMap(),statuses=new WeakMap(),stopHandlers=new WeakMap(),fences=new WeakMap();
const hex=(v,lengths)=>typeof v==='string'&&lengths.includes(v.length)&&!/[^a-f0-9]/.test(v);
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function options(env,config){
  if(env?.REGAL_MONITOR_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||!config||config.port!==22005)return null;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);}catch(_){return null;}
  const token=env.REGAL_MONITOR_TOKEN,sha=env.REGAL_MONITOR_BUILD_SHA,bootId=env.REGAL_MONITOR_BOOT_ID;
  if(!hex(token,[64])||!hex(sha,[40,64])||!hex(bootId,[32]))return null;
  const profile=Object.freeze({});profiles.set(profile,{token:Buffer.from(token,'hex'),sha,bootId,stopEnabled:env.REGAL_MONITOR_STOP_ENABLED==='1'});return profile;
}
// Official RAGE pre-resource admission event. Returning true cancels incoming
// connection per https://wiki.rage.mp/wiki/IncomingConnection. Identity
// arguments are intentionally not read, retained or logged. Registration
// is not a claim that the running native build has been accepted.
function createAdmissionFence(mp){
  if(typeof mp?.events?.add!=='function')return null;
  const capability=Object.freeze({}),control={mp,closed:false,invalidate:null};
  try{
    const registered=mp.events.add('incomingConnection',()=>{
      if(control.closed)return true;
      if(control.invalidate)control.invalidate();
      return false;
    });
    if(registered===false)return null;
  }catch(_){return null;}
  fences.set(capability,control);return capability;
}
function createStatus(mp,profile,{readDbHealth,monotonic=clock,now=Date.now,requestStop,admissionFence}={}){
  const metadata=profiles.get(profile);
  if(!metadata||[readDbHealth,monotonic,now].some(f=>typeof f!=='function'))throw TypeError('Invalid monitoring profile');
  let players=null,lastSample=null,emptySince=null,dbHealthy=null,dbAt=null,pending=null,lastTime=null,started=false,stopping=false,failed=false;
  const resetEmpty=()=>{emptySince=null;};
  function invalidate(){players=null;lastSample=null;resetEmpty();}
  function resetDb(){dbHealthy=null;dbAt=null;resetEmpty();}
  function time(){
    let t;try{t=monotonic();}catch(_){}
    if(!Number.isSafeInteger(t)||t<0||lastTime!==null&&t<lastTime){
      invalidate();resetDb();failed=true;if(pending)pending.invalid=true;lastTime=null;return null;
    }
    lastTime=t;return t;
  }
  // RAGE server Pool::length is read-only total connected player count:
  // https://wiki.rage.mp/wiki/Pool%3A%3Alength. Never use a fallback count.
  function count(){try{const n=mp.players.length;return Number.isSafeInteger(n)&&n>=0?n:null;}catch(_){return null;}}
  function freshDb(t){
    if(t===null||dbAt===null||t-dbAt>DB_FRESH||pending&&(pending.invalid||t-pending.start>=PROBE_DEADLINE)){
      if(pending&&t!==null&&t-pending.start>=PROBE_DEADLINE){pending.invalid=true;failed=true;}
      resetDb();
    }
    return dbHealthy;
  }
  function samplePlayers(t){
    if(lastSample===null||t-lastSample>MAX_GAP){resetEmpty();if(lastSample!==null)failed=true;}
    const n=count();players=n;lastSample=t;
    if(n!==0){resetEmpty();if(n===null)failed=true;}
    else if(dbHealthy===true&&emptySince===null)emptySince=t;
  }
  function tick(){
    if(stopping)return Promise.resolve();
    const t=time();if(t===null)return Promise.resolve();
    started=true;freshDb(t);samplePlayers(t);
    // A hung or timed-out probe is not replaced until it actually settles.
    if(pending)return pending.promise;
    const attempt={start:t,invalid:false,promise:null};pending=attempt;
    let value;try{value=readDbHealth();}catch(_){value=null;}
    const settle=v=>{
      const end=time();
      if(pending!==attempt)return;
      pending=null;
      if(stopping||attempt.invalid||end===null||end-attempt.start>=PROBE_DEADLINE){
        resetDb();failed=true;return;
      }
      const before=dbHealthy;
      dbHealthy=typeof v==='boolean'?v:null;dbAt=end;
      if(dbHealthy!==true){resetEmpty();failed=true;}
      else if(before!==true&&players===0&&lastSample!==null&&end-lastSample<=MAX_GAP){emptySince=end;}
    };
    attempt.promise=Promise.resolve(value).then(settle,()=>settle(null));return attempt.promise;
  }
  function snapshot(){
    const t=time();
    if(t===null||lastSample===null||t-lastSample>MAX_GAP){if(lastSample!==null)failed=true;invalidate();}
    else if(count()!==players){invalidate();failed=true;}
    const db=freshDb(t);
    let observedAt;try{observedAt=now();}catch(_){}
    if(!Number.isSafeInteger(observedAt)||observedAt<0)return null;
    const ready=!stopping&&t!==null&&players!==null&&db===true;
    const state=stopping?'stopping':ready?'ready':!started||!failed&&pending&&dbAt===null?'starting':'degraded';
    return {version:1,profile:'regal-test',sha:metadata.sha,bootId:metadata.bootId,state,players,observedAt,
      emptyForMs:ready&&players===0&&emptySince!==null?t-emptySince:null,dbHealthy:db};
  }
  function markStopping(){stopping=true;resetEmpty();}
  const status=Object.freeze({tick,snapshot,invalidate,markStopping});statuses.set(status,profile);
  const fence=fences.get(admissionFence);
  // One controller may bind the registered fence. Missing/wrong capability
  // leaves the ordinary status service read-only even with a stop callback.
  if(metadata.stopEnabled&&typeof requestStop==='function'&&fence&&fence.mp===mp&&fence.invalidate===null){
    fence.invalidate=invalidate;
    stopHandlers.set(status,terms=>{
    if(stopping)return 'unknown';
    if(terms.sha!==metadata.sha||terms.bootId!==metadata.bootId)return 'refused';
    function eligible(current){
      if(!current||current.players!==0||!['ready','degraded'].includes(current.state))return false;
      return terms.reason!=='update'||current.state==='ready'&&current.dbHealthy===true&&current.emptyForMs!==null&&current.emptyForMs>=60000;
    }
    if(!eligible(snapshot()))return 'refused';
    // Fence new arrivals before the final same-turn live pool/continuity
    // check and owned process signal. Reject only incoming connections;
    // never kick an existing player. A pre-fence arrival still invalidates
    // continuity via the registered event, even before joining the pool.
    fence.closed=true;
    if(!eligible(snapshot())){fence.closed=false;return 'refused';}
    // Rollback candidate ownership is a trusted supervisor policy, not a
    // public request assertion. The callback alone may signal its own process
    // using the documented graceful termination path (no SIGKILL):
    // https://wiki.rage.mp/wiki/Getting_Started_with_Server#Stopping_the_server
    markStopping();
    try{
      const result=requestStop(Object.freeze({...terms}));
      if(result===true)return 'accepted';
      if(result instanceof Promise)result.catch(()=>{});
    }catch(_){}
    // Even false/throw/void/async may mean the signal was already dispatched.
    // Never clear stopping or automatically retry.
    return 'unknown';
    });
  }
  return status;
}
function authorize(request,profile){
  const meta=profiles.get(profile);if(!meta)return false;
  const auth=request?.headers?.authorization;
  if(typeof auth!=='string'||!auth.startsWith('Bearer ')||!hex(auth.slice(7),[64]))return false;
  return timingSafeEqual(meta.token,Buffer.from(auth.slice(7),'hex'));
}
const MAX_STOP_BODY=256;
function stopRequest(request,response,stop){
  const type=request.headers?.['content-type'];
  if(typeof type!=='string'||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(type)){response.statusCode=400;return response.end();}
  let bytes=0,done=false;const chunks=[];
  const finish=(code,body)=>{
    if(done)return;done=true;response.statusCode=code;
    if(body){response.setHeader('Content-Type','application/json; charset=utf-8');response.end(JSON.stringify(body));}
    else response.end();
  };
  request.on('aborted',()=>{done=true;});request.on('error',()=>{done=true;});
  request.on('data',chunk=>{
    if(done)return;
    if(!Buffer.isBuffer(chunk))return finish(400);
    bytes+=chunk.length;if(bytes>MAX_STOP_BODY)return finish(413);chunks.push(chunk);
  });
  request.on('end',()=>{
    if(done||request.complete===false||response.destroyed)return;
    const raw=Buffer.concat(chunks).toString('utf8');let v;
    try{v=JSON.parse(raw);}catch(_){return finish(400);}
    // All valid terms are plain ASCII. Reject escaped/duplicate keys rather
    // than silently allowing JSON.parse to pick a conflicting last value.
    if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==3||raw.includes('\\')||
      (raw.match(/"(?:sha|bootId|reason)"\s*:/g)||[]).length!==3||
      !hex(v.sha,[40,64])||!hex(v.bootId,[32])||!['update','rollback'].includes(v.reason))return finish(400);
    const terms={sha:v.sha,bootId:v.bootId,reason:v.reason},result=stop(terms);
    if(result==='accepted')return finish(202,{version:1,accepted:true,sha:v.sha,bootId:v.bootId,state:'stopping'});
    if(result==='refused')return finish(409,{version:1,accepted:false,sha:v.sha,bootId:v.bootId,state:'refused'});
    return finish(503);
  });
}
function handleStatus(request,response,profile,status){
  response.setHeader('Cache-Control','no-store');
  response.setHeader('X-Content-Type-Options','nosniff');
  if(!authorize(request,profile)){response.statusCode=401;return response.end();}
  if(statuses.get(status)!==profile){response.statusCode=404;return response.end();}
  if(request.method==='POST'&&request.url==='/regal-monitor/stop'&&stopHandlers.has(status))return stopRequest(request,response,stopHandlers.get(status));
  if(request.method!=='GET'||request.url!=='/regal-monitor/status'){response.statusCode=404;return response.end();}
  const body=status.snapshot();if(!body){response.statusCode=503;return response.end();}
  response.statusCode=200;response.setHeader('Content-Type','application/json; charset=utf-8');return response.end(JSON.stringify(body));
}
function startMonitoring(mp,profile,settings){
  if(!profiles.has(profile)||typeof mp?.events?.add!=='function')return null;
  const meta=profiles.get(profile);
  const admissionFence=meta.stopEnabled&&typeof settings?.requestStop==='function'?createAdmissionFence(mp):null;
  const status=createStatus(mp,profile,{...settings,admissionFence});
  // Only a real fresh sample starts another empty interval after either event.
  for(const name of ['playerJoin','playerQuit'])mp.events.add(name,status.invalidate);
  const server=require('http').createServer({maxHeaderSize:4096},(req,res)=>handleStatus(req,res,profile,status));
  server.maxConnections=8;server.setTimeout(3000,socket=>socket.destroy());
  let timer=null,closed=false;
  function close(){if(closed)return;closed=true;status.markStopping();if(timer!==null)clearInterval(timer);try{server.close();}catch(_){}}
  server.on('error',close);
  server.listen(PORT,'127.0.0.1',()=>{if(closed)return;void status.tick();timer=setInterval(()=>{void status.tick();},INTERVAL);timer.unref();});
  server.unref();return Object.freeze({status,close});
}
module.exports={options,createStatus,createAdmissionFence,handleStatus,startMonitoring};
