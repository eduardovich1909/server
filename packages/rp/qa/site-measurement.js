'use strict';
// One-shot, private QA measurement. No DB, remote, event, chat, logging,
// persistence, automatic labeling, registration or native runtime attestation.
const {preflight}=require('./selected-proof');
const {interactionOrigin}=require('../inventory/world-proximity');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&!/[\r\n]/.test(v)&&Number(v)<=2147483647;
const coord=v=>Number.isFinite(v)&&Math.abs(v)<=100000;
const armed=new WeakMap();
function createMeasurement(mp,o={}){
 const {env,config,proof,qaAccepted,player,getSelectedIdentity,now}=o,qa=preflight(env,config,proof);
 if(qaAccepted!==true||!qa||!object(player)||armed.has(player)||typeof mp?.players?.at!=='function'||typeof mp.players.exists!=='function'||
  typeof getSelectedIdentity!=='function'||typeof now!=='function')return null;
 const marker={};armed.set(player,marker);
 const release=()=>{if(armed.get(player)===marker)armed.delete(player);};
 let nativeId,chosen,owner,characterId,armedTick,consumed=false;
 const buildSha=proof.buildSha;
 function tick(){try{const t=now();return Number.isSafeInteger(t)&&t>=0?t:null;}catch(_){return null;}}
 function native(){
  try{
   const exact=()=>armed.get(player)===marker&&Number.isSafeInteger(nativeId)&&nativeId>=0&&player.id===nativeId&&
    mp.players.at(nativeId)===player&&mp.players.exists(player)===true&&player.id===nativeId;
   if(!exact())return false;
   const health=player.health,vehicle=player.vehicle;
   return Number.isFinite(health)&&health>0&&vehicle===null&&exact();
  }catch(_){return false;}
 }
 function selected(){
  try{if(!native())return null;const i=getSelectedIdentity(player);
   return native()&&object(i)&&qa.allows(i.owner)&&id(i.characterId)?i:null;
  }catch(_){return null;}
 }
 function current(){const i=selected();return !!i&&i===chosen&&i.owner===owner&&i.characterId===characterId&&native();}
 try{
  nativeId=player.id;armedTick=tick();chosen=selected();
  if(armedTick===null||!chosen){release();return null;}
  owner=chosen.owner;characterId=chosen.characterId;
  if(!current()){release();return null;}
 }catch(_){release();return null;}
 function point(){
  try{
   const p=interactionOrigin(player);
   return p&&[p.x,p.y,p.z].every(coord)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0?
    {x:p.x,y:p.y,z:p.z,dimension:p.dimension}:null;
  }catch(_){return null;}
 }
 function same(a,b){return !!a&&!!b&&Object.keys(a).every(k=>a[k]===b[k]);}
 function read(){
  if(!current())return null;
  try{
   const before=point(),heading=player.heading,after=point();
   if(!same(before,after)||!Number.isFinite(heading)||heading<0||heading>=360||!current())return null;
   // Scope callbacks and heading are separate native reads, not an atomic
   // snapshot. Bracket them with a fresh position/dimension confirmation.
   const confirmed=point();
   if(!same(after,confirmed)||!current())return null;
   const verified=point();
   if(!same(confirmed,verified)||!native())return null;
   return {...verified,heading};
  }catch(_){return null;}
 }
 function sample(...extra){
  if(consumed||armed.get(player)!==marker)return null;
  consumed=true; // no replay, even if a getter reenters or native data is unknown
  try{
   if(extra.length||!current())return null;
   const start=tick();if(start===null||start<armedTick)return null;
   const first=read(),second=first&&read(),end=tick();
   if(!same(first,second)||end===null||end<start)return null;
   // The technical clock callback itself can cross an observation boundary.
   // Re-read the complete native sample afterwards; never return old geometry.
   const final=read();
   if(!same(second,final))return null;
   const {x,y,z,dimension,heading}=final;
   return Object.freeze({version:1,source:'rage-server-observed',wrapperBuildSha:buildSha,observedTick:end,
    position:Object.freeze({x,y,z,dimension}),heading});
  }catch(_){return null;}
  finally{release();}
 }
 function cancel(...extra){
  if(extra.length||consumed||armed.get(player)!==marker)return false;
  consumed=true;release();return true;
 }
 return Object.freeze({sample,cancel});
}
module.exports={createMeasurement};
