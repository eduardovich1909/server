'use strict';
(function(){
// Uninstalled, proposed local appearance contract. No remotes/CEF registration.
// RAGE storage is local to the server endpoint, not an authenticated character.
// https://wiki.rage.mp/wiki/Storage.data
// https://wiki.rage.mp/wiki/Storage.flush%28%29
const KEY='regalPhoneAppearanceV1';
const validBrightness=v=>Number.isInteger(v)&&v>=50&&v<=100;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(v,k)=>Object.prototype.hasOwnProperty.call(v,k);
const unavailable=()=>({status:'unavailable'});
const unknown=()=>({status:'unknown'});
function brightnessCss(v){return validBrightness(v)?'brightness('+v/100+')':null;}
function decode(raw){
 if(!object(raw)||Object.keys(raw).sort().join(',')!=='brightness,version'||raw.version!==1||!validBrightness(raw.brightness))return null;
 return {status:'known',brightness:raw.brightness};
}
function createBrightnessPreference(storage,current){
 let uncertain=false;
 function allowed(){try{return typeof current==='function'&&current()===true;}catch(_){return false;}}
 function snapshot(){
  if(!allowed())return null;
  try{
   if(typeof storage?.flush!=='function')return null;
   const data=storage.data;if(!object(data))return null;
   const value=own(data,KEY)?decode(data[KEY]):{status:'default',brightness:100};
   return value&&allowed()&&storage.data===data?{data,value}:null;
  }catch(_){return null;}
 }
 function read(){
  if(!allowed())return unavailable();
  if(uncertain)return unknown();
  return snapshot()?.value||unavailable();
 }
 function save(v){
  if(!allowed()||!validBrightness(v))return unavailable();
  if(uncertain)return unknown();
  const s=snapshot();if(!s)return unavailable();
  if(s.value.brightness===v)return {status:'unchanged',brightness:v};
  try{
   if(!allowed()||storage.data!==s.data)return unavailable();
   // No character IDs, account IDs or unrelated preferences are persisted.
   s.data[KEY]={version:1,brightness:v};
   const observed=snapshot();
   if(!observed||observed.data!==s.data||observed.value.status!=='known'||observed.value.brightness!==v){uncertain=true;return unknown();}
   storage.flush();
   const after=snapshot();
   if(!after||after.data!==s.data||after.value.status!=='known'||after.value.brightness!==v){uncertain=true;return unknown();}
   // RAGE documents flush, but no durable acknowledgement. Do not claim saved-on-disk.
   return {status:'requested',brightness:v};
  }catch(_){uncertain=true;return unknown();}
 }
 return Object.freeze({read,save});
}
if(typeof module==='object'&&module.exports)module.exports={createBrightnessPreference,brightnessCss};
else window.regalPhoneBrightness=Object.freeze({brightnessCss});
})();
