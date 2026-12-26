'use strict';
// Explicit private native lifecycle integration only. No public phone events,
// boot, timers, client calls or actual focus/presentation integration here.
const {createPhoneLifecycle}=require('./lifecycle');
const {isScope}=require('./identity');
const installed=new WeakSet();
// Same-process native player object: replacing the phone host or focus lease
// cannot bypass an unresolved/in-flight waypoint. Never clear a waypoint.
const unresolvedRoutes=new WeakSet(),pendingRoutes=new WeakSet(),retiredUiLeases=new WeakSet();
const object=p=>p!==null&&typeof p==='object';
function createNativePhoneHost(mp,config={}){
  const {db,garage,getIdentity,getFocusLease,canUsePhone,hasPresented,now,nativeReadAccepted,durableMessages,messageRecoveryDiscovery,messagePresentationAccepted,nativeWaypointAccepted,placeWaypoint,hasGaragePresented,hasRouteConsent}=config,events=mp?.events,players=mp?.players;
  if(nativeReadAccepted!==true||!events||typeof events.add!=='function'||typeof events.remove!=='function'||installed.has(events)||
    !players||typeof players.at!=='function'||typeof players.exists!=='function'||[getIdentity,getFocusLease,canUsePhone,hasPresented].some(f=>typeof f!=='function'))throw TypeError('Missing accepted native phone contract');
  if(nativeWaypointAccepted===true&&(!garage||typeof garage.withOwnedNativeLocation!=='function'||[placeWaypoint,hasGaragePresented,hasRouteConsent].some(f=>typeof f!=='function')))throw TypeError('Missing accepted phone waypoint contract');
  let active=true;
  const sessions=new WeakMap(),blockedLeases=new WeakSet(),uiBindings=new WeakMap(),uiActive=new Set(),transition=new WeakSet(),dead=new WeakSet(),retired=new WeakSet();
  function observe(p){try{
    if(!active||!object(p)||transition.has(p)||dead.has(p)||retired.has(p)||!Number.isSafeInteger(p.id)||p.id<0||players.at(p.id)!==p||players.exists(p)!==true||!Number.isFinite(p.health)||p.health<=0||canUsePhone(p)!==true)return null;
    const identity=getIdentity(p),lease=getFocusLease(p);if(!isScope(identity)||!object(lease)||(blockedLeases.has(lease)||retiredUiLeases.has(lease)))return null;
    return {identity,lease,owner:identity.owner,characterId:identity.characterId};
  }catch(_){return null;}}
  function retireUi(p,b){
    if(!b||uiBindings.get(p)!==b)return false;
    uiBindings.delete(p);uiActive.delete(b);blockedLeases.add(b.lease);retiredUiLeases.add(b.lease);
    try{b.onInvalidate();}catch(_){}return true;
  }
  function revoke(p,s){if(!s||sessions.get(p)!==s)return false;sessions.delete(p);blockedLeases.add(s.lease);if(s.handle)life.close(p,s.handle);life.invalidateGarageRoute(p);if(s.binding)retireUi(p,s.binding);return true;}
  function cancelUi(p,b){
    if(!b||uiBindings.get(p)!==b)return false;
    const s=sessions.get(p);return s&&s.binding===b?revoke(p,s):retireUi(p,b);
  }
  function bindingCurrent(p,b){
    if(!b||uiBindings.get(p)!==b)return false;
    const a=observe(p);
    if(!a||a.identity!==b.identity||a.lease!==b.lease||a.owner!==b.owner||a.characterId!==b.characterId||
      b.started&&sessions.get(p)!==b.session){cancelUi(p,b);return false;}
    return true;
  }
  // A single bounded native presentation lease per actual current player.
  // This is a private server capability, not a network/browser registration.
  function bindUiLifecycle(p,lease,onInvalidate,...extra){
    if(extra.length||!object(lease)||typeof onInvalidate!=='function'||!object(p))return null;
    const a=observe(p);if(!a||a.lease!==lease||current(p)||uiBindings.has(p)||uiActive.size>=64)return null;
    // Recheck after current() since it may have revoked a stale session.
    const again=observe(p);if(!again||again.identity!==a.identity||again.lease!==lease)return null;
    const b={...a,player:p,onInvalidate,started:false,session:null};uiBindings.set(p,b);uiActive.add(b);
    return Object.freeze({current:()=>bindingCurrent(p,b),open:()=>openFor(p,b),
      close:h=>{const s=current(p);return !!s&&s.binding===b&&s.handle===h&&close(p,h);},
      invalidate:()=>cancelUi(p,b)});
  }
  function current(p){const s=sessions.get(p);if(!s)return null;const a=observe(p);
    if(!a||a.identity!==s.identity||a.lease!==s.lease||a.owner!==s.owner||a.characterId!==s.characterId){revoke(p,s);return null;}return s;}
  const life=createPhoneLifecycle({db,now,durableMessages,messageRecoveryDiscovery,messagePresentationAccepted,
    garageRoute:nativeWaypointAccepted===true?{garage,nativeWaypointAccepted:true,placeWaypoint,unresolvedRoutes,pendingRoutes,
      getLease:(p,identity,generation)=>{const s=current(p);return s&&s.identity===identity&&s.generation===generation?s.lease:null;},
      hasGaragePresented:(p,ticket,proof,identity,generation,lease)=>{const s=current(p);return !!s&&s.identity===identity&&s.generation===generation&&s.lease===lease&&hasGaragePresented(p,ticket,proof,identity,generation,lease)===true&&current(p)===s;},
      hasRouteConsent:(p,ticket,proof,identity,generation,lease)=>{const s=current(p);return !!s&&s.identity===identity&&s.generation===generation&&s.lease===lease&&hasRouteConsent(p,ticket,proof,identity,generation,lease)===true&&current(p)===s;}
    }:undefined,getSelectedIdentity:p=>current(p)?.identity,getPlayerGeneration:p=>current(p)?.generation,isPhoneAllowed:p=>!!current(p),
    hasPresented:(p,ticket,proof,identity,generation)=>{const s=current(p);return !!s&&s.identity===identity&&s.generation===generation&&hasPresented(p,ticket,proof,identity,generation,s.lease)===true&&current(p)===s;},
    readGarageRegistryState:garage&&typeof garage.readOwnedRegistryState==='function'?async(o,ch,id,p,identity)=>{
      const s=current(p);if(!s||s.identity!==identity||s.owner!==o||s.characterId!==ch)return null;
      const state=await garage.readOwnedRegistryState(p,identity,id);return current(p)===s?state:null;
    }:undefined});
  async function open(p,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    if(uiBindings.has(p))return {code:'busy'};
    return openFor(p,null);
  }
  async function openFor(p,b){
    if(b&&(!bindingCurrent(p,b)||b.started))return {code:'denied'};
    const a=observe(p);if(!a||b&&(a.identity!==b.identity||a.lease!==b.lease))return {code:'denied'};
    const old=current(p);if(old)return {code:'busy'};
    const s={...a,generation:Object.freeze({}),handle:null,binding:b};sessions.set(p,s);
    if(b){b.started=true;b.session=s;}
    const result=await life.open(p);
    if(current(p)!==s){if(result.code==='opened')life.close(p,result.handle);return {code:'denied'};}
    if(result.code==='opened'){s.handle=result.handle;return result;}
    sessions.delete(p);if(b)retireUi(p,b);return result;
  }
  function close(p,handle){const s=current(p);if(!s||s.handle!==handle||!life.close(p,handle))return false;return revoke(p,s);}
  // Owning focus system must pass exact lease; stale close cannot cancel a
  // replacement. No invented native "focus lost" event. Pending open can
  // be revoked using its actual held lease even before handle is returned.
  function invalidateFocus(p,lease){const s=sessions.get(p),b=uiBindings.get(p);if(s&&s.lease===lease)return revoke(p,s);return !!b&&b.lease===lease&&cancelUi(p,b);}
  function invalidate(p){if(active&&object(p)){if(!revoke(p,sessions.get(p)))cancelUi(p,uiBindings.get(p));}}
  function start(p){if(active&&object(p)){transition.add(p);invalidate(p);}}
  function finish(p){if(active&&object(p)){transition.delete(p);invalidate(p);}}
  function death(p){if(active&&object(p)){dead.add(p);invalidate(p);}}
  function spawn(p){if(active&&object(p)){dead.delete(p);transition.delete(p);invalidate(p);}}
  function quit(p){if(active&&object(p)){retired.add(p);invalidate(p);}}
  const handlers=[['playerStartEnterVehicle',start],['playerStartExitVehicle',start],['playerEnterVehicle',finish],['playerExitVehicle',finish],['playerDeath',death],['playerSpawn',spawn],['playerQuit',quit]],registered=[];
  function dispose(){if(!active)return;active=false;for(const b of [...uiActive])cancelUi(b.player,b);for(const [name,fn] of registered)try{events.remove(name,fn);}catch(_){}installed.delete(events);}
  installed.add(events);try{for(const [name,fn] of handlers){registered.push([name,fn]);events.add(name,fn);}}catch(err){dispose();throw err;}
  return Object.freeze({...life,bindUiLifecycle,open,close,invalidateFocus,invalidate,dispose});
}
module.exports={createNativePhoneHost};
