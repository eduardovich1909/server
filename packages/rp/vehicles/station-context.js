'use strict';
// Shared private station geometry and actual owned-driver binding. No price,
// GTA defaults, native operations, SQL or remote handling.
const {vehicleId}=require('./ownership');
const {isWithin}=require('../inventory/world-proximity');
const stationId=v=>typeof v==='string'&&/^[a-z][a-z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const playerObject=p=>p&&typeof p==='object';
const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
function normalizeStationLocations(raw){
  if(!Array.isArray(raw)||raw.length<1||raw.length>64)return null;
  const stations=[],ids=new Set();
  for(const entry of raw){
    if(!entry||!stationId(entry.id)||ids.has(entry.id)||!validPoint(entry.point)||
      !Number.isFinite(entry.radius)||entry.radius<=0||entry.radius>100)return null;
    const {x,y,z,dimension}=entry.point,point=Object.freeze({x,y,z,dimension});
    if(stations.some(s=>s.point.dimension===dimension&&Math.hypot(s.point.x-x,s.point.y-y,s.point.z-z)<=s.radius+entry.radius))return null;
    ids.add(entry.id);stations.push(Object.freeze({id:entry.id,point,radius:entry.radius}));
  }
  return Object.freeze(stations);
}
function createStationObserver(stations,readDriver){
  return p=>{
    try{
      if(!playerObject(p))return null;
      const d=readDriver(p);
      if(!d||!d.identity||typeof d.identity!=='object'||!d.generation||typeof d.generation!=='object'||
        typeof d.identity.owner!=='string'||d.identity.owner.length<1||d.identity.owner.length>128||
        typeof d.identity.characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(d.identity.characterId)||/\s/.test(d.identity.characterId)||
        Number(d.identity.characterId)>2147483647||!vehicleId(d.vehicleId)||/\s/.test(d.vehicleId))return null;
      const position={...d.position,dimension:d.dimension};
      if(!validPoint(position))return null;
      const station=stations.find(s=>isWithin(position,s.point,s.radius));
      return station?{identity:d.identity,generation:d.generation,vehicleId:d.vehicleId,owner:d.identity.owner,characterId:d.identity.characterId,station}:null;
    }catch(_err){return null;}
  };
}
const sameStationDriver=(a,b)=>!!a&&!!b&&a.identity===b.identity&&a.generation===b.generation&&
  a.owner===b.owner&&a.characterId===b.characterId&&a.vehicleId===b.vehicleId&&a.station===b.station;
module.exports={normalizeStationLocations,createStationObserver,sameStationDriver};
