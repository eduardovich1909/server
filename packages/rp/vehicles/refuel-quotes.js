'use strict';
// Private quote/payment foundation. No migration, remote, timer,
// native action or station defaults. Caller supplies already prepared fuel DB.
const {randomBytes}=require('crypto');
const {readFuel,refuelCost,refuelAt}=require('./fuel');
const {vehicleId}=require('./ownership');
const {isWithin}=require('../inventory/world-proximity');
const TTL=30000,MAX_PENDING=4;
const stationId=v=>typeof v==='string'&&/^[a-z][a-z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const playerObject=p=>p&&typeof p==='object';
const ml=(v,min)=>Number.isInteger(v)&&v>=min&&v<=2147483647;
const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function normalizeStations(raw){
  if(!Array.isArray(raw)||raw.length<1||raw.length>64)return null;
  const stations=[],ids=new Set();
  for(const entry of raw){
    if(!entry||!stationId(entry.id)||ids.has(entry.id)||!validPoint(entry.point)||
      !Number.isFinite(entry.radius)||entry.radius<=0||entry.radius>100||refuelCost(1000,entry.pricePerLitre)===null)return null;
    const {x,y,z,dimension}=entry.point,point=Object.freeze({x,y,z,dimension});
    if(stations.some(s=>s.point.dimension===dimension&&Math.hypot(s.point.x-x,s.point.y-y,s.point.z-z)<=s.radius+entry.radius))return null;
    ids.add(entry.id);stations.push(Object.freeze({id:entry.id,point,radius:entry.radius,pricePerLitre:entry.pricePerLitre}));
  }
  return Object.freeze(stations);
}
function createRefuelQuotes({stations:raw,readDriver,db,now=clock}){
  const stations=normalizeStations(raw);
  if(!stations||typeof readDriver!=='function'||!db||typeof db.query!=='function'||typeof now!=='function')throw new TypeError('Invalid refuel quote configuration');
  const byId=new Map(stations.map(s=>[s.id,s])),sessions=new WeakMap(),pendingPlayers=new WeakSet(),pendingActors=new Set();
  // readDriver must be the authoritative garage observeDriver, never a remote
  // payload. Identity and generation are opaque references unique per lifetime.
  function observe(p){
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
  }
  function time(){
    try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}
  }
  function current(p,s){
    if(sessions.get(p)!==s)return false;
    const t=time(),d=observe(p);
    if(t===null||t<s.lastTime||t>=s.expiresAt||!d||d.identity!==s.identity||d.generation!==s.generation||
      d.owner!==s.owner||d.characterId!==s.characterId||d.vehicleId!==s.vehicleId||d.station!==s.station){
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
