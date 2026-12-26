'use strict';
// Closed native-only adapter. Never register as a raw mp.trigger/remote handler.
const {createBrightnessPreference,brightnessCss}=require('./settings-contract');
function createSettingsBinding({accepted,owner,storage,lease,endpoint,generation,seq}={}){
 if(accepted!==true||typeof owner?.openSettingsChannel!=='function')return null;
 const channel=owner.openSettingsChannel(lease,endpoint,generation,seq);if(!channel)return null;
 let revision=0,kind=null,busy=false,closed=false;
 const current=()=>!closed&&channel.current();
 const pref=createBrightnessPreference(storage,current);
 function emit(next,brightness){
  if(!current())return false;
  const raw=JSON.stringify({kind:next,seq:revision+1,...(brightness===undefined?{}:{brightness})});
  if(!channel.present(raw)){closed=true;return false;}
  revision++;kind=next;return true;
 }
 function showObservation(r){
  if(r.status==='known'||r.status==='default')return emit('ready',r.brightness);
  return emit(r.status==='unknown'?'unknown':'unavailable');
 }
 if(!showObservation(pref.read())){channel.close();return null;}
 function exact(source,b){return !closed&&source===lease&&b===endpoint&&current();}
 function change(source,b,s,v){
  if(!exact(source,b)||kind!=='ready'||s!==revision||busy||brightnessCss(v)===null)return false;
  busy=true;
  try{
   // Pending is only the requested value, never proof of application or durable save.
   if(!emit('pending',v)||!current())return false;
   const result=pref.save(v);
   if(!current())return {status:'unknown'};
   if(result.status==='requested'||result.status==='unchanged'){
    const observed=pref.read();
    if((observed.status==='known'||observed.status==='default')&&observed.brightness===v&&emit('ready',v))return {status:'observed',brightness:v};
   }
   emit('unknown');return {status:'unknown'};
  }catch(_){if(current())emit('unknown');return {status:'unknown'};}
  finally{busy=false;}
 }
 function close(source,b){if(!exact(source,b)||busy)return false;closed=true;return channel.close();}
 return Object.freeze({change,close,pulse:(source,b)=>exact(source,b),snapshot:(source,b)=>exact(source,b)?Object.freeze({id:channel.id,seq:revision,kind}):null});
}
module.exports={createSettingsBinding};
