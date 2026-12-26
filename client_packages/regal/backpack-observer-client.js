'use strict';
// Closed passive observer core. Nothing installs it in the gameplay bundle.
// Never imports the server publisher (crypto/DB), sends a remote, or writes
// player clothing. Each prop is a client-local cosmetic object only.
const {createBackpackProp}=require('./backpack-prop-client');
const {isLocalPlayerAlive}=require('./phone/native-client');
const KEY='regal:backpack:observer',TTL=10000,MAX_STREAM=256,MAX_GENERATIONS=32;
const installed=new WeakSet();
const hash=n=>Number.isInteger(n)&&n>=-2147483648&&n<=4294967295?n>>>0:null;
const sameLocal=(a,b)=>!!a&&!!b&&a.selection===b.selection&&a.p===b.p&&a.handle===b.handle&&a.dimension===b.dimension;
const sameActor=(a,b)=>!!a&&!!b&&a.p===b.p&&a.id===b.id&&a.handle===b.handle&&a.model===b.model&&a.dimension===b.dimension;
function decode(raw){
 try{
  if(typeof raw!=='string'||raw.length>160)return null;
  const d=JSON.parse(raw);
  return d&&Object.keys(d).sort().join(',')==='generation,heartbeat,ttlMs,version'&&d.version===1&&
   typeof d.generation==='string'&&/^[0-9a-f]{32}$/.test(d.generation)&&Number.isSafeInteger(d.heartbeat)&&d.heartbeat>0&&
   d.ttlMs===TTL?d:null;
 }catch(_){return null;}
}
function createBackpackObserverClient(mp,{getSelection,now=()=>typeof performance!=='undefined'?Math.floor(performance.now()):Date.now(),limit=32}={}){
 if(typeof getSelection!=='function'||typeof now!=='function'||!Number.isInteger(limit)||limit<1||limit>64||
   typeof mp?.players?.forEachInStreamRange!=='function'||typeof mp.players.exists!=='function'||typeof mp.players.at!=='function')
  throw TypeError('Invalid backpack observer client');
 const entries=new Map(),history=new WeakMap(),out=new WeakSet();
 let localScope=null,members=new Set(),last=-Infinity,retiredSelection=null;
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-TTL)return null;last=t;return t;}catch(_){return null;}}
 function local(){
  try{
   const p=mp.players.local,selection=getSelection(),handle=p?.handle,dimension=p?.dimension;
   return selection&&selection!==retiredSelection&&typeof selection==='object'&&isLocalPlayerAlive(p)&&Number.isSafeInteger(handle)&&handle>0&&
    Number.isSafeInteger(dimension)&&dimension>=0?{p,selection,handle,dimension}:null;
  }catch(_){return null;}
 }
 function exact(p){
  try{
   if(!p||p===mp.players.local||p.type!=='player'||!Number.isSafeInteger(p.id)||p.id<0||mp.players.at(p.id)!==p)return false;
   let exists=false;try{exists=mp.players.exists(p)===true;}catch(_){}
   return (exists||mp.players.exists(p.id)===true)&&mp.players.at(p.id)===p;
  }catch(_){return false;}
 }
 function proof(p){
  try{
   if(!sameLocal(localScope,local())||!members.has(p)||out.has(p)||!exact(p)||!isLocalPlayerAlive(p))return null;
   const a={p,id:p.id,handle:p.handle,model:hash(p.model),dimension:p.dimension};
   if(!Number.isSafeInteger(a.handle)||a.handle<=0||a.model===null||a.model===0||a.model!==hash(mp.game.joaat('mp_m_freemode_01'))||
      a.dimension!==localScope.dimension||p.getDrawableVariation(5)!==0||
      ![p.position.x,p.position.y,p.position.z].every(Number.isFinite)||!exact(p))return null;
   return a;
  }catch(_){return null;}
 }
 function read(p){try{return p.getVariable(KEY);}catch(_){return null;}}
 function retire(h){
  // No eviction: generations have random identities, not a trustworthy
  // cross-generation sequence. Saturation permanently quarantines this
  // exact native wrapper (including a recycled numeric ID).
  if(!h.retired.has(h.generation)&&h.retired.size<MAX_GENERATIONS)h.retired.add(h.generation);
  if(h.retired.size>=MAX_GENERATIONS)h.quarantined=true;
 }
 function clear(p,e,advance=false){
  const h=history.get(p);if(h&&advance)h.needAdvance=true;
  e.state=null;
  if(e.prop){e.prop.authorize(false);if(!e.prop.isIdle())return false;}
  if(entries.get(p)===e)entries.delete(p);
  return true;
 }
 function reset(){
  localScope=null;members=new Set();
  for(const [p,e] of entries)clear(p,e);
 }
 function retireSelection(){
  try{retiredSelection=getSelection()||localScope?.selection||retiredSelection;}catch(_){retiredSelection=localScope?.selection||retiredSelection;}
  reset();
 }
 function sample(){
  const t=time(),next=local();
  if(t===null||!next){reset();return null;}
  if(!sameLocal(localScope,next)){reset();localScope=next;}
  const seen=new Set();
  try{mp.players.forEachInStreamRange(p=>{if(seen.size<MAX_STREAM&&p&&p!==next.p&&!out.has(p)&&exact(p))seen.add(p);});}
  catch(_){reset();return null;}
  if(!sameLocal(next,local())){reset();return null;}
  members=seen;return t;
 }
 function activeActor(p,e){
  const t=time(),state=e.state;
  if(t===null||entries.get(p)!==e||!state?.active||t>=state.until||history.get(p)?.quarantined)return null;
  const a=proof(p),d=decode(read(p));
  return sameActor(a,state.actor)&&d?.generation===state.generation&&d.heartbeat>=state.heartbeat?a:null;
 }
 function make(p,a,state){
  // Bound total ownership, including actors whose previous object could not
  // be removed. A recycled numeric player ID is never a second owner.
  if(entries.size>=limit)return null;
  for(const [other,record] of entries)if(other!==p&&record.id===a.id)return null;
  const e={id:a.id,state,prop:null};
  entries.set(p,e);
  return e;
 }
 function renew(p,e,t,d,a,h){
  e.state={actor:a,generation:d.generation,heartbeat:d.heartbeat,until:t+TTL,active:true};
  h.high=d.heartbeat;h.needAdvance=false;
  if(!e.prop){
   e.prop=createBackpackProp(mp,{now,actor:()=>activeActor(p,e),
     allowActor:a=>a.p!==mp.players.local&&sameActor(a,activeActor(p,e))});
   e.prop.authorize(true);
  }else e.prop.pulse();
 }
 function process(p,t){
  let e=entries.get(p);
  if(e&&!e.state){if(!clear(p,e))return;e=null;}
  const a=proof(p);
  if(!a){if(e)clear(p,e);return;}
  const raw=read(p),d=decode(raw);let h=history.get(p);
  if(h?.quarantined){if(e)clear(p,e,true);return;}
  if(!d){
   if(h){
    if(raw===''){retire(h);h.needAdvance=true;}
    else h.needAdvance=true;
   }
   if(e)clear(p,e,true);return;
  }
  if(h&&h.nativeId!==a.id){
   retire(h);
   if(e&&!clear(p,e,true))return;e=null;
   if(h.quarantined)return;
  }
  if(h?.retired.has(d.generation)){
   if(e?.state?.active)clear(p,e,true);return;
  }
  if(!h||h.generation!==d.generation){
   if(h)retire(h);
   if(e&&!clear(p,e))return;e=null;
   if(h?.quarantined)return;
   const retired=h?.retired||new Set();
   h={generation:d.generation,nativeId:a.id,high:0,retired,needAdvance:false,quarantined:false};history.set(p,h);
  }
  if(e&&(!sameActor(a,e.state.actor)||t>=e.state.until)){
   const expiry=t>=e.state.until;
   if(!clear(p,e,expiry))return;e=null;
  }
  if(d.heartbeat<h.high){
   if(e)clear(p,e,true);else h.needAdvance=true;
   return;
  }
  if(!e){
   // A late-joining observer may see an uncleared stale variable. Treat the
   // initial value as a baseline, never as authority to attach an object.
   if(h.needAdvance&&d.heartbeat<=h.high)return;
   const state={actor:a,generation:d.generation,heartbeat:d.heartbeat,until:t+TTL,active:false};
   e=make(p,a,state);if(!e)return;
   h.high=d.heartbeat;h.needAdvance=false;return;
  }
  if(d.heartbeat===e.state.heartbeat){if(e.state.active)e.prop?.pulse();return;}
  if(d.heartbeat>e.state.heartbeat)renew(p,e,t,d,a,h);
 }
 function pulse(){
  const t=sample();if(t===null)return;
  // Retry only cleanup of exact owned objects; no new prop while quarantined.
  for(const [p,e] of entries)if(!members.has(p)||!e.state)clear(p,e);
  for(const p of members)process(p,t);
 }
 function streamIn(p){if(p&&typeof p==='object')out.delete(p);dataChanged(p);}
 function streamOut(p){
  if(!p||typeof p!=='object')return;
  out.add(p);members.delete(p);
  const e=entries.get(p);if(e)clear(p,e);
 }
 function dataChanged(p){const t=sample();if(t!==null&&p&&typeof p==='object')process(p,t);}
 return Object.freeze({pulse,streamIn,streamOut,dataChanged,reset,retireSelection});
}
// Explicit future host adapter. No global registration until called; the
// host must supply a genuine selected-generation getter and bounded timer.
function install(mp,{getSelection,now,limit,schedule=setInterval}={}){
 if(typeof mp?.events?.add!=='function'||typeof mp.events.addDataHandler!=='function'||typeof schedule!=='function'||installed.has(mp))
  throw TypeError('Invalid backpack observer events');
 const core=createBackpackObserverClient(mp,{getSelection,now,limit});
 // Partial installation stays inert and cannot be retried over surviving
 // native handlers. Only one observer attachment owner per client runtime.
 installed.add(mp);let active=false;
 const whenReady=fn=>(...args)=>{if(active)fn(...args);};
 mp.events.addDataHandler(KEY,whenReady(p=>core.dataChanged(p)));
 mp.events.add('entityStreamIn',whenReady(core.streamIn));
 mp.events.add('entityStreamOut',whenReady(core.streamOut));
 for(const n of ['regal:auth:open','regal:characters:open'])mp.events.add(n,whenReady(core.retireSelection));
 mp.events.add('playerDeath',whenReady(core.reset));
 schedule(whenReady(core.pulse),100);active=true;
 return core;
}
module.exports={KEY,createBackpackObserverClient,install};
