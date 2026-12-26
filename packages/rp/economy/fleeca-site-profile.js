'use strict';
// Closed configuration and owned registry. No actual coordinates/model/clock
// default, native factory, boot, database, public event or payment.
const {normalizeFleecaLocations}=require('./fleeca-access');
const {isWithin}=require('../inventory/world-proximity');
const profiles=new WeakSet(),installed=new WeakMap(),registries=new WeakSet();
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const shape=(v,keys)=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const id=v=>typeof v==='string'&&v.length>=1&&v.length<=48&&/^[a-z][a-z0-9_.:-]*$/.test(v)&&!/[\r\n]/.test(v);
const dimension=v=>Number.isSafeInteger(v)&&v>=0;
const coord=v=>Number.isFinite(v)&&Math.abs(v)<=100000;
const point=v=>shape(v,['x','y','z','dimension'])&&[v.x,v.y,v.z].every(coord)&&dimension(v.dimension);
const radius=v=>Number.isFinite(v)&&v>0&&v<=100;
const heading=v=>Number.isFinite(v)&&v>=0&&v<360;
const model=v=>typeof v==='string'&&v.length>=1&&v.length<=64&&/^[a-z0-9_]+$/.test(v)&&!/[\r\n]/.test(v);
const overlaps=(a,b)=>a.point.dimension===b.point.dimension&&Math.hypot(a.point.x-b.point.x,a.point.y-b.point.y,a.point.z-b.point.z)<=a.radius+b.radius;
function normalizeProfile(raw){
 if(!shape(raw,['locations','reservations'])||!Array.isArray(raw.locations)||!Array.isArray(raw.reservations)||raw.reservations.length>256)return null;
 const locations=normalizeFleecaLocations(raw.locations);if(!locations)return null;
 const rows=[];
 for(let i=0;i<locations.length;i++){
  const site=locations[i],entry=raw.locations[i],branch=site.kind==='branch';
  if(!shape(entry,branch?['id','kind','point','radius','npc']:['id','kind','point','radius'])||!point(entry.point))return null;
  if(branch&&(!shape(entry.npc,['role','model','heading'])||entry.npc.role!=='bank-clerk'||!model(entry.npc.model)||!heading(entry.npc.heading)))return null;
  rows.push(Object.freeze({...site,...(branch?{npc:Object.freeze({...entry.npc})}:{})}));
 }
 const reservations=[],ids=new Set(rows.map(r=>r.id));
 for(const r of raw.reservations){
  if(!shape(r,['id','point','radius'])||!id(r.id)||ids.has(r.id)||!point(r.point)||!radius(r.radius))return null;
  ids.add(r.id);const value=Object.freeze({id:r.id,point:Object.freeze({...r.point}),radius:r.radius});
  if(rows.some(site=>overlaps(site,value)))return null;
  reservations.push(value);
 }
 const profile=Object.freeze({locations:Object.freeze(rows),reservations:Object.freeze(reservations)});
 profiles.add(profile);return profile;
}
function createSiteProfile(raw){try{return normalizeProfile(raw);}catch(_){return null;}}
const nativeId=v=>object(v)&&Number.isSafeInteger(v.id)&&v.id>=0;
const hash=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295&&v!==0?v>>>0:null;
function createOwnedRegistry({profile,nativeAccepted,adapter,readGameTime:clock}={}){
 if(!profiles.has(profile)||nativeAccepted!==true||!object(adapter)||installed.has(adapter)||typeof clock!=='function'||
  ['snapshot','at','exists','resolveModel','createNpc','observeNpc','destroyNpc'].some(k=>typeof adapter[k]!=='function'))return null;
 // Reserve an exact owner before invoking any trusted allocation/preflight callback.
 const owner=Object.freeze({});installed.set(adapter,owner);
 function releaseOwner(){if(installed.get(adapter)===owner)installed.delete(adapter);}
 function time(){
  try{const t=clock();return shape(t,['hour','minute'])&&Number.isInteger(t.hour)&&t.hour>=0&&t.hour<24&&
   Number.isInteger(t.minute)&&t.minute>=0&&t.minute<60?Object.freeze({hour:t.hour,minute:t.minute}):null;}catch(_){return null;}
 }
 if(!time()){releaseOwner();return null;}
 const plans=[];
 try{
  for(const site of profile.locations)if(site.kind==='branch'){
   const modelHash=hash(adapter.resolveModel(site.npc.model));if(modelHash===null){releaseOwner();return null;}
   plans.push(Object.freeze({id:site.id,point:site.point,radius:site.radius,role:site.npc.role,model:site.npc.model,modelHash,heading:site.npc.heading}));
  }
 }catch(_){releaseOwner();return null;}
 let active=true,completed=false,cleaning=false,registry;const owned=new Map();
 function exact(entry){try{return nativeId(entry.entity)&&entry.entity.id===entry.nativeId&&adapter.at(entry.nativeId)===entry.entity&&adapter.exists(entry.entity)===true;}catch(_){return false;}}
 function observed(entry){
  if(!exact(entry))return false;
  try{
   const n=adapter.observeNpc(entry.entity),p=n&&n.position;
   return !!n&&!!p&&[p.x,p.y,p.z].every(coord)&&dimension(n.dimension)&&
    hash(n.modelHash)===entry.plan.modelHash&&n.heading===entry.plan.heading&&
    isWithin({...p,dimension:n.dimension},entry.plan.point,entry.plan.radius)&&exact(entry);
  }catch(_){return false;}
 }
 function snapshot(){
  const rows=adapter.snapshot();if(!Array.isArray(rows)||rows.length>4096)throw Error('NPC snapshot unavailable');
  const seen=new Map();
  for(const p of rows){
   if(!nativeId(p)||seen.has(p.id)||adapter.at(p.id)!==p||adapter.exists(p)!==true)throw Error('NPC snapshot unavailable');
   seen.set(p.id,p);
  }
  return seen;
 }
 function cleanup(){
  if(completed)return true;
  if(cleaning||installed.get(adapter)!==owner)return false;
  active=false;if(registry)registries.delete(registry);cleaning=true;let complete=true;
  for(const [key,entry] of owned){
   // Never destroy an entity that replaced a previously owned native ID.
   try{
    if(adapter.at(entry.nativeId)!==entry.entity){owned.delete(key);continue;}
    if(!exact(entry)){complete=false;continue;}
    adapter.destroyNpc(entry.entity);
    if(adapter.at(entry.nativeId)===entry.entity){complete=false;continue;}
    owned.delete(key);
   }catch(_){complete=false;}
  }
  if(complete){completed=true;releaseOwner();}
  cleaning=false;return complete;
 }
 try{
  for(const plan of plans){
   const before=snapshot(),entity=adapter.createNpc(plan);
   // The trusted factory must create a new native entity; never adopt an
   // existing object or a reused native ID in the pre-allocation snapshot.
   if(!nativeId(entity)||before.has(entity.id)||[...owned.values()].some(r=>r.entity===entity||r.nativeId===entity.id))throw Error('Unowned Fleeca NPC');
   const entry={plan,entity,nativeId:entity.id,valid:true};
   if(!exact(entry))throw Error('Unowned Fleeca NPC');
   owned.set(plan.id,entry);
   if(!observed(entry))throw Error('Invalid Fleeca NPC');
  }
 }catch(_){cleanup();return null;}
 function getBranchNpc(siteId,...extra){
  if(!active||extra.length)return null;
  const entry=owned.get(siteId);if(!entry||!entry.valid)return null;
  if(!observed(entry)){entry.valid=false;return null;}
  return entry.entity;
 }
 registry=Object.freeze({locations:profile.locations,getBranchNpc,readGameTime:()=>active?time():null,dispose:cleanup});
 registries.add(registry);return registry;
}
module.exports={createSiteProfile,createOwnedRegistry,isOwnedRegistry:registry=>registries.has(registry)};
