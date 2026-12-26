'use strict';
// Read-only observations from one authenticated actor in the isolated QA profile.
const {testConfig}=require('../characters/domain');
const {QA_PORT}=require('../characters/qa-profile');
const MARKER_PORT=22107;
const REQUEST_ID=/^[A-Za-z0-9_-]{1,48}$/;
const ACCOUNT_IDS=/^[1-9][0-9]{0,9}(,[1-9][0-9]{0,9}){0,7}$/;
const SCENARIO='selected-actor';
// Only real isolated options results can carry the private wrapper metadata.
const builds=new WeakMap(),statusFactories=new WeakSet();
const hex=(value,lengths)=>typeof value==='string'&&lengths.includes(value.length)&&!/[^a-f0-9]/.test(value);

function options(env,config) {
  if(env.REGAL_QA_DIAGNOSTICS_ENABLED!=='1' || env.REGAL_AUTH_ENABLED!=='1' ||
     env.REGAL_TEST_DATABASE_URL || !env.REGAL_QA_DATABASE_URL)return null;
  try {testConfig(env.REGAL_QA_DATABASE_URL,config,true);} catch (_) {return null;}
  const configured=env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;
  if(typeof configured!=='string' || !ACCOUNT_IDS.test(configured))return null;
  const profile={owners:new Set(configured.split(',').map(id=>'account:'+id))};
  const buildSha=env.REGAL_QA_BUILD_SHA,resourceDigest=env.REGAL_QA_RESOURCE_DIGEST,bootId=env.REGAL_QA_BOOT_ID;
  if(hex(buildSha,[40,64])&&hex(resourceDigest,[64])&&hex(bootId,[32]))builds.set(profile,Object.freeze({buildSha,resourceDigest,bootId}));
  return profile;
}

function parse(args) {
  if(args.length!==1 || typeof args[0]!=='string' || args[0].length>256)return null;
  let p;
  try {p=JSON.parse(args[0]);} catch (_) {return null;}
  if(!p || Array.isArray(p) || typeof p!=='object' || Object.keys(p).length!==3 ||
    p.version!==1 || p.scenario!==SCENARIO || typeof p.requestId!=='string' || !REQUEST_ID.test(p.requestId))return null;
  return p.requestId;
}

function check(id,read,valid) {
  try {
    const value=read();
    return {id,status:value===undefined || value===null?'unavailable':valid(value)?'pass':'fail'};
  } catch (_) {return {id,status:'unavailable'};}
}

const PRIVATE_RUN=/^[a-f0-9]{32}$/;
function createReports(now=Date.now) {
  const entries=new Map();
  const max=32, ttl=10*60*1000;
  function sweep(){
    const t=now();
    for(const [id,item] of entries)if(t>=item.until)entries.delete(id);
  }
  return {
    add(report){
      if(!PRIVATE_RUN.test(report.requestId))return false;
      sweep();
      // A repeated trigger cannot overwrite a result already attached to this run.
      if(entries.has(report.requestId))return false;
      if(entries.size>=max)entries.delete(entries.keys().next().value);
      entries.set(report.requestId,{report,until:now()+ttl});
      return true;
    },
    get(id){sweep();return entries.get(id)?.report;}
  };
}
function install(mp,{owners,getContext,now=Date.now,reports}) {
  const last=new WeakMap();
  function observe(player,requestId){
    if(!requestId)return false;
    const context=getContext(player);
    if(!context || !context.characterId || !owners.has(context.owner))return false;
    const time=now();
    if(last.has(player) && time-last.get(player)<1500)return false;
    last.set(player,time);
    const checks=[
      check('world-dimension',()=>player.dimension,value=>value===0),
      check('position-readable',()=>player.position,value=>[value.x,value.y,value.z].every(Number.isFinite)),
      check('health-readable',()=>player.health,value=>Number.isFinite(value)&&value>0&&value<=100)
    ];
    const status=checks.some(x=>x.status==='fail')?'fail':checks.some(x=>x.status==='unavailable')?'unavailable':'pass';
    const report={version:1,requestId,scenario:SCENARIO,source:'rage-server',status,checks};
    const stored=reports?reports.add(report):false;
    try {player.call('regal:qa:report',[JSON.stringify(report)]);} catch (_) { /* Actor disconnected. */ }
    return stored;
  }
  mp.events.add('regal:qa:run',(player,...args)=>observe(player,parse(args)));
  if(reports && typeof mp.events.addCommand==='function')mp.events.addCommand('regalqa',(player,text)=>{
    if(typeof text!=='string' || text.length>40 || !PRIVATE_RUN.test(text.trim()))return;
    if(observe(player,text.trim())){
      try {player.outputChatBox('Regal QA: наблюдение готово. Отчёт доступен в лаунчере.');} catch (_) {}
    }
  });
  // This scenario completes synchronously. No queued run or persistent state to cancel.
}

// Same loopback HTTP listener as v1. Wrapper-reported build identity is not
// independent executable attestation or proof the client can enter the game.
// RAGE documents the read-only count: https://wiki.rage.mp/wiki/Pool%3A%3Alength
function createMarkerStatus(mp,profile,now=Date.now) {
  const build=builds.get(profile);
  if(!build||typeof now!=='function')return null;
  const status=()=>{
    let playerCount=null,observedAt;
    try {const n=mp.players.length;if(Number.isSafeInteger(n)&&n>=0)playerCount=n;}catch(_){}
    try {observedAt=now();if(!Number.isSafeInteger(observedAt)||observedAt<0)return null;}catch(_){return null;}
    return {protocol:'regal-qa-v2',profile:'isolated-qa',state:'diagnostics-ready',source:'wrapper-reported',
      gamePort:QA_PORT,resourcePort:QA_PORT+1,...build,observedAt,playerCount};
  };
  statusFactories.add(status);
  return status;
}

function handleMarker(request,response,reports,status) {
  response.setHeader('Cache-Control','no-store');
  response.setHeader('X-Content-Type-Options','nosniff');
  function send(value){
    response.statusCode=200;
    response.setHeader('Content-Type','application/json; charset=utf-8');
    return response.end(JSON.stringify(value));
  }
  if(request.method==='GET'){
    if(request.url==='/regal-qa/marker'){
      return send({protocol:'regal-qa-v1',profile:'isolated-qa',gamePort:QA_PORT,resourcePort:QA_PORT+1,enabled:true});
    }
    if(request.url==='/regal-qa/marker-v2'&&statusFactories.has(status)){
      const observed=status();if(observed)return send(observed);
    }
    const match=/^\/regal-qa\/result\/([a-f0-9]{32})$/.exec(request.url);
    const report=match && reports?.get(match[1]);
    if(report)return send(report);
  }
  response.statusCode=404;
  return response.end();
}

function marker(reports,status) {
  const server=require('http').createServer((req,res)=>handleMarker(req,res,reports,status));
  server.maxConnections=8;
  server.setTimeout(3000,socket=>socket.destroy());
  server.on('error',()=>console.error('[Regal QA] Локальный маркер недоступен.'));
  server.listen(MARKER_PORT,'127.0.0.1');
  server.unref();
}
module.exports={options,install,handleMarker,marker,createReports,createMarkerStatus};
