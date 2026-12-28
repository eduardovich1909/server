'use strict';
// Trusted server-only transaction; no station defaults or native entry.
const fs=require('fs'),path=require('path');
const {prepareTypedContents}=require('./typed-fuel-contents');
const {prepareRefuel,refuelCost}=require('./fuel');
const {applyInTransaction,readCash}=require('../economy/cash');
const {vehicleId}=require('./ownership');
const {FUEL_TYPES}=require('./fuel-profile');
const identityClaim=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&
  typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&!/\s/.test(p.characterId)&&Number(p.characterId)<=2147483647;
const claim=p=>identityClaim(p)&&vehicleId(p.vehicleId)&&!/\s/.test(p.vehicleId);
const key=v=>typeof v==='string'&&/^typedrefuel:[a-zA-Z0-9_.:-]{1,84}$/.test(v)&&!/\s/.test(v);
const match=(v,re)=>typeof v==='string'&&re.test(v)&&!/\s/.test(v);
function valid(p){
  return claim(p)&&key(p.operationKey)&&match(p.stationId,/^[a-z][a-z0-9_.:-]{0,47}$/)&&
    match(p.model,/^[a-z][a-z0-9_]{0,31}$/)&&match(p.policyVersion,/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/)&&
    FUEL_TYPES.includes(p.type)&&p.type!=='Electro'&&typeof p.expectedCost==='string'&&refuelCost(p.quantityMl,p.pricePerLitre)===p.expectedCost;
}
async function prepareTypedRefuel(c){
  await prepareTypedContents(c);await prepareRefuel(c);
  const sql=fs.readFileSync(path.join(__dirname,'081_vehicle_typed_refuels.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=81')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(81)');
  });
}
async function previous(c,operationKey,scope){
  return (await c.query('SELECT r.vehicle_id::text AS "vehicleId",r.character_id::text AS "characterId",r.model_key AS model,'+
    'r.policy_version AS "policyVersion",r.fuel_type AS type,r.station_id AS "stationId",r.capacity_ml AS "capacityMl",'+
    'r.quantity_ml AS "quantityMl",r.remaining_ml AS "remainingMl",r.price_per_litre::text AS "pricePerLitre",r.cost::text AS cost,l.balance_after::text AS "balanceAfter" '+
    'FROM regal_typed_refuels r JOIN regal_cash_ledger l ON l.operation_key=r.operation_key AND l.character_id=r.character_id '+
    "AND l.source='vehicle:typed-refuel' AND l.delta=-r.cost WHERE r.operation_key=$1 AND r.applied"+
    (scope?' AND r.character_id=$2 AND EXISTS (SELECT 1 FROM regal_characters ch JOIN regal_owned_vehicles v ON v.character_id=ch.id WHERE ch.owner_id=$3 AND ch.id=r.character_id AND v.id=r.vehicle_id)'+(scope.vehicleId?' AND r.vehicle_id=$4::bigint':''):''),
    scope?[operationKey,scope.characterId,scope.owner,...(scope.vehicleId?[scope.vehicleId]:[])]:[operationKey])).rows[0];
}
function receipt(r){
  const {model,policyVersion,type,stationId,capacityMl,quantityMl,remainingMl,pricePerLitre,cost,balanceAfter}=r;
  return {model,policyVersion,type,stationId,capacityMl,quantityMl,remainingMl,pricePerLitre,cost,balanceAfter};
}
async function readTypedRefuelReceipt(c,scope,operationKey){
  if(!claim(scope)||!key(operationKey))return null;
  const row=await previous(c,operationKey,scope);return row?receipt(row):null;
}
// Station recovery uses the globally unique server-issued quote token. The
// receipt's own exact vehicle is verified against current selected ownership;
// no client vehicle id, station id or driver context is needed after reconnect.
async function recoverTypedStationReceipt(c,scope,quoteId){
  if(!identityClaim(scope)||typeof quoteId!=='string'||quoteId.length!==32||!/^[0-9a-f]{32}$/.test(quoteId))return null;
  const row=await previous(c,'typedrefuel:station:'+quoteId,{owner:scope.owner,characterId:scope.characterId});
  return row?receipt(row):null;
}
function replay(r,p){
  return r.vehicleId===p.vehicleId&&r.characterId===p.characterId&&r.model===p.model&&r.policyVersion===p.policyVersion&&r.type===p.type&&
    r.stationId===p.stationId&&r.quantityMl===p.quantityMl&&r.pricePerLitre===p.pricePerLitre&&r.cost===p.expectedCost?
    {code:'replayed',receipt:receipt(r)}:{code:'conflict'};
}
// Low-level trusted quote. Future adapter MUST derive immutable terms from the
// explicit station policy and live bound server session; never accept client terms.
async function typedRefuelAt(c,input,current,attemptToken){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  const {expectedRemainingMl,expectedBalance,expectedCapacityMl}=input,hasSnapshot=expectedRemainingMl!==undefined||expectedBalance!==undefined;
  if(hasSnapshot&&(!Number.isInteger(expectedRemainingMl)||expectedRemainingMl<0||expectedRemainingMl>2147483647||
    typeof expectedBalance!=='string'||!/^(0|[1-9][0-9]{0,15})$/.test(expectedBalance)||/\s/.test(expectedBalance)||BigInt(expectedBalance)>9007199254740991n))return {code:'invalid'};
  const {owner,characterId,vehicleId,operationKey,stationId,model,policyVersion,type,quantityMl,pricePerLitre,expectedCost}=input;
  const p={owner,characterId,vehicleId,operationKey,stationId,model,policyVersion,type,quantityMl,pricePerLitre,expectedCost};
  const revoked=new Error('Typed refuel authorization revoked');
  const live=()=>{try{return current()===true;}catch(_err){return false;}};
  const check=()=>{if(!live())throw revoked;};
  let changed=false;
  try{
    check();
    const result=await c.tx(async raw=>{
      check();
      const t={query:async(...args)=>{check();const r=await raw.query(...args);check();return r;}};
      if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,characterId])).rows[0])return {code:'denied'};
      const owned=(await t.query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[characterId,vehicleId])).rows[0];
      if(!owned)return {code:'denied'};
      const tank=(await t.query('SELECT capacity_ml AS "capacityMl",remaining_ml AS "remainingMl",liquid_type AS type,liquid_policy_version AS "policyVersion",liquid_model AS model,liquid_bind_key AS "bindKey" FROM regal_vehicle_fuel WHERE vehicle_id=$1::bigint FOR UPDATE',[vehicleId])).rows[0];
      const prior=await previous(t,operationKey);
      if(prior)return replay(prior,p);
      // Once 114 is explicitly prepared, every NEW typed settlement uses
      // the exact original durable attempt; historical replay stays read-only.
      const durable=(await t.query('SELECT version FROM regal_migrations WHERE version=114')).rows.length>0;
      if(durable){
        if(typeof attemptToken!=='string'||attemptToken.length!==32||!/^[0-9a-f]{32}$/.test(attemptToken)||
          !hasSnapshot||!Number.isInteger(expectedCapacityMl)||expectedCapacityMl<=0||expectedCapacityMl>2147483647)return {code:'recoveryRequired'};
        const intent=(await t.query("SELECT bind_key AS \"bindKey\" FROM regal_typed_refuel_intents WHERE operation_key=$1 AND owner_id=$2 AND character_id=$3 AND vehicle_id=$4::bigint AND model_key=$5 AND policy_version=$6 AND fuel_type=$7 AND station_id=$8 AND quantity_ml=$9 AND price_per_litre=$10::bigint AND cost=$11::bigint AND capacity_ml=$12 AND previous_ml=$13 AND previous_balance=$14::bigint AND attempt_token=$15 AND state='pending'",
          [operationKey,owner,characterId,vehicleId,model,policyVersion,type,stationId,quantityMl,pricePerLitre,expectedCost,expectedCapacityMl,expectedRemainingMl,expectedBalance,attemptToken])).rows[0];
        if(!intent)return {code:'recoveryRequired'};
        if(!tank||tank.bindKey!==intent.bindKey||tank.capacityMl!==expectedCapacityMl)return {code:'stale'};
      }else if(attemptToken!==undefined)return {code:'recoveryRequired'};
      if(!tank||!tank.type)return {code:'unknownContents'};
      if(owned.model!==model||tank.model!==model||tank.type!==type||tank.policyVersion!==policyVersion)return {code:'ineligible'};
      if(hasSnapshot&&(expectedCapacityMl!==undefined&&tank.capacityMl!==expectedCapacityMl||tank.remainingMl!==expectedRemainingMl||await readCash(t,owner,characterId)!==expectedBalance))return {code:'stale'};
      if(quantityMl>tank.capacityMl-tank.remainingMl)return {code:'capacity'};
      const paid=await applyInTransaction(t,{owner,characterId,operationKey,source:'vehicle:typed-refuel',delta:'-'+expectedCost});
      if(paid.code==='insufficient')return {code:'insufficient'};
      if(paid.code!=='applied')return {code:'conflict'};
      const remainingMl=tank.remainingMl+quantityMl;
      await t.query('INSERT INTO regal_typed_refuels(operation_key,vehicle_id,character_id,model_key,policy_version,fuel_type,bind_key,station_id,capacity_ml,previous_ml,quantity_ml,remaining_ml,price_per_litre,cost) VALUES($1,$2::bigint,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::bigint,$14::bigint)',
        [operationKey,vehicleId,characterId,model,policyVersion,type,tank.bindKey,stationId,tank.capacityMl,tank.remainingMl,quantityMl,remainingMl,pricePerLitre,expectedCost]);
      if(!(await t.query('UPDATE regal_vehicle_fuel SET remaining_ml=$2,liquid_last_refuel_key=$3 WHERE vehicle_id=$1::bigint RETURNING vehicle_id',[vehicleId,remainingMl,operationKey])).rows[0])throw Error('Typed tank missing');
      const row=await previous(t,operationKey,p);if(!row)throw Error('Typed receipt not applied');
      if(durable){
        const settled=(await t.query("UPDATE regal_typed_refuel_intents SET state='settled',settled_key=operation_key WHERE operation_key=$1 AND attempt_token=$2 AND state='pending' RETURNING operation_key",[operationKey,attemptToken])).rows;
        if(settled.length!==1)throw Error('Typed refuel intent settlement lost');
      }
      check();changed=true;return {code:'applied',receipt:receipt(row)};
    },()=>{
      // Scope may be revoked after the business callback returns, before
      // the driver submits COMMIT. Roll back every actual settlement then.
      if(changed)check();
    });
    return live()?result:{code:'unknown'};
  }catch(err){if(err===revoked)return {code:'denied'};throw err;}
}
module.exports={prepareTypedRefuel,typedRefuelAt,readTypedRefuelReceipt,recoverTypedStationReceipt};
