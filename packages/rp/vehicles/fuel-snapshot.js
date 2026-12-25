'use strict';
// Private read-only view; no reservation/quote/typed sale. Caller must use
// actual garage.observeDriver and already prepared server-side connection.
const {createFuelCatalog}=require('./fuel-profile');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const {readOwned}=require('./ownership');
const {readFuel,refuelBounds}=require('./fuel');
const {readCash}=require('../economy/cash');
const MAX_PENDING=4,DEADLINE_MS=8000;
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const validCash=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=9007199254740991n;
const validTank=s=>s&&Number.isInteger(s.capacityMl)&&s.capacityMl>0&&s.capacityMl<=2147483647&&
  Number.isInteger(s.remainingMl)&&s.remainingMl>=0&&s.remainingMl<=s.capacityMl;
function createFuelSnapshot({catalog:raw,locations,readDriver,db,now=clock}){
  const catalog=createFuelCatalog(raw),stations=normalizeStationLocations(locations);
  if(!catalog||!stations||stations.length!==raw.stations.length||stations.some(s=>!catalog.read(s.id))||
    typeof readDriver!=='function'||!db||typeof db.query!=='function'||typeof now!=='function')throw new TypeError('Invalid fuel snapshot configuration');
  const observe=createStationObserver(stations,readDriver),requests=new WeakMap(),pending=new WeakSet(),actors=new Set();
  function time(){
    try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-DEADLINE_MS?t:null;}catch(_err){return null;}
  }
  function current(p,s){
    const t=time();
    if(requests.get(p)!==s||t===null||t<s.lastTime||t>=s.deadline||!sameStationDriver(observe(p),s))return false;
    s.lastTime=t;return true;
  }
  async function read(p,...extra){
    if(extra.length||!p||typeof p!=='object')return {code:'invalid'};
    const d=observe(p),t=time();if(!d||t===null)return {code:'denied'};
    const actor=JSON.stringify([d.owner,d.characterId]);
    if(pending.has(p)||actors.has(actor)||actors.size>=MAX_PENDING)return {code:'busy'};
    const s={...d,lastTime:t,deadline:t+DEADLINE_MS};
    requests.set(p,s);pending.add(p);actors.add(actor);
    try{
      const owned=await readOwned(db,s.owner,s.characterId,s.vehicleId);
      if(!current(p,s)||!owned||owned.id!==s.vehicleId)return {code:'denied'};
      const profile=catalog.read(s.station.id,owned.model),model=profile.vehicle;
      const recommendedFuel=model?.recommendedFuel??null;
      // No liquid state or quantity is projected for unknown/Electro models.
      const liquid=recommendedFuel!==null&&recommendedFuel!=='Electro';
      let tank=null;
      if(liquid){
        const f=await readFuel(db,s);
        if(!current(p,s))return {code:'denied'};
        if(f&&!validTank(f))return {code:'unavailable'};
        tank=f;
      }
      const balance=await readCash(db,s.owner,s.characterId);
      if(!current(p,s))return {code:'denied'};
      if(!validCash(balance))return {code:'unavailable'};
      const {name,displayNumber,logoKey}=profile.station;
      const vehicle={name:model?.name??owned.label,manufacturerLogoKey:model?.manufacturerLogoKey??null,recommendedFuel};
      const fuels=profile.station.fuels.map(f=>{
        const recommended=recommendedFuel===null?null:recommendedFuel===f.type;
        // Bounds are an arithmetic estimate for the recommended liquid only,
        // not a compatibility policy or a type-specific purchase capability.
        const bounds=tank&&recommended&&f.available&&f.pricePerLitre!==null?
          refuelBounds(tank.capacityMl-tank.remainingMl,f.pricePerLitre,balance):null;
        return {...f,recommended,bounds};
      });
      return {code:'ready',station:{name,displayNumber,logoKey},vehicle,tank,balance,fuels,purchaseEnabled:false};
    }catch(_err){return {code:'unavailable'};}
    finally{if(requests.get(p)===s)requests.delete(p);pending.delete(p);actors.delete(actor);}
  }
  return {read,close:p=>requests.delete(p)};
}
module.exports={createFuelSnapshot};
