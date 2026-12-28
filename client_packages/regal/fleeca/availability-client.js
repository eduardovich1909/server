'use strict';
// Untrusted prompt hint receiver. No global events, E key, bridge, DB or
// admission authority. One receiver lifetime is one trusted client connection.
const {isLocalPlayerAlive}=require('../phone/native-client.js');
const TTL_MS=1500,KEYS=['version','available','generation','sequence','ttlMs'];
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
function parse(raw){
 if(typeof raw!=='string'||raw.length>256)return null;
 try{
  const v=JSON.parse(raw);
  if(!object(v)||Object.keys(v).length!==KEYS.length||!KEYS.every(k=>Object.prototype.hasOwnProperty.call(v,k))||
   v.version!==1||typeof v.available!=='boolean'||!positive(v.generation)||!positive(v.sequence)||v.sequence<v.generation||
   v.ttlMs!==(v.available?TTL_MS:0))return null;
  return v;
 }catch(_){return null;}
}
function createFleecaAvailabilityReceiver(mp,{clientUiAccepted,getSelectedGeneration,controlsAllowed=()=>true,now}={}){
 if(clientUiAccepted!==true||!object(mp)||typeof mp.game?.ui?.isPauseMenuActive!=='function'||
  typeof getSelectedGeneration!=='function'||typeof controlsAllowed!=='function'||typeof now!=='function')throw TypeError('Missing accepted private availability receiver');
 let disposed=false,last=-1,generation=0,sequence=0,retired=0,permanent=0,current=null,rearm=null;
 const same=(a,b)=>a&&b&&a.player===b.player&&a.selection===b.selection;
 function clear(recover=false){
  if(current){
   retired=Math.max(retired,current.generation);
   if(recover&&current.generation>permanent){
    rearm={player:current.player,selection:current.selection,generation:current.generation,heardAt:null,attempts:0,lastRequest:null};
   }else permanent=Math.max(permanent,current.generation);
   current=null;
  }
  if(!recover){if(rearm)permanent=Math.max(permanent,rearm.generation);rearm=null;}
 }
 function time(){
  try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-TTL_MS){clear();return null;}last=t;return t;}
  catch(_){clear();return null;}
 }
 function physical(){
  try{
   const player=mp.players.local,selection=getSelectedGeneration();
   if(!object(player)||!object(selection)||!isLocalPlayerAlive(player)||player.vehicle||mp.players.local!==player||getSelectedGeneration()!==selection)return null;
   return {player,selection};
  }catch(_){return null;}
 }
 function controls(scope){
  try{return scope.player.isTypingInTextChat===false&&mp.game.ui.isPauseMenuActive()===false&&controlsAllowed()===true&&same(scope,physical());}catch(_){return false;}
 }
 function observe(){
  const t=time(),s=physical();
  if(disposed||t===null||!s){clear();return null;}
  const ready=controls(s),after=physical();
  if(!same(s,after)){clear();return null;}
  if(current&&(!same(current,s)||!ready||t>=current.expiry))clear(same(current,s));
  if(rearm&&!same(rearm,s)){permanent=Math.max(permanent,rearm.generation);rearm=null;}
  if(rearm&&!ready)rearm.heardAt=null;
  return {...s,t,ready};
 }
 // Local context references are not sender provenance. A retired frame can
 // only ask for a fresh server observation, never revive a proof or admit UI.
 function receive(player,selection,raw,...extra){
  const scope=observe(),v=parse(raw);
  if(extra.length||disposed||!v||!object(player)||!object(selection))return false;
  try{if(mp.players.local!==player||getSelectedGeneration()!==selection)return false;}catch(_){return false;}
  if(v.sequence<=sequence||v.generation<generation)return false;
  sequence=v.sequence;generation=v.generation;
  if(!scope||scope.player!==player||scope.selection!==selection||!v.available){
   clear();retired=Math.max(retired,v.generation);permanent=Math.max(permanent,v.generation);return !v.available;
  }
  if(!scope.ready){
   retired=Math.max(retired,v.generation);
   // A newer positive frame observed during temporary local blocking may
   // be sampled afresh once controls return. Never accept it locally.
   if(v.generation>permanent&&(!rearm||rearm.generation!==v.generation)){
    if(rearm)permanent=Math.max(permanent,rearm.generation);
    rearm={player,selection,generation:v.generation,heardAt:null,attempts:0,lastRequest:null};
   }
   return false;
  }
  if(v.generation<=retired){
   if(rearm&&rearm.generation===v.generation&&v.generation>permanent&&same(rearm,scope))rearm.heardAt=scope.t;
   return false;
  }
  if(current&&current.generation===v.generation){
   current.expiry=scope.t+TTL_MS;return true;
  }
  clear();
  current={player,selection,generation:v.generation,expiry:scope.t+TTL_MS,proof:Object.freeze({})};
  return true;
 }
 function getAvailability(player,selection){
  const scope=observe();
  return scope?.ready&&current&&scope.player===player&&scope.selection===selection?current.proof:null;
 }
 // Only after a new heartbeat with controls restored, at most three
 // requests for this locally retired generation. No automatic UI opening.
 function refreshRequest(){
  const scope=observe(),r=rearm;
  if(!scope?.ready||current||!r||!same(scope,r)||r.generation<=permanent||r.heardAt===null||scope.t-r.heardAt>=TTL_MS||
    r.attempts>=3||r.lastRequest!==null&&scope.t-r.lastRequest<1000)return null;
  r.lastRequest=scope.t;r.attempts++;return r.generation;
 }
 function pulse(){observe();return !!current;}
 function invalidate(player,selection,proof,...extra){
  if(extra.length||!current||current.player!==player||current.selection!==selection||current.proof!==proof)return false;
  clear();return true;
 }
 function reset(){clear();permanent=Math.max(permanent,generation);retired=Math.max(retired,generation);}
 function dispose(){if(disposed)return false;disposed=true;reset();return true;}
 return Object.freeze({receive,getAvailability,refreshRequest,pulse,invalidate,reset,dispose});
}
module.exports={createFleecaAvailabilityReceiver};
