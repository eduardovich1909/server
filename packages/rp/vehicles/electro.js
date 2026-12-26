'use strict';
// Closed energy-only initialization and nonredeemable estimate. No default unit,
// tariff, model, station, native provider, payment or consumption.
const fs=require('fs'),path=require('path'),{createHash}=require('crypto');
const {prepareFuel}=require('./fuel'),{readCash,prepareCash}=require('../economy/cash');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const int=(n,min=0)=>Number.isInteger(n)&&n>=min&&n<=2147483647;
const key=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
const unit=v=>key(v)&&!/^(ml|l|litres?|liters?|millilitres?|milliliters?)$/i.test(v);
const model=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v)&&!/\s/.test(v);
const money=(v,positive=false)=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=9007199254740991n&&(!positive||v!=='0');
function normalized(raw){
  if(!exact(raw,['version','models','stations'])||!key(raw.version)||!Array.isArray(raw.models)||!raw.models.length||raw.models.length>512||
    !Array.isArray(raw.stations)||!raw.stations.length||raw.stations.length>64)return null;
  const models=new Map();
  for(const m of raw.models){
    if(!exact(m,['model','unit','tariffUnit','unitsPerTariffUnit','capacityUnits'])||!model(m.model)||models.has(m.model)||!unit(m.unit)||!unit(m.tariffUnit)||
      !int(m.unitsPerTariffUnit,1)||!int(m.capacityUnits,1))return null;
    models.set(m.model,{model:m.model,unit:m.unit,tariffUnit:m.tariffUnit,unitsPerTariffUnit:m.unitsPerTariffUnit,capacityUnits:m.capacityUnits});
  }
  const locations=normalizeStationLocations(raw.stations);if(!locations)return null;
  const stations=[];
  for(const s of raw.stations){
    if(!exact(s,['id','point','radius','offers'])||!exact(s.point,['x','y','z','dimension'])||
      !Array.isArray(s.offers)||!s.offers.length||s.offers.length>models.size)return null;
    const offers=new Map();
    for(const o of s.offers){if(!exact(o,['model','pricePerTariffUnit'])||!models.has(o.model)||offers.has(o.model)||!money(o.pricePerTariffUnit,true))return null;
      offers.set(o.model,{model:o.model,pricePerTariffUnit:o.pricePerTariffUnit});}
    const l=locations.find(x=>x.id===s.id);stations.push({...l,offers:[...offers.values()].sort(byModel)});
  }
  return {version:raw.version,models:[...models.values()].sort(byModel),stations:stations.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)};
}
const byModel=(a,b)=>a.model<b.model?-1:a.model>b.model?1:0;
const digest=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
function electroPolicyDigest(raw){try{const p=normalized(raw);return p?digest(p):null;}catch(_e){return null;}}
const policies=new WeakMap();
function createElectroPolicy(raw,approvedDigest){
  try{const p=normalized(raw);if(!p||approvedDigest!==digest(p))return null;
    const policy=Object.freeze({version:p.version,digest:approvedDigest,locations:normalizeStationLocations(p.stations),
      read:(station,model)=>{const m=p.models.find(x=>x.model===model),o=p.stations.find(x=>x.id===station)?.offers.find(x=>x.model===model);
        return m&&o?Object.freeze({...m,pricePerTariffUnit:o.pricePerTariffUnit}):null;}});
    policies.set(policy,p);return policy;}catch(_e){return null;}
}
function energyCost(quantity,scale,price){
  if(!int(quantity,1)||!int(scale,1)||!money(price,true))return null;
  const cost=BigInt(quantity)*BigInt(price),denom=BigInt(scale);return cost%denom===0n&&cost/denom<=9007199254740991n?String(cost/denom):null;
}
function energyBounds(headroom,scale,price,balance){
  if(!int(headroom)||!int(scale,1)||!money(price,true)||!money(balance))return null;
  const denom=BigInt(scale),p=BigInt(price);let a=denom,b=p;while(b){const r=a%b;a=b;b=r;}
  const step=denom/a,limit=BigInt(balance)*denom/p,head=BigInt(headroom),max=(head<limit?head:limit)/step*step;
  return {headroomUnits:headroom,stepUnits:Number(step),maxQuantityUnits:Number(max),maxCost:String(max*p/denom),full:head>0n&&head===max};
}
async function prepareElectro(c){
  await prepareFuel(c);await prepareCash(c);
  const sql=fs.readFileSync(path.join(__dirname,'120_vehicle_electro.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=120')).rows.length)return;
    for(const s of sql.split('-- statement').map(x=>x.trim()).filter(Boolean))await t.query(s);
    await t.query('INSERT INTO regal_migrations(version) VALUES(120)');
  });
}
async function prepareElectroUsage(c){
  await prepareElectro(c);
  const sql=fs.readFileSync(path.join(__dirname,'123_vehicle_electro_usage.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=123')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(x=>x.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(123)');
  });
}
const revision=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(v)&&!/\s/.test(v)&&Number(v)<=2147483647;
const cols='policy_version AS "policyVersion",policy_digest AS "policyDigest",model_key AS model,unit,tariff_unit AS "tariffUnit",units_per_tariff_unit AS "unitsPerTariffUnit",capacity_units AS "capacityUnits",initial_units AS "initialUnits",native_revision AS "nativeRevision"';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function createElectroHost({policy:raw,approvedDigest,nativeReadAccepted,garage,getIdentity,canCharge,observeEnergy,verifyEnergy,db,now=clock,usageObservations=false,verifyConsumption}={}){
  const policy=createElectroPolicy(raw,approvedDigest);
  if(!policy||nativeReadAccepted!==true||!garage||typeof garage.observeDriver!=='function'||[getIdentity,canCharge,observeEnergy,verifyEnergy,now].some(x=>typeof x!=='function')||
    !db||typeof db.query!=='function'||typeof db.tx!=='function')throw new TypeError('Missing accepted energy proof or operator policy');
  if(usageObservations===true&&typeof verifyConsumption!=='function')throw new TypeError('Missing accepted consumption verifier');
  const config=policies.get(policy),pending=new Set(),players=new WeakSet();
  const observe=createStationObserver(policy.locations,p=>{
    const i=getIdentity(p),d=garage.observeDriver(p);
    return i&&d&&d.identity===i&&canCharge(p,d)===true&&getIdentity(p)===i?d:null;
  });
  function time(){try{const n=now();return Number.isSafeInteger(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER-8000?n:null;}catch(_e){return null;}}
  async function run(p,quantity,initialize,usageAction=null,expectedRevision=null){
    const original=observe(p),start=time();if(!original||start===null)return {code:'denied'};
    const actor=JSON.stringify([original.owner,original.characterId]);
    if(players.has(p)||pending.has(actor)||pending.size>=4)return {code:'busy'};
    players.add(p);pending.add(actor);let last=start,revoked=false,written=false,finalVerify=null;
    function check(){const t=time();
      if(revoked||t===null||t<last||t-start>=8000||!sameStationDriver(original,observe(p))){revoked=true;throw new Error('Energy context revoked');}
      last=t;
    }
    function sample(terms){
      check();
      const scope=Object.freeze({identity:original.identity,generation:original.generation,vehicleId:original.vehicleId,model:terms.model,
        policyVersion:policy.version,policyDigest:policy.digest,unit:terms.unit,tariffUnit:terms.tariffUnit,unitsPerTariffUnit:terms.unitsPerTariffUnit,capacityUnits:terms.capacityUnits});
      const source=observeEnergy(p,scope);
      const proof=source&&Object.freeze({...source});
      if(!exact(proof,['kind','revision','unit','tariffUnit','unitsPerTariffUnit','capacityUnits','remainingUnits'])||proof.kind!=='confirmed'||!key(proof.revision)||
        ['unit','tariffUnit','unitsPerTariffUnit','capacityUnits'].some(k=>proof[k]!==terms[k])||!int(proof.remainingUnits)||proof.remainingUnits>terms.capacityUnits||
        verifyEnergy(p,scope,proof)!==true)return null;
      check();return {revision:proof.revision,remainingUnits:proof.remainingUnits};
    }
    try{const result=await db.tx(async tx=>{
      let accepted=null,terms=null;
      const q=async(sql,args)=>{check();const r=await tx.query(sql,args);check();return r;};
      if(!(await q('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[original.owner,original.characterId])).rows[0])return {code:'denied'};
      const owned=(await q('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[original.characterId,original.vehicleId])).rows[0];
      if(!owned)return {code:'denied'};
      terms=policy.read(original.station.id,owned.model);if(!terms)return {code:'ineligible'};
      accepted=sample(terms);if(!accepted)return {code:'unavailable'};
      const verify=()=>{const fresh=sample(terms);if(!fresh||fresh.revision!==accepted.revision||fresh.remainingUnits!==accepted.remainingUnits)throw new Error('Energy evidence changed');};
      finalVerify=verify;
      const kind=(await q('SELECT kind FROM regal_vehicle_storage_kinds WHERE vehicle_id=$1::bigint',[original.vehicleId])).rows[0];
      if(kind&&kind.kind!=='energy')return {code:'conflict'};
      const before=(await q('SELECT '+cols+' FROM regal_vehicle_energy_storage WHERE vehicle_id=$1::bigint FOR UPDATE',[original.vehicleId])).rows[0];
      const matched=before&&before.policyVersion===policy.version&&before.policyDigest===policy.digest&&before.model===owned.model&&
        ['unit','tariffUnit','unitsPerTariffUnit','capacityUnits'].every(k=>before[k]===terms[k]);
      const state={kind:'energy',policyVersion:policy.version,unit:terms.unit,tariffUnit:terms.tariffUnit,unitsPerTariffUnit:terms.unitsPerTariffUnit,
        capacityUnits:terms.capacityUnits,remainingUnits:accepted.remainingUnits,current:false};
      if(before&&!matched)return {code:'conflict'};
      const prepared=(await q('SELECT version FROM regal_migrations WHERE version=123')).rows.length!==0;
      if(usageObservations===true&&!prepared)return {code:'unavailable'};
      const latest=before&&prepared?(await q('SELECT revision::text AS revision,native_revision AS "nativeRevision",remaining_units AS "remainingUnits" FROM regal_vehicle_energy_usage WHERE vehicle_id=$1::bigint ORDER BY revision DESC LIMIT 1',[original.vehicleId])).rows[0]:null;
      const prior=before&&(latest||{revision:'0',nativeRevision:before.nativeRevision,remainingUnits:before.initialUnits});
      if(latest&&usageObservations!==true)return {code:'stale'};
      if(usageAction){
        if(!before)return {code:'uninitialized'};
        if(usageAction==='read'){
          if(prior.nativeRevision!==accepted.revision||prior.remainingUnits!==accepted.remainingUnits)return {code:'stale'};
          verify();return {code:'observed',state:{...state,revision:prior.revision}};
        }
        if(expectedRevision!==prior.revision)return {code:'stale'};
        if(accepted.revision===prior.nativeRevision)return accepted.remainingUnits===prior.remainingUnits?
          {code:'unchanged',state:{...state,revision:prior.revision}}:{code:'conflict'};
        if(accepted.remainingUnits>prior.remainingUnits)return {code:'increase'};
        if(accepted.revision===before.nativeRevision||(await q('SELECT 1 FROM regal_vehicle_energy_usage WHERE vehicle_id=$1::bigint AND native_revision=$2',[original.vehicleId,accepted.revision])).rows.length)return {code:'conflict'};
        const next=Number(prior.revision)+1;if(!int(next,1))return {code:'conflict'};
        // Separate trusted proof that the exact transition is consumption, not an unverified charge/measurement.
        const scope=Object.freeze({identity:original.identity,generation:original.generation,vehicleId:original.vehicleId,model:owned.model,
          policyVersion:policy.version,policyDigest:policy.digest,unit:terms.unit,tariffUnit:terms.tariffUnit,unitsPerTariffUnit:terms.unitsPerTariffUnit,capacityUnits:terms.capacityUnits});
        const transition=Object.freeze({previousRevision:prior.revision,previousNativeRevision:prior.nativeRevision,previousUnits:prior.remainingUnits,
          nativeRevision:accepted.revision,remainingUnits:accepted.remainingUnits,consumedUnits:prior.remainingUnits-accepted.remainingUnits});
        const confirm=()=>{verify();if(verifyConsumption(p,scope,transition)!==true)throw new Error('Consumption evidence unaccepted');check();};
        confirm();finalVerify=confirm;written=true;
        await q('INSERT INTO regal_vehicle_energy_usage(vehicle_id,revision,previous_revision,native_revision,previous_units,remaining_units,consumed_units) VALUES($1,$2,$3,$4,$5,$6,$7)',
          [original.vehicleId,next,Number(prior.revision),accepted.revision,prior.remainingUnits,accepted.remainingUnits,transition.consumedUnits]);
        confirm();return {code:'recorded',state:{...state,revision:String(next)}};
      }
      if(before&&(initialize?(before.initialUnits!==accepted.remainingUnits||before.nativeRevision!==accepted.revision):(prior.remainingUnits!==accepted.remainingUnits||prior.nativeRevision!==accepted.revision)))return {code:'stale'};
      if(!initialize){
        if(!before)return {code:'uninitialized'};
        const balance=await readCash({query:q},original.owner,original.characterId);verify();
        const bounds=energyBounds(terms.capacityUnits-accepted.remainingUnits,terms.unitsPerTariffUnit,terms.pricePerTariffUnit,balance),
          cost=energyCost(quantity,terms.unitsPerTariffUnit,terms.pricePerTariffUnit);
        if(!bounds||cost===null||quantity>bounds.maxQuantityUnits)return {code:'bounds'};
        return {code:'estimated',type:'Electro',policyVersion:policy.version,unit:terms.unit,tariffUnit:terms.tariffUnit,unitsPerTariffUnit:terms.unitsPerTariffUnit,
          quantityUnits:quantity,pricePerTariffUnit:terms.pricePerTariffUnit,expectedCost:cost,bounds,purchaseEnabled:false};
      }
      if(before){verify();return {code:'replayed',state};}
      const inserted=(await q('INSERT INTO regal_electro_policies(version,digest,manifest) VALUES($1,$2,$3) ON CONFLICT(version) DO NOTHING RETURNING version',
        [policy.version,policy.digest,JSON.stringify(config)])).rows[0];
      if(inserted){for(const m of config.models)await q('INSERT INTO regal_electro_models(version,model_key,unit,tariff_unit,units_per_tariff_unit,capacity_units) VALUES($1,$2,$3,$4,$5,$6)',
        [policy.version,m.model,m.unit,m.tariffUnit,m.unitsPerTariffUnit,m.capacityUnits]);}
      else{const stored=(await q('SELECT digest,manifest FROM regal_electro_policies WHERE version=$1',[policy.version])).rows[0];if(!stored||stored.digest!==policy.digest||stored.manifest!==JSON.stringify(config))return {code:'conflict'};}
      verify();written=true;
      await q('INSERT INTO regal_vehicle_energy_storage(vehicle_id,character_id,model_key,policy_version,policy_digest,unit,tariff_unit,units_per_tariff_unit,capacity_units,initial_units,native_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [original.vehicleId,original.characterId,owned.model,policy.version,policy.digest,terms.unit,terms.tariffUnit,terms.unitsPerTariffUnit,terms.capacityUnits,accepted.remainingUnits,accepted.revision]);
      verify();check();return {code:'initialized',state};
    });check();if(['initialized','replayed','estimated','observed','recorded','unchanged'].includes(result.code))finalVerify();return result;}catch(e){return {code:written?'unknown':revoked?'denied':'unavailable'};}
    finally{players.delete(p);pending.delete(actor);}
  }
  return Object.freeze({initialize:(p,...extra)=>extra.length?Promise.resolve({code:'invalid'}):run(p,null,true),
    estimate:(p,quantity,...extra)=>extra.length||!int(quantity,1)?Promise.resolve({code:'invalid'}):run(p,quantity,false),
    ...(usageObservations===true?{readUsage:(p,...extra)=>extra.length?Promise.resolve({code:'invalid'}):run(p,null,false,'read'),
      observeUsage:(p,expected,...extra)=>extra.length||!revision(expected)?Promise.resolve({code:'invalid'}):run(p,null,false,'append',expected)}:{})});
}
module.exports={electroPolicyDigest,createElectroPolicy,energyCost,energyBounds,prepareElectro,prepareElectroUsage,createElectroHost};
