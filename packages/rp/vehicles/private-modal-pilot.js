'use strict';
// Exact, ordinary private mixed pilot for read-only Fleeca and refuel only.
// Admission is not a client focus bit. No public defaults or live activation.
const profiles=new WeakMap(),installed=new WeakSet();
const object=v=>!!v&&typeof v==='object';
const signature=env=>JSON.stringify(Object.keys(env).filter(k=>/^REGAL_/i.test(k)).sort().map(k=>[k,env[k]]));
const sameConfig=(a,b)=>a?.bind===b?.bind&&a?.port===b?.port&&a?.announce===b?.announce;
const overlap=(a,b)=>a.point.dimension===b.point.dimension&&Math.hypot(a.point.x-b.point.x,a.point.y-b.point.y,a.point.z-b.point.z)<=a.radius+b.radius;
function options(env,config){
 try{
  if(env?.REGAL_PRIVATE_SHARED_MODAL_ENABLED!=='1'||env.REGAL_PRIVATE_REFUEL_ENABLED!=='1'||env.REGAL_FLEECA_READ_ENABLED!=='1'||env.REGAL_GARAGE_ENABLED!=='1')return null;
  // Reuse both existing complete preflight gates with ONLY their explicitly
  // admitted counterpart removed. Other systems, DB and port remain gated.
  const base={...env,REGAL_PRIVATE_SHARED_MODAL_ENABLED:'0'};
  const refuel=require('./refuel-private-boot').options({...base,REGAL_FLEECA_READ_ENABLED:'0'},config);
  const fleeca=require('../economy/fleeca-private-boot').options({...base,REGAL_PRIVATE_REFUEL_ENABLED:'0',REGAL_GARAGE_ENABLED:'0'},config);
  const garage=require('./session').options(env,config);
  if(!refuel||!fleeca||!garage||garage.dimension!==0)return null;
  const reserved=[...refuel.locations,{point:{...garage.kiosk,dimension:garage.dimension},radius:4},{point:{...garage.slot,dimension:garage.dimension},radius:5}];
  if(fleeca.locations.some(site=>reserved.some(other=>overlap(site,other))))return null;
  return Object.freeze({refuel,fleeca});
 }catch(_){return null;}
}
function optionsFor(pilot,mode,env,config){
 try{const r=profiles.get(pilot);return r&&r.active()&&r.env===env&&r.signature===signature(env)&&sameConfig(r.config,config)&&['refuel','fleeca'].includes(mode)?r.options[mode]:null;}catch(_){return null;}
}
function createPrivateModalPilot(mp,{env,config,getIdentity}={}){
 const chosen=options(env,config),events=mp?.events;
 if(!chosen||!object(events)||installed.has(events)||typeof events.add!=='function'||typeof events.remove!=='function'||typeof mp.players?.at!=='function'||typeof mp.players.exists!=='function'||typeof getIdentity!=='function')return null;
 const leases=new WeakMap(),actors=new Map(),epochs=new WeakMap(),busy=new WeakSet(),dead=new WeakSet(),transition=new WeakSet(),retired=new WeakSet(),bound=new Set();
 let active=true,envSignature;try{envSignature=signature(env);}catch(_){return null;}
 const actor=s=>JSON.stringify([s.owner,s.characterId]);
 const drop=(p,l)=>{if(leases.get(p)!==l)return false;leases.delete(p);if(actors.get(l.actor)===l)actors.delete(l.actor);return true;};
 const epoch=p=>{let e=epochs.get(p);if(!e){e=Object.freeze({});epochs.set(p,e);}return e;};
 function validNative(p,id){return active&&object(p)&&Number.isSafeInteger(id)&&id>=0&&p.id===id&&!dead.has(p)&&!transition.has(p)&&!retired.has(p)&&Number.isFinite(p.health)&&p.health>0&&mp.players.at(id)===p&&mp.players.exists(p)===true&&p.id===id;}
 function capture(p){
  try{const nativeId=p.id,e=epoch(p);if(!validNative(p,nativeId))return null;
   const identity=getIdentity(p),owner=identity?.owner,characterId=identity?.characterId;
   if(!object(identity)||typeof owner!=='string'||!owner||owner.length>128||typeof characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(characterId)||/\s/.test(characterId)||Number(characterId)>2147483647||
    !validNative(p,nativeId)||getIdentity(p)!==identity||identity.owner!==owner||identity.characterId!==characterId||epoch(p)!==e)return null;
   return {identity,owner,characterId,nativeId,epoch:e};
  }catch(_){return null;}
 }
 function same(a,b){return !!a&&!!b&&a.identity===b.identity&&a.owner===b.owner&&a.characterId===b.characterId&&a.nativeId===b.nativeId&&a.epoch===b.epoch;}
 function operate(p,fn,fallback){if(!object(p)||busy.has(p)||!active)return fallback;busy.add(p);try{return fn();}catch(_){return fallback;}finally{busy.delete(p);}}
 function current(p,l){
  if(leases.get(p)!==l||actors.get(l.actor)!==l)return false;
  const a=capture(p),d=l.sample(p);
  return same(l.scope,a)&&!!d&&l.equal(l.before,d)===true&&same(l.scope,capture(p))&&leases.get(p)===l&&actors.get(l.actor)===l;
 }
 function clean(p){
  const l=leases.get(p);if(!l)return null;
  let ok=false;try{ok=current(p,l);}catch(_){}
  if(ok)return l;
  drop(p,l);return null;
 }
 function bind(mode,sample,equal){
  if(!active||!['refuel','fleeca'].includes(mode)||bound.has(mode)||typeof sample!=='function'||typeof equal!=='function')return null;
  bound.add(mode);
  return Object.freeze({
   acquireFocus:p=>operate(p,()=>{
    if(clean(p))return null;
    const scope=capture(p),before=sample(p),again=sample(p);
    if(!scope||!before||!again||equal(before,again)!==true||!same(scope,capture(p))||leases.has(p))return null;
    const key=actor(scope);if(actors.has(key)||actors.size>=64)return null;
    const lease=Object.freeze({}),entry={mode,scope,before,sample,equal,lease,actor:key};leases.set(p,entry);actors.set(key,entry);return lease;
   },null),
   getFocusLease:p=>operate(p,()=>{const l=clean(p);return l?.mode===mode?l.lease:null;},null),
   releaseFocus:(p,lease)=>{const l=object(p)?leases.get(p):null;return l?.mode===mode&&l.lease===lease?drop(p,l):false;}
  });
 }
 // Existing garage actions are separately location-checked. While either
 // actual shared lease is current, no new kiosk interaction or pending
 // native spawn/return capability may advance.
 function garageAllowed(p){return operate(p,()=>{if(clean(p))return false;const scope=capture(p);return !!scope&&!leases.has(p)&&!actors.has(actor(scope));},false);}
 function invalidate(p,set,clear){if(!object(p))return;if(set)set.add(p);if(clear)clear.delete(p);epochs.set(p,Object.freeze({}));const l=leases.get(p);if(l)drop(p,l);}
 const handlers=[['playerStartEnterVehicle',p=>invalidate(p,transition)],['playerStartExitVehicle',p=>invalidate(p,transition)],['playerEnterVehicle',p=>invalidate(p,null,transition)],['playerExitVehicle',p=>invalidate(p,null,transition)],['playerDeath',p=>invalidate(p,dead)],['playerSpawn',p=>{transition.delete(p);invalidate(p,null,dead);}],['playerQuit',p=>invalidate(p,retired)]],registered=[];
 function dispose(){if(!active)return;active=false;actors.clear();for(const [n,f] of registered)try{events.remove(n,f);}catch(_){}installed.delete(events);}
 installed.add(events);
 try{for(const [n,f] of handlers){registered.push([n,f]);events.add(n,f);}}catch(_){dispose();return null;}
 const pilot=Object.freeze({bind,garageAllowed,dispose});
 profiles.set(pilot,{env,signature:envSignature,config:{bind:config.bind,port:config.port,announce:config.announce},options:chosen,active:()=>active});
 return pilot;
}
module.exports={options,optionsFor,createPrivateModalPilot};
