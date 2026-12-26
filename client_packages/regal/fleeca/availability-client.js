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
function createFleecaAvailabilityReceiver(mp,{clientUiAccepted,getSelectedGeneration,now}={}){
 if(clientUiAccepted!==true||!object(mp)||typeof mp.game?.ui?.isPauseMenuActive!=='function'||
  typeof getSelectedGeneration!=='function'||typeof now!=='function')throw TypeError('Missing accepted private availability receiver');
 let disposed=false,last=-1,generation=0,sequence=0,retired=0,current=null;
 function clear(){
  if(current){retired=Math.max(retired,current.generation);current=null;}
 }
 function time(){
  try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-TTL_MS){clear();return null;}last=t;return t;}
  catch(_){clear();return null;}
 }
 function selected(){
  try{
   const player=mp.players.local,selection=getSelectedGeneration();
   if(!object(player)||!object(selection)||!isLocalPlayerAlive(player)||player.vehicle||player.isTypingInTextChat!==false||
    mp.game.ui.isPauseMenuActive()!==false||mp.players.local!==player||getSelectedGeneration()!==selection)return null;
   return {player,selection};
  }catch(_){return null;}
 }
 function observe(){
  const t=time(),s=selected();
  if(disposed||t===null||!s||current&&(current.player!==s.player||current.selection!==s.selection||t>=current.expiry))clear();
  return !disposed&&t!==null&&s?{...s,t}:null;
 }
 // The supplied references are local dispatcher context, never sender
 // provenance. A previously unseen delayed packet cannot prove its original
 // auth scope; the server must always recheck admission independently.
 function receive(player,selection,raw,...extra){
  const scope=observe(),v=parse(raw);
  if(extra.length||disposed||!v||!object(player)||!object(selection))return false;
  try{if(mp.players.local!==player||getSelectedGeneration()!==selection)return false;}catch(_){return false;}
  if(v.sequence<=sequence||v.generation<generation)return false;
  sequence=v.sequence;generation=v.generation;
  if(!scope||scope.player!==player||scope.selection!==selection||!v.available){
   clear();retired=Math.max(retired,v.generation);return !v.available;
  }
  if(v.generation<=retired)return false;
  if(current&&current.generation===v.generation){
   current.expiry=scope.t+TTL_MS;return true;
  }
  clear();
  current={player,selection,generation:v.generation,expiry:scope.t+TTL_MS,proof:Object.freeze({})};
  return true;
 }
 // Direct callback for the existing closed createFleecaClientOwner.
 function getAvailability(player,selection){
  const scope=observe();
  return scope&&current&&scope.player===player&&scope.selection===selection?current.proof:null;
 }
 function pulse(){observe();return !!current;}
 function invalidate(player,selection,proof,...extra){
  if(extra.length||!current||current.player!==player||current.selection!==selection||current.proof!==proof)return false;
  clear();return true;
 }
 function dispose(){if(disposed)return false;disposed=true;clear();return true;}
 return Object.freeze({receive,getAvailability,pulse,invalidate,dispose});
}
module.exports={createFleecaAvailabilityReceiver};
