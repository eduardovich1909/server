'use strict';
// Configuration-only, non-activating metadata. No GTA asset, model/fuel
// relationship, pump tariff or location is assumed. No type-specific sale.
const {refuelCost}=require('./fuel');
const FUEL_TYPES=Object.freeze(['Regular','Plus','Premium','Diesel','Electro']);
const safeKey=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v)&&!/\s/.test(v);
const safeStationId=v=>typeof v==='string'&&/^[a-z][a-z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const safeModel=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v)&&!/\s/.test(v);
const name=v=>typeof v==='string'&&v.length>0&&v.length<=100&&v.trim()===v&&!/[\x00-\x1f\x7f<>]/.test(v);
const exactKeys=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(obj,k));
function createFuelCatalog(raw){
  if(!exactKeys(raw,['stations','models'])||!Array.isArray(raw.stations)||raw.stations.length<1||raw.stations.length>64||
    !Array.isArray(raw.models)||raw.models.length>512)return null;
  const stations=new Map(),numbers=new Set(),models=new Map();
  for(const s of raw.stations){
    if(!exactKeys(s,['id','name','displayNumber','logoKey','fuels'])||!safeStationId(s.id)||stations.has(s.id)||!name(s.name)||!safeKey(s.logoKey)||
      !Number.isInteger(s.displayNumber)||s.displayNumber<1||s.displayNumber>raw.stations.length||numbers.has(s.displayNumber)||
      !Array.isArray(s.fuels)||s.fuels.length!==FUEL_TYPES.length)return null;
    const fuels=new Map();
    for(const f of s.fuels){
      if(!exactKeys(f,['type','available','pricePerLitre'])||!FUEL_TYPES.includes(f.type)||fuels.has(f.type)||typeof f.available!=='boolean'||
        (f.pricePerLitre!==null&&(!f.available||f.type==='Electro'||refuelCost(1000,f.pricePerLitre)===null)))return null;
      fuels.set(f.type,Object.freeze({type:f.type,available:f.available,pricePerLitre:f.pricePerLitre}));
    }
    numbers.add(s.displayNumber);
    stations.set(s.id,Object.freeze({id:s.id,name:s.name,displayNumber:s.displayNumber,logoKey:s.logoKey,
      fuels:Object.freeze(FUEL_TYPES.map(type=>fuels.get(type)))}));
  }
  for(const m of raw.models){
    if(!exactKeys(m,['model','name','manufacturerLogoKey','recommendedFuel'])||!safeModel(m.model)||models.has(m.model)||
      !name(m.name)||!safeKey(m.manufacturerLogoKey)||!FUEL_TYPES.includes(m.recommendedFuel))return null;
    models.set(m.model,Object.freeze({model:m.model,name:m.name,manufacturerLogoKey:m.manufacturerLogoKey,recommendedFuel:m.recommendedFuel}));
  }
  // Both IDs must come from trusted station/ownership observations in the
  // future adapter; this resolver itself has no live authorization semantics.
  function read(stationId,model){
    const station=stations.get(stationId);
    return station?Object.freeze({station,vehicle:models.get(model)||null}):null;
  }
  return Object.freeze({read});
}
module.exports={FUEL_TYPES,createFuelCatalog};
