'use strict';
// Isolated QA-only private orchestration probe. Not an installer or native
// runtime attestation. No environment forwarding, events, browser, DB or money.
const diagnostics=require('../qa/diagnostics');
const {isOwnedRegistry}=require('./fleeca-site-profile');
const {createFleecaAccess}=require('./fleeca-access');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const hex=(v,lengths)=>typeof v==='string'&&lengths.includes(v.length)&&!/[^a-f0-9]/.test(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&!/[\r\n]/.test(v)&&Number(v)<=2147483647;
const pool=v=>v&&typeof v.at==='function'&&typeof v.exists==='function';
const activeProbes=new WeakMap();
// Expected proof is supplied by the trusted QA wrapper owner, not CEF,
// ordinary runtime, or values derived from the player's request.
function preflight(env,config,proof){
 try{
  if(!object(env)||Object.keys(env).some(k=>/^REGAL_TEST_DATABASE_URL$/i.test(k))||
   !object(proof)||Object.keys(proof).length!==3||!hex(proof.buildSha,[40,64])||!hex(proof.resourceDigest,[64])||!hex(proof.bootId,[32])||
   proof.buildSha!==env.REGAL_QA_BUILD_SHA||proof.resourceDigest!==env.REGAL_QA_RESOURCE_DIGEST||proof.bootId!==env.REGAL_QA_BOOT_ID)return null;
  const raw=env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;if(typeof raw!=='string')return null;
  const ids=raw.split(',');if(!ids.length||ids.length>8||!ids.every(id)||new Set(ids).size!==ids.length)return null;
  const qa=diagnostics.options(env,config);if(!qa)return null;
  return Object.freeze({allows:owner=>qa.owners.has(owner)});
 }catch(_){return null;}
}
function createQaFleecaProbe(mp,o={}){
 const {env,config,proof,qaAccepted,registry,player,getSelectedIdentity,acquireFocus,getFocusLease,releaseFocus}=o;
 const qa=preflight(env,config,proof);
 if(qaAccepted!==true||!qa||!isOwnedRegistry(registry)||!object(player)||activeProbes.has(player)||!pool(mp?.players)||!pool(mp?.peds)||
  [getSelectedIdentity,acquireFocus,getFocusLease,releaseFocus].some(f=>typeof f!=='function'))return null;
 let active=true,chosen,session=null,opening=false,closing=false,scopeRevoked=false;
 const marker={};activeProbes.set(player,marker);
 let nativeId;try{nativeId=player.id;}catch(_){}
 if(!Number.isSafeInteger(nativeId)||nativeId<0){activeProbes.delete(player);return null;}
 function nativeCurrent(p){
  if(p!==player||!active)return false;
  if(!scopeRevoked){
   try{
    if(p.id===nativeId&&mp.players.at(nativeId)===p&&mp.players.exists(p)===true&&p.id===nativeId)return true;
   }catch(_){}
   // A wrapper can be recycled or re-keyed. This probe never rebinds
   // its originally observed native identity, even if the old ID returns.
   scopeRevoked=true;
  }
  retire(session);return false;
 }
 function selected(p){
  try{
   if(!nativeCurrent(p)||!isOwnedRegistry(registry)||!Number.isFinite(p.health)||p.health<=0||p.vehicle)return null;
   const i=getSelectedIdentity(p);
   return nativeCurrent(p)&&object(i)&&qa.allows(i.owner)&&id(i.characterId)?i:null;
  }catch(_){return null;}
 }
 chosen=selected(player);if(!chosen){if(activeProbes.get(player)===marker)activeProbes.delete(player);return null;}
 const owner=chosen.owner,characterId=chosen.characterId;
 function identity(p){
  if(!nativeCurrent(p))return null;
  try{const observed=getSelectedIdentity(p);
   if(observed!==chosen||observed.owner!==owner||observed.characterId!==characterId){scopeRevoked=true;return null;}
  }catch(_){scopeRevoked=true;return null;}
  const i=selected(p);return i===chosen&&i.owner===owner&&i.characterId===characterId?i:null;
 }
 function npc(site){
  try{const p=registry.getBranchNpc(site);return object(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.peds.at(p.id)===p&&mp.peds.exists(p)===true?
   {entity:p,position:p.position,dimension:p.dimension}:null;}catch(_){return null;}
 }
 const gate=createFleecaAccess({locations:registry.locations,getSelectedIdentity:identity,readGameTime:registry.readGameTime,readBranchNpc:npc});
 function retire(s){
  if(!s||session!==s)return false;
  session=null;closing=true;gate.invalidate(player);
  try{if(getFocusLease(player)===s.focus)releaseFocus(player,s.focus);}catch(_){}
  finally{closing=false;}
  return true;
 }
 function current(handle,...extra){
  if(!nativeCurrent(player))return false;
  const s=session;if(extra.length||!s||s.handle!==handle)return false;
  try{if(identity(player)===chosen&&getFocusLease(player)===s.focus&&s.bound.current()&&nativeCurrent(player)&&session===s)return true;}catch(_){}
  retire(s);return false;
 }
 function available(){
  if(!nativeCurrent(player))return false;
  if(session&&!current(session.handle))return false;
  const site=gate.available(player);
  return !!site&&site.kind==='branch'&&site.status==='available'&&nativeCurrent(player);
 }
 function open(...extra){
  if(!nativeCurrent(player)||extra.length||session||opening||closing||!identity(player))return null;
  opening=true;
  try{
   const site=gate.available(player);
   if(!site||site.kind!=='branch'||site.status!=='available')return null;
   const bound=gate.bind(player,site.siteId,'account-access');if(!bound||!nativeCurrent(player))return null;
   let focus;try{focus=acquireFocus(player);}catch(_){gate.invalidate(player);return null;}
   if(!object(focus)){gate.invalidate(player);return null;}
   const s={focus,bound,handle:Object.freeze({})};session=s;
   if(current(s.handle))return s.handle;retire(s);return null;
  }finally{opening=false;}
 }
 function close(handle,...extra){return nativeCurrent(player)&&!extra.length&&!!session&&session.handle===handle&&retire(session);}
 function dispose(){
  if(!active)return false;
  active=false;retire(session);gate.invalidate(player);
  if(activeProbes.get(player)===marker)activeProbes.delete(player);
  return true;
 }
 return Object.freeze({availability:available,open,current,close,dispose});
}
module.exports={createQaFleecaProbe,preflight};
