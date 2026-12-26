'use strict';
// Private QA-only mutual consent evidence. No registration, persistence,
// contact authority, native presentation claim or production capability.
const {preflight}=require('../qa/selected-proof');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {isScope}=require('./identity');
const LIFE=5000,MAX=4;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const opaque=()=>Object.freeze({});
function createQaContactConsent(mp,o={}){
 const {env,config,proof,qaAccepted,radius,getSelectedIdentity,getGeneration,isIdentityReady,canShare,now}=o;
 const qa=preflight(env,config,proof),pool=mp?.players;
 if(qaAccepted!==true||!qa||!Number.isFinite(radius)||radius<=0||radius>100||
  typeof pool?.at!=='function'||typeof pool.exists!=='function'||
  [getSelectedIdentity,getGeneration,isIdentityReady,canShare,now].some(f=>typeof f!=='function'))return null;
 const active=new Set(),byActor=new WeakMap();
 let busy=false,high=-1;
 const held=r=>active.has(r)&&byActor.get(r.a.player)===r&&byActor.get(r.b.player)===r;
 function retire(r){
  if(!active.delete(r))return false;
  for(const x of [r.a,r.b])if(byActor.get(x.player)===r)byActor.delete(x.player);
  r.ticket=null;r.proof=null;return true;
 }
 function tick(){
  let t;try{t=now();}catch(_){}
  if(!Number.isSafeInteger(t)||t<0||t<high){
   for(const r of active)retire(r);return null;
  }
  high=t;for(const r of active)if(r.until!==null&&t>=r.until)retire(r);
  return t;
 }
 function operate(fn,otherwise){
  if(busy)return otherwise;busy=true;
  try{return fn();}catch(_){return otherwise;}finally{busy=false;}
 }
 function native(r,x){
  try{
   const p=x.player,id=x.id;
   const exact=()=>held(r)&&Number.isSafeInteger(id)&&id>=0&&p.id===id&&pool.at(id)===p&&p.id===id&&pool.exists(p)===true&&p.id===id&&pool.at(id)===p&&p.id===id;
   if(!exact())return false;
   const health=p.health,vehicle=p.vehicle;
   return Number.isFinite(health)&&health>0&&vehicle===null&&exact();
  }catch(_){return false;}
 }
 function capture(r,x){
  if(!native(r,x))return false;
  const i=getSelectedIdentity(x.player),g=getGeneration(x.player);
  if(!isScope(i)||!qa.allows(i.owner)||!object(g)||!native(r,x))return false;
  x.identity=i;x.generation=g;x.owner=i.owner;x.characterId=i.characterId;
  return scope(r,x);
 }
 function scope(r,x){
  if(!native(r,x))return false;
  const i=getSelectedIdentity(x.player),g=getGeneration(x.player);
  return i===x.identity&&g===x.generation&&i.owner===x.owner&&i.characterId===x.characterId&&qa.allows(i.owner)&&native(r,x);
 }
 function captured(r){return [r.a,r.b].every(x=>x.identity&&x.identity.owner===x.owner&&x.identity.characterId===x.characterId&&native(r,x));}
 function scopes(r){return scope(r,r.a)&&scope(r,r.b)&&scope(r,r.a)&&scope(r,r.b)&&captured(r);}
 function points(r){
  if(!native(r,r.a)||!native(r,r.b))return null;
  const a=interactionOrigin(r.a.player),b=interactionOrigin(r.b.player);
  if(!isWithin(a,b,radius)||!native(r,r.a)||!native(r,r.b))return null;
  return [a,b];
 }
 const same=(a,b)=>!!a&&!!b&&a.every((p,i)=>['x','y','z','dimension'].every(k=>p[k]===b[i][k]));
 function ready(r,x){return held(r)&&isIdentityReady(x.player,x.identity)===true&&scopes(r);}
 function policy(r){return held(r)&&canShare(r.a.player,r.b.player,r.a.identity,r.b.identity)===true&&scopes(r);}
 function current(r){
  if(tick()===null||!held(r)||!scopes(r))return false;
  const a=r.a,b=r.b;
  if(!ready(r,a)||!ready(r,b)||!policy(r)||!ready(r,a)||!ready(r,b))return false;
  // The clock, policy and native observations are separate callbacks. Recheck
  // the deadline and both scopes after policy, then sample the same geometry
  // across a further clock/scope check. No continuous presence claim.
  const before=points(r);
  if(!before||tick()===null||!held(r)||!scopes(r))return false;
  const after=points(r);
  if(!same(before,after)||tick()===null||!held(r)||!scopes(r))return false;
  // Reconfirm both actors and pair policy in reverse readiness order at
  // settlement. Earlier successful callbacks are not a permission snapshot.
  // Trusted observers must also synchronously invalidate on EVERY readiness/
  // policy loss, even a withdrawal restored between our bounded observations.
  if(!ready(r,b)||!ready(r,a)||!policy(r)||!ready(r,b)||!ready(r,a)||!policy(r))return false;
  if(tick()===null||!held(r)||!scopes(r))return false;
  // A selected observer can itself cross the deadline; sample time once more
  // after it and verify native membership/geometry and captured fields.
  return tick()!==null&&held(r)&&captured(r)&&same(after,points(r));
 }
 function offer(a,b,...extra){return operate(()=>{
  if(extra.length||!object(a)||!object(b)||a===b)return null;
  const aId=a.id,bId=b.id;
  const t=tick();
  if(t===null||t>Number.MAX_SAFE_INTEGER-LIFE||active.size>=MAX||byActor.has(a)||byActor.has(b))return null;
  const r={a:{player:a,id:aId},b:{player:b,id:bId},until:t+LIFE,ticket:opaque(),proof:null,phase:'offering'};
  active.add(r);byActor.set(a,r);byActor.set(b,r);
  try{
   if(!capture(r,r.a)||!capture(r,r.b)||r.a.id===r.b.id||r.a.owner===r.b.owner||r.a.characterId===r.b.characterId||
    [...active].some(other=>other!==r&&[other.a.owner,other.b.owner].some(owner=>owner===r.a.owner||owner===r.b.owner))||
    !current(r))return null;
   r.phase='offered';return r.ticket;
  }finally{if(r.phase!=='offered')retire(r);}
 },null);}
 function confirm(actor,ticket,...extra){return operate(()=>{
  const r=object(actor)?byActor.get(actor):null;
  if(extra.length||!r||r.b.player!==actor||r.phase!=='offered'||r.ticket!==ticket)return null;
  r.phase='confirming';r.ticket=null;
  try{
   if(!current(r))return null;
   r.proof=opaque();r.phase='confirmed';return r.proof;
  }finally{if(r.phase!=='confirmed')retire(r);}
 },null);}
 // Consume ONLY a fresh exact pair's internal evidence, not permission to
 // write anything. A future trusted adapter must separately authorize writes.
 function consume(a,b,proof,...extra){return operate(()=>{
  const r=object(a)?byActor.get(a):null;
  if(extra.length||!r||r.a.player!==a||r.b.player!==b||r.phase!=='confirmed'||r.proof!==proof)return false;
  r.phase='consuming';r.proof=null;
  try{return current(r);}finally{retire(r);}
 },false);}
 function cancel(actor,cap,...extra){
  const r=object(actor)?byActor.get(actor):null;
  return !extra.length&&!!r&&object(cap)&&(r.ticket===cap||r.proof===cap)&&retire(r);
 }
 // Trusted lifecycle/readiness owner calls synchronously upon any loss.
 // Invalidation intentionally works during a guarded/reentrant callback.
 function invalidate(actor,...extra){
  const r=object(actor)?byActor.get(actor):null;return !extra.length&&!!r&&retire(r);
 }
 // A policy loss may concern a pair rather than a single actor; do not allow
 // an unrelated pair to revoke a current offer. Only trusted host calls this.
 function invalidatePolicy(a,b,...extra){
  const r=object(a)?byActor.get(a):null;
  return !extra.length&&!!r&&((r.a.player===a&&r.b.player===b)||(r.b.player===a&&r.a.player===b))&&retire(r);
 }
 return Object.freeze({offer,confirm,consume,cancel,invalidate,invalidateReadiness:invalidate,invalidatePolicy});
}
module.exports={createQaContactConsent};
