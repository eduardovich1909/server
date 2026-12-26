'use strict';
// Private typed quote and distinct explicit typed payment factory. Estimate
// mode remains nonredeemable. No native operation or default policy. NEVER
// send either quote to legacy refuel/pay.
const {randomBytes}=require('crypto');
const {createFuelCatalog,FUEL_TYPES}=require('./fuel-profile');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const {readOwned}=require('./ownership');
const {readFuel,refuelCost,refuelBounds}=require('./fuel');
const {readCash}=require('../economy/cash');
const {readTypedContents}=require('./typed-fuel-contents');
const {typedRefuelAt}=require('./typed-refuel');
const {createTypedRefuelIntents}=require('./typed-refuel-intents');
const TTL=30000,MAX_PENDING=4,clock=()=>Number(process.hrtime.bigint()/1000000n);
const liquid=t=>FUEL_TYPES.includes(t)&&t!=='Electro';
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const validVersion=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
const positiveMl=v=>Number.isInteger(v)&&v>0&&v<=2147483647;
function createTypedFuelPolicy(input,storageMode='legacy-liquid-ml'){
  if(!input||typeof input!=='object'||!['legacy-liquid-ml','typed-liquid-ml'].includes(storageMode))return null;
  const {catalog:raw,policy:p}=input,catalog=createFuelCatalog(raw);
  if(!catalog||!keys(p,['version','models','stations'])||!validVersion(p.version)||
    !Array.isArray(p.models)||p.models.length>512||!Array.isArray(p.stations)||p.stations.length>64)return null;
  const models=new Map(),stations=new Map(),version=p.version;
  const firstStation=raw.stations[0].id;
  for(const m of p.models){
    if(!keys(m,['model','storage','eligibleTypes'])||models.has(m.model)||!Array.isArray(m.eligibleTypes)||
      m.eligibleTypes.length>4||new Set(m.eligibleTypes).size!==m.eligibleTypes.length||[...m.eligibleTypes].some(t=>!liquid(t)))return null;
    const vehicle=catalog.read(firstStation,m.model)?.vehicle;
    if(!vehicle)return null;
    if(vehicle.recommendedFuel==='Electro'){
      if(m.storage!=='electro-unconfigured'||m.eligibleTypes.length)return null;
    }else if(m.storage!==storageMode)return null;
    models.set(m.model,Object.freeze({storage:m.storage,eligibleTypes:Object.freeze([...m.eligibleTypes])}));
  }
  for(const s of p.stations){
    if(!keys(s,['stationId','offers'])||stations.has(s.stationId)||!Array.isArray(s.offers)||s.offers.length>4)return null;
    const profile=catalog.read(s.stationId);
    if(!profile)return null;
    const offers=new Map();
    for(const offer of s.offers){
      if(!keys(offer,['type','pricePerLitre'])||!liquid(offer.type)||offers.has(offer.type)||refuelCost(1000,offer.pricePerLitre)===null)return null;
      const row=profile.station.fuels.find(f=>f.type===offer.type);
      if(!row.available||row.pricePerLitre!==offer.pricePerLitre)return null;
      offers.set(offer.type,offer.pricePerLitre);
    }
    stations.set(s.stationId,offers);
  }
  function read(stationId,model,type){
    const profile=catalog.read(stationId,model),m=models.get(model),price=stations.get(stationId)?.get(type);
    const recommended=profile?.vehicle&&FUEL_TYPES.includes(type)?profile.vehicle.recommendedFuel===type:null;
    const eligible=!!profile?.vehicle&&m?.storage===storageMode&&m.eligibleTypes.includes(type)&&price!==undefined;
    return Object.freeze({recommended,eligible,pricePerLitre:eligible?price:null,storage:m?.storage??null});
  }
  return Object.freeze({version,read,hasStation:id=>!!catalog.read(id)});
}
function createTypedFuelQuotes(config){return createQuoteSession(config,false);}
function createTypedPaymentQuotes(config){return createQuoteSession(config,true);}
function createQuoteSession({catalog,locations,policy:raw,readDriver,db,now=clock,durableIntents=false},payable){
  const policy=createTypedFuelPolicy({catalog,policy:raw},payable?'typed-liquid-ml':'legacy-liquid-ml'),stations=normalizeStationLocations(locations);
  if(!policy||!stations||stations.length!==catalog.stations.length||stations.some(s=>!policy.hasStation(s.id))||
    typeof readDriver!=='function'||!db||typeof db.query!=='function'||typeof now!=='function')throw new TypeError('Invalid typed fuel quote');
  const intents=payable&&durableIntents===true?createTypedRefuelIntents(db):null;
  const observe=createStationObserver(stations,readDriver),sessions=new WeakMap(),pending=new WeakSet(),actors=new Set();
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}}
  function current(p,s){
    const t=time();
    if(sessions.get(p)!==s||t===null||t<s.lastTime||t>=s.expiresAt||!sameStationDriver(observe(p),s))return false;
    s.lastTime=t;return true;
  }
  const actor=s=>JSON.stringify([s.owner,s.characterId]);
  const busy=(p,k)=>pending.has(p)||actors.has(k)||actors.size>=MAX_PENDING;
  function begin(p,k){pending.add(p);actors.add(k);}
  function finish(p,k){pending.delete(p);actors.delete(k);}
  async function readTerms(p,s){
    if(!current(p,s))return {code:'denied'};
    const owned=await readOwned(db,s.owner,s.characterId,s.vehicleId);
    if(!current(p,s)||!owned||owned.id!==s.vehicleId)return {code:'denied'};
    const terms=policy.read(s.station.id,owned.model,s.type);
    if(!terms.eligible)return {code:'ineligible'};
    const tank=await (payable?readTypedContents(db,s):readFuel(db,s));
    if(!current(p,s))return {code:'denied'};
    if(!tank)return {code:'uninitialized'};
    if(payable&&(tank.kind!=='typed'||tank.type!==s.type||tank.policyVersion!==policy.version))return {code:'ineligible'};
    if(!positiveMl(tank.capacityMl)||!Number.isInteger(tank.remainingMl)||tank.remainingMl<0||tank.remainingMl>tank.capacityMl)return {code:'unavailable'};
    const balance=await readCash(db,s.owner,s.characterId);
    if(!current(p,s))return {code:'denied'};
    const bounds=refuelBounds(tank.capacityMl-tank.remainingMl,terms.pricePerLitre,balance);
    if(!bounds)return {code:'unavailable'};
    const expectedCost=refuelCost(s.quantityMl,terms.pricePerLitre);
    if(expectedCost===null||s.quantityMl>bounds.maxQuantityMl)return {code:'bounds'};
    return {code:'quoted',model:owned.model,tank,balance,terms,bounds,expectedCost};
  }
  function dto(s,d){
    return Object.freeze({code:'quoted',quoteId:s.quoteId,type:s.type,quantityMl:s.quantityMl,policyVersion:policy.version,
      recommended:d.terms.recommended,eligible:true,pricePerLitre:d.terms.pricePerLitre,expectedCost:d.expectedCost,
      bounds:Object.freeze({...d.bounds}),expiresAt:s.expiresAt,purchaseEnabled:payable});
  }
  async function issue(p,type,quantityMl,...extra){
    if(extra.length||!p||typeof p!=='object'||!liquid(type)||!positiveMl(quantityMl))return {code:'invalid'};
    const d=observe(p),t=time();if(!d||t===null)return {code:'denied'};
    const k=actor(d);if(busy(p,k))return {code:'busy'};
    const s={...d,type,quantityMl,quoteId:randomBytes(16).toString('hex'),lastTime:t,expiresAt:t+TTL};
    sessions.set(p,s);begin(p,k);
    try{
      const data=await readTerms(p,s);
      if(!current(p,s))return {code:'denied'};
      if(data.code!=='quoted')return data;
      s.data=data;return dto(s,data);
    }catch(_err){return {code:'unavailable'};}
    finally{if(!s.data&&sessions.get(p)===s)sessions.delete(p);finish(p,k);}
  }
  // Revalidation, not a claim, authorization or payment. Stored snapshots are
  // estimates; exact changes invalidate the old quote rather than updating it.
  async function validate(p,quoteId,...extra){
    if(extra.length||!p||typeof p!=='object'||!token(quoteId))return {code:'invalid'};
    const s=sessions.get(p);
    if(!s||s.quoteId!==quoteId)return {code:'denied'};
    const k=actor(s);if(busy(p,k))return {code:'busy'};
    if(s.claimed||!s.data||!current(p,s)){sessions.delete(p);return {code:'denied'};}
    let keep=false;begin(p,k);
    try{
      const d=await readTerms(p,s);
      if(!current(p,s))return {code:'denied'};
      if(d.code==='denied'||d.code==='unavailable')return {code:d.code};
      if(d.code!=='quoted'||d.model!==s.data.model||d.balance!==s.data.balance||
        d.tank.capacityMl!==s.data.tank.capacityMl||d.tank.remainingMl!==s.data.tank.remainingMl||
        d.expectedCost!==s.data.expectedCost||d.terms.pricePerLitre!==s.data.terms.pricePerLitre)return {code:'stale'};
      keep=true;return dto(s,d);
    }catch(_err){return {code:'unavailable'};}
    finally{if(!keep&&sessions.get(p)===s)sessions.delete(p);finish(p,k);}
  }
  async function pay(p,quoteId,...extra){
    if(extra.length||!p||typeof p!=='object'||!token(quoteId))return {code:'invalid'};
    const s=sessions.get(p);
    if(!s||s.quoteId!==quoteId)return {code:'denied'};
    const k=actor(s);if(busy(p,k))return {code:'busy'};
    if(s.claimed)return {code:'unknown'};
    if(!s.data||!current(p,s))return {code:'denied'};
    s.claimed=true;begin(p,k);
    try{
      const d=await readTerms(p,s);
      if(!current(p,s))return {code:'denied'};
      if(d.code!=='quoted'||d.model!==s.data.model||d.balance!==s.data.balance||
        d.tank.capacityMl!==s.data.tank.capacityMl||d.tank.remainingMl!==s.data.tank.remainingMl||
        d.expectedCost!==s.data.expectedCost||d.terms.pricePerLitre!==s.data.terms.pricePerLitre)return {code:'stale'};
      const terms={owner:s.owner,characterId:s.characterId,vehicleId:s.vehicleId,
        operationKey:'typedrefuel:station:'+quoteId,stationId:s.station.id,model:d.model,policyVersion:policy.version,
        type:s.type,quantityMl:s.quantityMl,pricePerLitre:d.terms.pricePerLitre,expectedCost:d.expectedCost,
        expectedRemainingMl:d.tank.remainingMl,expectedCapacityMl:d.tank.capacityMl,expectedBalance:d.balance};
      const guard=()=>current(p,s);
      if(!intents)return await typedRefuelAt(db,terms,guard);
      const reserved=await intents.reserve(terms,guard);
      if(reserved.code!=='reserved')return reserved;
      return guard()?await intents.pay(reserved.attempt,guard):{code:'unknown'};
    }catch(_err){return {code:'unknown'};}
    finally{finish(p,k);}
  }
  return payable?{issue,validate,pay,close:p=>sessions.delete(p)}:{issue,validate,close:p=>sessions.delete(p)};
}
module.exports={createTypedFuelPolicy,createTypedFuelQuotes,createTypedPaymentQuotes};
