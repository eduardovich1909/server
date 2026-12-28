'use strict';
// Closed prompt observer. The wire is a short-lived display observation,
// never an admission key, payment entitlement or selected identity proof.
const {testConfig}=require('../characters/domain');
const {normalizeFleecaLocations,createFleecaAccess}=require('./fleeca-access');
const EVENT='regal:fleeca:availability',TTL_MS=1500,HEARTBEAT_MS=500,MAX_ACTIVE=64;
const installed=new WeakSet(),history=new WeakMap();
const object=v=>v!==null&&typeof v==='object',pool=v=>v&&typeof v.at==='function'&&typeof v.exists==='function';
function install(mp,o={}){
 const {env,config,getSelectedIdentity,getBranchNpc,readGameTime,now}=o,events=mp?.events;
 const locations=normalizeFleecaLocations(o.locations);
 if(env?.REGAL_FLEECA_READ_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||
  o.nativeReadAccepted!==true||!locations||!events||typeof events.add!=='function'||typeof events.remove!=='function'||installed.has(events)||
  !pool(mp.players)||!pool(mp.peds)||[getSelectedIdentity,getBranchNpc,readGameTime,now].some(f=>typeof f!=='function'))return null;
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);}catch(_){return null;}
 let active=true;
 const live=new Map(),refreshing=new WeakSet(),dead=new WeakSet(),transition=new WeakSet(),retired=new WeakSet();
 let counters=history.get(events);if(!counters){counters=new WeakMap();history.set(events,counters);}
 function native(p){
  try{return object(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.players.at(p.id)===p&&mp.players.exists(p)===true;}catch(_){return false;}
 }
 function identity(p){
  try{return active&&native(p)&&!dead.has(p)&&!transition.has(p)&&!retired.has(p)&&Number.isFinite(p.health)&&p.health>0&&!p.vehicle?
   getSelectedIdentity(p):null;}catch(_){return null;}
 }
 function npc(site){
  try{const p=getBranchNpc(site);return object(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.peds.at(p.id)===p&&mp.peds.exists(p)===true?
   {entity:p,position:p.position,dimension:p.dimension}:null;}catch(_){return null;}
 }
 const gate=createFleecaAccess({locations,getSelectedIdentity:identity,readGameTime,readBranchNpc:npc});
 function counter(p){
  let s=counters.get(p);if(!s){s={generation:0,sequence:0,lastTime:-1,lastRefresh:-1};counters.set(p,s);}return s;
 }
 function emit(p,s,generation,available){
  if(!native(p)||s.sequence>=Number.MAX_SAFE_INTEGER)return false;
  const payload={version:1,available,generation,sequence:++s.sequence,ttlMs:available?TTL_MS:0};
  try{p.call(EVENT,[JSON.stringify(payload)]);return true;}catch(_){return false;}
 }
 function revoke(p,expected){
  if(live.get(p)!==expected||!expected)return false;
  live.delete(p);gate.invalidate(p);
  emit(p,counter(p),expected.generation,false);return true;
 }
 function sample(p,...extra){
  if(extra.length||!active||!object(p))return false;
  let old=live.get(p);
  if(!native(p)||retired.has(p)){if(old)revoke(p,old);return false;}
  const s=counter(p);let t;try{t=now();}catch(_){}
  if(!Number.isSafeInteger(t)||t<0||t<s.lastTime){if(old)revoke(p,old);return false;}
  s.lastTime=t;
  const site=gate.available(p);
  if(old&&(!site||site.kind!=='branch'||site.status!=='available'||!old.bound.current()||t-old.sentAt>=TTL_MS)){
   revoke(p,old);old=null;
  }
  if(!site||site.kind!=='branch'||site.status!=='available')return false;
  if(old){
   if(t-old.sentAt<HEARTBEAT_MS)return true;
   if(!emit(p,s,old.generation,true)){revoke(p,old);return false;}
   old.sentAt=t;return true;
  }
  if(live.size>=MAX_ACTIVE||s.generation>=Number.MAX_SAFE_INTEGER||s.sequence>=Number.MAX_SAFE_INTEGER-1)return false;
  const bound=gate.bind(p,site.siteId,'account-access');
  if(!bound||!bound.current())return false;
  const entry={bound,generation:++s.generation,sentAt:t};live.set(p,entry);
  if(!emit(p,s,entry.generation,true)){revoke(p,entry);return false;}
  return true;
 }
 function retireCurrent(p){return revoke(p,live.get(p));}
 function invalidate(p,generation,...extra){
  const entry=live.get(p);return !extra.length&&!!entry&&entry.generation===generation&&revoke(p,entry);
 }
 // Untrusted generation is only a request to resample an EXISTING
 // current positive observation. No admission, SQL, price or new action.
 function refresh(p,generation,...extra){
  if(extra.length||!active||!object(p)||!Number.isSafeInteger(generation)||generation<1||refreshing.has(p))return false;
  const entry=live.get(p);if(!entry||entry.generation!==generation)return false;
  refreshing.add(p);
  try{
   const s=counter(p),t=now();
   if(!native(p)||!Number.isSafeInteger(t)||t<0||t<s.lastTime||t-entry.sentAt>=TTL_MS||!entry.bound.current()){
    revoke(p,entry);return false;
   }
   if(s.lastRefresh!==-1&&t-s.lastRefresh<1000||live.get(p)!==entry)return false;
   s.lastTime=t;s.lastRefresh=t;
   return revoke(p,entry)&&sample(p);
  }catch(_){revoke(p,entry);return false;}finally{refreshing.delete(p);}
 }
 function pulse(){if(active)for(const p of [...live.keys()])sample(p);}
 function transitionStart(p){if(object(p)){transition.add(p);retireCurrent(p);}}
 function transitionEnd(p){if(object(p)){transition.delete(p);retireCurrent(p);}}
 const handlers=[['playerStartEnterVehicle',transitionStart],['playerStartExitVehicle',transitionStart],
  ['playerEnterVehicle',transitionEnd],['playerExitVehicle',transitionEnd],
  ['playerDeath',p=>{if(object(p)){dead.add(p);retireCurrent(p);}}],
  ['playerSpawn',p=>{if(object(p)){dead.delete(p);transition.delete(p);retireCurrent(p);}}],
  ['playerQuit',p=>{if(object(p)){retired.add(p);retireCurrent(p);}}]],registered=[];
 function dispose(){
  if(!active)return;active=false;for(const [p,s] of live)revoke(p,s);
  for(const [n,f] of registered)try{events.remove(n,f);}catch(_){}
  installed.delete(events);
 }
 installed.add(events);
 try{for(const [n,f] of handlers){registered.push([n,f]);events.add(n,f);}}catch(_){dispose();return null;}
 return Object.freeze({sample,pulse,invalidate,refresh,dispose});
}
module.exports={install,EVENT,TTL_MS};
