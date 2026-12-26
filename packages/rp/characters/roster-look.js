'use strict';
// Closed presentation-only contract. No event registration, DB connection,
// wardrobe initialization, draft/selection mutation, camera or native setter.
// Trusted host must provide the actual authenticated pre-spawn session object,
// the already-initialized character store connection and positive send result.
const {randomBytes}=require('crypto');
const {performance}=require('perf_hooks');
const monotonic=performance.now.bind(performance);
const {characterId,requestId,personName}=require('./domain');
const {validate}=require('../appearance/catalog');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const ownerOk=v=>typeof v==='string'&&v.length>0&&v.length<=128;
const idOk=v=>{try{return characterId(v)===v&&!/[\r\n]/.test(v);}catch(_){return false;}};
const keyOk=v=>{try{return requestId(v)===v&&!/[\r\n]/.test(v);}catch(_){return false;}};
const epochOk=v=>typeof v==='string'&&v.length===32&&!/[^a-f0-9]/.test(v);
const fields=['id','slot','firstName','lastName'];
function roster(rows){
 if(!Array.isArray(rows)||rows.length>2)return null;
 const ids=new Set(),slots=new Set(),out=[];
 for(const r of rows){
  if(!exact(r,fields)||!idOk(r.id)||![1,2].includes(r.slot)||ids.has(r.id)||slots.has(r.slot))return null;
  try{if(personName(r.firstName)!==r.firstName||personName(r.lastName)!==r.lastName)return null;}catch(_){return null;}
  ids.add(r.id);slots.add(r.slot);out.push(Object.freeze({id:r.id,slot:r.slot,firstName:r.firstName,lastName:r.lastName}));
 }
 return Object.freeze(out);
}
async function readSavedLook(connection,owner,id){
 if(!ownerOk(owner)||!idOk(id)||typeof connection?.query!=='function')return null;
 try{
  // No left-join default, DDL or wardrobe(): missing schema/row is unknown.
  const result=await connection.query('SELECT p.rev,p.face,p.hair,p.tone,p.kit,p.advanced FROM regal_characters c JOIN regal_appearance_v1 p ON p.character_id=c.id WHERE c.id=$1 AND c.owner_id=$2',[id,owner]);
  if(!Array.isArray(result?.rows)||result.rows.length!==1)return null;
  const row=result.rows[0];
  if(!exact(row,['rev','face','hair','tone','kit','advanced'])||!Number.isInteger(row.rev)||row.rev<1||row.rev>2147483647||
     row.advanced!==null&&(!row.advanced||typeof row.advanced!=='object'||Array.isArray(row.advanced)))return null;
  const look=validate({face:row.face,hair:row.hair,tone:row.tone,kit:row.kit,...(row.advanced===null?{}:{advanced:row.advanced})});
  if(look.advanced){Object.freeze(look.advanced.features);Object.freeze(look.advanced);}
  return Object.freeze({rev:row.rev,look:Object.freeze(look)});
 }catch(_){return null;}
}
function createRosterLook({getScope,now=Date.now,synchronousRevocation=false}={}){
 // An operator promise is not native proof. Uninstalled hosts must wire close
 // before all scope transitions; arbitrary getters cannot be made atomic.
 if(synchronousRevocation!==true||typeof getScope!=='function'||typeof now!=='function')throw TypeError('Invalid roster look host');
 const records=new WeakMap(),inflight=new WeakMap();let count=0;
 const stamp=()=>{try{const t=now();return Number.isSafeInteger(t)&&t>=0?t:null;}catch(_){return null;}};
 function scopeMatches(p,r,s,busyAllowed=false){
  const revoked=()=>{if(records.get(p)===r)records.delete(p);return false;};
  try{
   if(!s||records.get(p)!==r||s!==r.scope||s.owner!==r.owner||s.blocked!==null||s.selected!==null||s.draft||
      !busyAllowed&&s.busy!==false||s.characters!==r.rows)return revoked();
   const actual=roster(s.characters);
   return !!actual&&actual.length===r.cards.length&&actual.every((c,i)=>fields.every(k=>c[k]===r.cards[i][k]))||revoked();
  }catch(_){return revoked();}
 }
 function current(p,r,busyAllowed=false){
  try{return scopeMatches(p,r,getScope(p),busyAllowed);}
  catch(_){return scopeMatches(p,r,null,busyAllowed);}
 }
 function close(p){records.delete(p);}
 // Call only for correlated ready list response, with the exact actual
 // session.characters and existing connection. send(frame) must synchronously
 // report true only after issuing that actual roster frame to the player.
 function publish(p,scope,connection,send){
  if(!p||typeof p!=='object')return false;
  close(p);
  if(!scope||!ownerOk(scope.owner)||typeof connection?.query!=='function'||typeof send!=='function')return false;
  const cards=roster(scope.characters);if(!cards)return false;
  const r={scope,owner:scope.owner,rows:scope.characters,cards,connection,rosterKey:randomBytes(16).toString('hex'),ready:false,seen:new Set(),selection:null};
  records.set(p,r);
  try{
   if(!current(p,r,true)||send(Object.freeze({rosterKey:r.rosterKey,characters:cards}))!==true||!current(p,r,true))return false;
   r.ready=true;return true;
  }catch(_){return false;}
  finally{if(!r.ready&&records.get(p)===r)close(p);}
 }
 // Only the host's explicit chosen-card event invokes choose, never hover.
 // Deliver synchronously at the final guard; do not return a raw DTO for
 // a caller to send later after the scope may have changed.
 async function choose(p,input,deliver){
  const r=records.get(p),previous=r?.selection;
  if(!r?.ready||!current(p,r)||typeof deliver!=='function'||!exact(input,['rosterKey','characterId','requestId'])||
     !epochOk(input.rosterKey)||input.rosterKey!==r.rosterKey||!keyOk(input.requestId)||!idOk(input.characterId)||
     !r.cards.some(c=>c.id===input.characterId)||r.seen.has(input.requestId))return false;
  if(r.seen.size>=64){close(p);return false;}
  const startedAt=monotonic(),start=stamp();
  // Trusted scope/clock callbacks may synchronously reenter this controller.
  // Never overwrite a selection established during those callbacks.
  if(start===null||r.selection!==previous||!current(p,r)||r.selection!==previous||!scopeMatches(p,r,r.scope)||r.seen.has(input.requestId))return false;
  if(r.seen.size>=64){close(p);return false;}
  const selected={requestId:input.requestId,characterId:input.characterId,start};
  r.seen.add(selected.requestId);r.selection=selected;
  const valid=()=>{
   if(records.get(p)!==r||r.selection!==selected||!current(p,r))return false;
   // Bounded bracket: observe scope, sample host time, reconfirm actual
   // scope. Do not loop over externally supplied callbacks. The independent
   // technical elapsed clock also covers time spent inside the last getter.
   // A host must revoke synchronously on *every* scope transition, even
   // inside a callback; no getter can prove arbitrary unannounced ABA.
   const time=stamp();
   if(time===null||time<start||time-start>8000||records.get(p)!==r||r.selection!==selected||!current(p,r))return false;
   const elapsed=monotonic()-startedAt;
   return Number.isFinite(elapsed)&&elapsed>=0&&elapsed<=8000&&scopeMatches(p,r,r.scope)&&r.selection===selected;
  };
  const send=look=>{
   if(!valid())return false;
   try{deliver(Object.freeze({status:look?'ready':'unavailable',requestId:selected.requestId,characterId:selected.characterId,...(look||{})}));return true;}
   catch(_){return false;}
  };
  // New selection supersedes a pending read but cannot fan out SQL. Keep the
  // in-flight reservation even when a roster is closed or replaced.
  if(inflight.has(p)||count>=4)return send(null);
  inflight.set(p,selected);count++;
  try{if(!valid())return false;return send(await readSavedLook(r.connection,r.owner,selected.characterId));}
  finally{if(inflight.get(p)===selected)inflight.delete(p);count--;}
 }
 return Object.freeze({publish,choose,close});
}
module.exports={readSavedLook,createRosterLook};
