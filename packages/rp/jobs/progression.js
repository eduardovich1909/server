'use strict';
// Eligibility only. This module never creates a vehicle, grants a license,
// increases XP, or advertises a route/batch not yet implemented.
const DEFAULT_THRESHOLDS=Object.freeze({courier:100,senior:400,forwarder:1000});
const ids=['trainee','courier','senior','forwarder'];
const labels=['Стажёр','Курьер','Старший курьер','Экспедитор'];
function normalizeThresholds(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==3||!['courier','senior','forwarder'].every(k=>Object.prototype.hasOwnProperty.call(raw,k))||![raw.courier,raw.senior,raw.forwarder].every(x=>Number.isSafeInteger(x)&&x>0&&x<=1000000000)||
    raw.courier>=raw.senior||raw.senior>=raw.forwarder)return null;
  return Object.freeze({courier:raw.courier,senior:raw.senior,forwarder:raw.forwarder});
}
// The release default is used only when the operator omitted the setting.
// A malformed explicit override must not silently revert to easier ranks.
function rankOptions(env){
  const raw=env?.REGAL_DELIVERY_RANK_THRESHOLDS;
  if(raw===undefined)return DEFAULT_THRESHOLDS;
  if(typeof raw!=='string'||raw.length===0||raw.length>512)return null;
  try{return normalizeThresholds(JSON.parse(raw));}catch(_){return null;}
}
function rankForXp(xp,raw=DEFAULT_THRESHOLDS){
  const cfg=normalizeThresholds(raw);
  if(!cfg||typeof xp!=='string'||!/^(?:0|[1-9][0-9]{0,99})$/.test(xp))return null;
  const n=BigInt(xp),limits=[0,cfg.courier,cfg.senior,cfg.forwarder];
  let i=0;while(i<3&&n>=BigInt(limits[i+1]))i++;
  return {id:ids[i],label:labels[i],level:i+1,minXp:String(limits[i]),nextXp:i<3?String(limits[i+1]):null};
}
async function readRank(c,owner,id,thresholds=DEFAULT_THRESHOLDS){
  const cfg=normalizeThresholds(thresholds);
  if(!cfg)return null;
  // One authoritative query already used for delivery payouts and reports.
  // Lazy import avoids a module initialization cycle with shifts.js.
  const xp=await require('./parcels').professionXp(c,owner,id),rank=rankForXp(xp,cfg);
  return rank?{xp,rank}:null;
}
async function readProgression(c,owner,id,thresholds=DEFAULT_THRESHOLDS){
  const progress=await readRank(c,owner,id,thresholds);
  if(!progress)return null;
  const {xp,rank}=progress;
  let categories=[];
  // Older/migration-50 only profiles still support walking. No implicit
  // migration or invented license; a partially applied schema fails closed.
  if((await c.query('SELECT version FROM regal_migrations WHERE version=52')).rows.length){
    categories=(await require('../driving-school/licenses').listLicenses(c,owner,id)).map(x=>x.category);
  }
  return {xp,rank,walk:true,scooter:categories.includes('A'),van:rank.level===4&&categories.includes('B'),
    city:rank.level>=2,maxBatch:rank.level===4?5:rank.level===3?3:1};
}
function transportDenial(profile,transport){
  if(!profile)return 'denied';
  if(transport==='scooter')return profile.scooter?null:'licenseRequired';
  if(transport==='van')return profile.rank.level<4?'rankRequired':profile.van?null:'licenseRequired';
  return 'invalid';
}
// Server-configured distance is straight-line, not a road-length claim.
function routeScope(route,cityEnabled=false){
  const n=Math.hypot(route.pickup.x-route.dropoff.x,route.pickup.y-route.dropoff.y,route.pickup.z-route.dropoff.z);
  if(n<=750)return 'local';
  return cityEnabled===true&&n<=8000&&['documents','parcel'].includes(route.type)?'city':null;
}
function cityDenial(profile,transport){
  if(transport==='walk')return 'transportRequired';
  if(!profile?.city)return 'rankRequired';
  return transportDenial(profile,transport);
}
module.exports={routeScope,cityDenial,DEFAULT_THRESHOLDS,normalizeThresholds,rankOptions,rankForXp,readRank,readProgression,transportDenial};
