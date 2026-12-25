'use strict';
// Private quote/payment foundation. No migration, remote, timer,
// native action or station defaults. Caller supplies already prepared fuel DB.
const {randomBytes}=require('crypto');
const {readFuel,refuelCost,refuelAt}=require('./fuel');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const TTL=30000,MAX_PENDING=4;
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const playerObject=p=>p&&typeof p==='object';
const ml=(v,min)=>Number.isInteger(v)&&v>=min&&v<=2147483647;
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function normalizeStations(raw){
  const locations=normalizeStationLocations(raw);
  if(!locations||raw.some(s=>refuelCost(1000,s.pricePerLitre)===null))return null;
  return Object.freeze(locations.map((s,i)=>Object.freeze({...s,pricePerLitre:raw[i].pricePerLitre})));
}
function createRefuelQuotes({stations:raw,readDriver,db,now=clock}){
  const stations=normalizeStations(raw);
  if(!stations||typeof readDriver!=='function'||!db||typeof db.query!=='function'||typeof now!=='function')throw new TypeError('Invalid refuel quote configuration');
  const byId=new Map(stations.map(s=>[s.id,s])),sessions=new WeakMap(),pendingPlayers=new WeakSet(),pendingActors=new Set();
  // readDriver must be the authoritative garage observeDriver, never a remote
  // payload. Identity and generation are opaque references unique per lifetime.
  const observe=createStationObserver(stations,readDriver);
  function time(){
    try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}
  }
  function current(p,s){
    if(sessions.get(p)!==s)return false;
    const t=time(),d=observe(p);
    if(t===null||t<s.lastTime||t>=s.expiresAt||!sameStationDriver(d,s)){
      sessions.delete(p);return false;
    }
    s.lastTime=t;
    return true;
  }
  function available(p){const d=observe(p);return d?d.station.id:null;}
  async function issue(p,id,quantityMl,...extra){
    const station=byId.get(id);
    if(extra.length||!station||!ml(quantityMl,1))return {code:'invalid'};
    const expectedCost=refuelCost(quantityMl,station.pricePerLitre);
    if(expectedCost===null)return {code:'invalid'};
    const d=observe(p),t=time();
    if(!d||d.station!==station||t===null)return {code:'denied'};
    const actor=JSON.stringify([d.owner,d.characterId]);
    if(pendingPlayers.has(p)||pendingActors.has(actor)||pendingActors.size>=MAX_PENDING)return {code:'busy'};
    const quoteId=randomBytes(16).toString('hex');
    const s={...d,quoteId,expiresAt:t+TTL,lastTime:t,terms:null,claimed:false};
    sessions.set(p,s);pendingPlayers.add(p);pendingActors.add(actor);
    try{
      const terms=Object.freeze({owner:d.owner,characterId:d.characterId,vehicleId:d.vehicleId,stationId:id,quantityMl,
        pricePerLitre:station.pricePerLitre,expectedCost,operationKey:'refuel:station:'+quoteId});
      const state=await readFuel(db,terms);
      if(!current(p,s))return {code:'denied'};
      if(!state)return {code:'uninitialized'};
      if(!ml(state.capacityMl,1)||!ml(state.remainingMl,0)||state.remainingMl>state.capacityMl)return {code:'unavailable'};
      if(quantityMl>state.capacityMl-state.remainingMl)return {code:'capacity'};
      s.terms=terms;
      return {code:'quoted',quoteId,stationId:id,quantityMl,pricePerLitre:station.pricePerLitre,expectedCost,expiresAt:s.expiresAt};
    }catch(_err){return {code:'unavailable'};}
    finally{
      pendingPlayers.delete(p);pendingActors.delete(actor);
      if(!s.terms&&sessions.get(p)===s)sessions.delete(p);
    }
  }
  // One-time handoff to the private payment path. The returned guard remains
  // callable around awaits; it is not proof of continuous presence. Claim
  // alone performs no mutation; only pay uses the guarded transaction.
  function claim(p,quoteId,...extra){
    if(extra.length||!token(quoteId)||!playerObject(p))return null;
    const s=sessions.get(p);
    if(!s||s.quoteId!==quoteId||s.claimed||!s.terms||!current(p,s))return null;
    s.claimed=true;
    return Object.freeze({terms:s.terms,current:()=>current(p,s)});
  }
  // Only this factory can claim its exact quote. A replay is never another
  // payment. On an unknown transport result use the scoped receipt reader.
  async function pay(p,quoteId,...extra){
    if(extra.length||!token(quoteId)||!playerObject(p))return {code:'invalid'};
    const s=sessions.get(p);
    if(!s||s.quoteId!==quoteId)return {code:'denied'};
    const actor=JSON.stringify([s.owner,s.characterId]);
    if(pendingPlayers.has(p)||pendingActors.has(actor)||pendingActors.size>=MAX_PENDING)return {code:'busy'};
    if(s.claimed)return {code:'unknown'};
    const intent=claim(p,quoteId);
    if(!intent)return {code:'denied'};
    pendingPlayers.add(p);pendingActors.add(actor);
    try{
      const result=await refuelAt(db,intent.terms,intent.current);
      // A lost session during COMMIT cannot undo a committed payment. Never
      // expose its receipt to a different current identity; settle by exact key.
      return result.code==='denied'||intent.current()?result:{code:'unknown'};
    }catch(_err){return {code:'unknown'};}
    finally{pendingPlayers.delete(p);pendingActors.delete(actor);}
  }
  return {available,issue,claim,pay,close:p=>sessions.delete(p)};
}
module.exports={normalizeStations,createRefuelQuotes};
