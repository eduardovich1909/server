'use strict';
// Pure operator labeling of a supplied QA observation. This validates a
// candidate record, not origin authenticity, native clearance or an active
// site profile. No filesystem, DB, native calls, events or registration.
const PURPOSES=Object.freeze(['fleeca-branch','fleeca-atm','fuel-point','school-kiosk','school-slot','school-checkpoint','dealer','delivery-office','delivery-warehouse']);
const MUST_MODEL=new Set(['fleeca-branch','school-kiosk','school-slot','delivery-office']);
const CONFIRMED=['observationConfirmed','labelConfirmed','purposeConfirmed','modelConfirmed','radiusConfirmed','clearanceConfirmed'];
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function record(v,keys){
 if(!object(v)||Reflect.ownKeys(v).length!==keys.length)return null;
 const rows=[];
 for(const k of keys){
  const d=Object.getOwnPropertyDescriptor(v,k);
  if(!d||!Object.prototype.hasOwnProperty.call(d,'value')||!d.enumerable)return null;
  rows.push([k,d.value]);
 }
 return Object.fromEntries(rows);
}
const sha=v=>typeof v==='string'&&[40,64].includes(v.length)&&!/[^a-f0-9]/.test(v);
const coord=v=>Number.isFinite(v)&&Math.abs(v)<=100000;
const label=v=>typeof v==='string'&&v.length>=1&&v.length<=48&&/^[a-z][a-z0-9_-]*$/.test(v)&&!/[\r\n]/.test(v);
const model=v=>typeof v==='string'&&v.length>=1&&v.length<=64&&!/[^a-z0-9_]/.test(v);
function validateSiteEvidence(input){
 try{
  const base=record(input,['expectedWrapperBuildSha','observation','attestation']);
  if(!base||!sha(base.expectedWrapperBuildSha))return null;
  const o=record(base.observation,['version','source','wrapperBuildSha','observedTick','position','heading']),
   a=record(base.attestation,['label','purpose','model','radius',...CONFIRMED]);
  if(!o||!a||
   o.version!==1||o.source!=='rage-server-observed'||o.wrapperBuildSha!==base.expectedWrapperBuildSha||
   !Number.isSafeInteger(o.observedTick)||o.observedTick<0||!Number.isFinite(o.heading)||o.heading<0||o.heading>=360)return null;
  const p=record(o.position,['x','y','z','dimension']);
  if(!p||![p.x,p.y,p.z].every(coord)||!Number.isSafeInteger(p.dimension)||p.dimension<0)return null;
  if(!label(a.label)||!PURPOSES.includes(a.purpose)||
   !Number.isFinite(a.radius)||a.radius<=0||a.radius>100||!CONFIRMED.every(k=>a[k]===true)||
   a.model!==null&&!model(a.model)||MUST_MODEL.has(a.purpose)&&a.model===null||a.purpose==='fleeca-atm'&&a.model!==null)return null;
  // Copy only exact known fields. No operator-supplied replacement coordinates,
  // no derived radius/model/label, no actor identity or private evidence token.
  const observation=Object.freeze({version:1,source:o.source,wrapperBuildSha:o.wrapperBuildSha,observedTick:o.observedTick,
   position:Object.freeze({x:p.x,y:p.y,z:p.z,dimension:p.dimension}),heading:o.heading});
  const attestation=Object.freeze({label:a.label,purpose:a.purpose,model:a.model,radius:a.radius,
   ...Object.fromEntries(CONFIRMED.map(k=>[k,true]))});
  return Object.freeze({version:1,kind:'operator-site-candidate',nativeAccepted:false,observation,attestation});
 }catch(_){return null;}
}
module.exports={validateSiteEvidence};
