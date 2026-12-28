'use strict';
// Explicitly installed private native lifecycle only. No public station events,
// actual station profile, boot, engine mutation, timers or client messages.
const {createTypedStationSession}=require('./typed-station-session');
const installed=new WeakSet();
const validPlayer=p=>p&&typeof p==='object';
const same=(a,b)=>a&&b&&a.identity===b.identity&&a.vehicleId===b.vehicleId&&a.generation===b.generation&&
  a.dimension===b.dimension&&a.position.x===b.position.x&&a.position.y===b.position.y&&a.position.z===b.position.z;
function createNativeStationHost(mp,config){
  const {garage,getIdentity,nativeReadAccepted,onInvalidate}=config||{},events=mp?.events;
  // Wiki documents the server getters; actual build/network semantics still
  // require operator GTA acceptance. No fallback to client-sent status.
  if(nativeReadAccepted!==true||!garage||typeof garage.observeRefuelDriver!=='function'||typeof getIdentity!=='function'||
    !events||typeof events.add!=='function'||typeof events.remove!=='function'||(onInvalidate!==undefined&&typeof onInvalidate!=='function')||installed.has(events))throw new TypeError('Missing accepted native station contract');
  let active=true;
  const transition=new WeakSet(),dead=new WeakSet(),retired=new WeakSet();
  function selected(p){
    try{return active&&validPlayer(p)&&!retired.has(p)?getIdentity(p):null;}catch(_err){return null;}
  }
  function readDriver(p){
    try{
      if(!active||!validPlayer(p)||transition.has(p)||dead.has(p)||retired.has(p))return null;
      const before=selected(p),d=garage.observeRefuelDriver(p);
      return before&&d&&d.identity===before&&selected(p)===before?d:null;
    }catch(_err){return null;}
  }
  const session=createTypedStationSession({...config,getIdentity:selected,readDriver,canRefuel:(p,d)=>same(d,readDriver(p))===true});
  function invalidate(p){if(active&&validPlayer(p)){session.invalidate(p);if(onInvalidate)try{onInvalidate(p);}catch(_err){}}}
  function start(p){if(active&&validPlayer(p)){transition.add(p);invalidate(p);}}
  function finish(p){if(active&&validPlayer(p)){transition.delete(p);invalidate(p);}}
  function death(p){if(active&&validPlayer(p)){dead.add(p);invalidate(p);}}
  function spawn(p){if(active&&validPlayer(p)){dead.delete(p);transition.delete(p);invalidate(p);}}
  function quit(p){if(active&&validPlayer(p)){retired.add(p);invalidate(p);}}
  const handlers=[['playerStartEnterVehicle',start],['playerStartExitVehicle',start],['playerEnterVehicle',finish],
    ['playerExitVehicle',finish],['playerDeath',death],['playerSpawn',spawn],['playerQuit',quit]];
  const registered=[];
  function dispose(){
    if(!active)return;active=false;
    for(const [name,fn] of registered)try{events.remove(name,fn);}catch(_err){} // callbacks inert if removal fails
    installed.delete(events);
  }
  installed.add(events);
  try{
    for(const [name,fn] of handlers){registered.push([name,fn]);events.add(name,fn);}
  }catch(err){dispose();throw err;}
  // Selected identity/known teleport/focus changes between samples must call
  // invalidate explicitly from their actual owning system. No invented events.
  return {...session,invalidate,dispose};
}
module.exports={createNativeStationHost};
