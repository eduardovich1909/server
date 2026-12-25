'use strict';
const {listOwned,readOwned,vehicleId}=require('../vehicles/ownership');
const {isScope}=require('./identity');
const PAGE=25;
const canonicalId=(v,zero=false)=>vehicleId(v,zero)&&!/\s/.test(v);
const validRow=v=>v&&canonicalId(v.id)&&typeof v.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v.model)&&!/\s/.test(v.model)&&
  typeof v.label==='string'&&v.label.length>=1&&v.label.length<=96&&[...v.label].length<=48;
function live(check){try{return typeof check==='function'&&check()===true;}catch(_){return false;}}
// Optional trusted projection of the SAME existing vehicle
// lifecycle's stateForOwned; absence or unknown output is not "stored".
// Registry state is not proof of native presence/location or parking status.
async function projection(scope,row,readState){
  let registryState='unknown';
  try{if(typeof readState==='function'){
    const state=await readState(scope.owner,scope.characterId,row.id);
    if(['stored','active','busy','unavailable'].includes(state))registryState=state;
  }}catch(_){}
  return {model:row.model,label:row.label,registryState,routeEnabled:false,deliveryEnabled:false};
}
// The ownership domain alone is authoritative. This helper does not migrate,
// provision, spawn, read cash, classify models or create a vehicle lifecycle.
async function readGaragePage(c,scope,after,current,readState){
  if(!isScope(scope)||!canonicalId(after,true))return {code:'invalid'};
  if(!live(current))return {code:'denied'};
  try{
    const result=await listOwned(c,scope.owner,scope.characterId,after);
    if(!live(current))return {code:'denied'};
    if(!result||!Array.isArray(result.vehicles)||result.vehicles.length>PAGE)return {code:'unknown'};
    let last=after;const rows=[];
    for(const row of result.vehicles){
      if(!live(current))return {code:'denied'};
      if(!validRow(row)||BigInt(row.id)<=BigInt(last))return {code:'unknown'};
      last=row.id;rows.push({id:row.id,...await projection(scope,row,readState)});
      if(!live(current))return {code:'denied'};
    }
    if(result.nextCursor!==null&&(rows.length!==PAGE||result.nextCursor!==last))return {code:'unknown'};
    return live(current)?{code:'ready',rows,nextCursor:result.nextCursor}:{code:'denied'};
  }catch(_){return live(current)?{code:'unknown'}:{code:'denied'};}
}
// Only the lifecycle's exact observed row invokes this helper; no public ID.
async function readGarageVehicle(c,scope,observed,current,readState){
  if(!isScope(scope)||!observed||!canonicalId(observed.id))return {code:'invalid'};
  if(!live(current))return {code:'denied'};
  try{
    const row=await readOwned(c,scope.owner,scope.characterId,observed.id);
    if(!live(current))return {code:'denied'};
    if(!row)return {code:'unavailable'};
    if(!validRow(row)||row.id!==observed.id||row.model!==observed.model)return {code:'stale'};
    const vehicle=await projection(scope,row,readState);
    return live(current)?{code:'vehicle',vehicle}:{code:'denied'};
  }catch(_){return live(current)?{code:'unknown'}:{code:'denied'};}
}
module.exports={readGaragePage,readGarageVehicle};
