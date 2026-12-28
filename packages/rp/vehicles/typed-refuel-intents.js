'use strict';
// Explicit durable pre-debit reservation for the existing typed fuel/cash
// transaction. No extra ledger, native activation, expiry or automatic retry.
const fs=require('fs'),path=require('path'),{randomBytes}=require('crypto');
const {prepareTypedRefuel,typedRefuelAt,readTypedRefuelReceipt}=require('./typed-refuel');
const {readCash}=require('../economy/cash');
const {vehicleId}=require('./ownership');
const {refuelCost}=require('./fuel');
const scope=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&typeof p.characterId==='string'&&
  /^[1-9][0-9]{0,9}$/.test(p.characterId)&&!/\s/.test(p.characterId)&&Number(p.characterId)<=2147483647;
const text=(v,re)=>typeof v==='string'&&re.test(v)&&!/\s/.test(v);
const ml=v=>Number.isInteger(v)&&v>=0&&v<=2147483647;
const cash=v=>text(v,/^(0|[1-9][0-9]{0,15})$/)&&BigInt(v)<=9007199254740991n;
function valid(p){
  return scope(p)&&vehicleId(p.vehicleId)&&!/\s/.test(p.vehicleId)&&text(p.operationKey,/^typedrefuel:station:[0-9a-f]{32}$/)&&
    text(p.stationId,/^[a-z][a-z0-9_.:-]{0,47}$/)&&text(p.model,/^[a-z][a-z0-9_]{0,31}$/)&&text(p.policyVersion,/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/)&&
    ['Regular','Plus','Premium','Diesel'].includes(p.type)&&typeof p.expectedCost==='string'&&refuelCost(p.quantityMl,p.pricePerLitre)===p.expectedCost&&
    ml(p.expectedCapacityMl)&&p.expectedCapacityMl>0&&ml(p.expectedRemainingMl)&&p.expectedRemainingMl+p.quantityMl<=p.expectedCapacityMl&&
    cash(p.expectedBalance)&&BigInt(p.expectedBalance)>=BigInt(p.expectedCost);
}
const fields=['owner','characterId','vehicleId','operationKey','stationId','model','policyVersion','type','quantityMl','pricePerLitre','expectedCost','expectedCapacityMl','expectedRemainingMl','expectedBalance'];
const terms=p=>Object.freeze(Object.fromEntries(fields.map(k=>[k,p[k]])));
const same=(a,b)=>fields.every(k=>a[k]===b[k]);
const live=f=>{try{return typeof f==='function'&&f()===true;}catch(_e){return false;}};
async function prepareTypedRefuelIntents(c){
  await prepareTypedRefuel(c);
  const sql=fs.readFileSync(path.join(__dirname,'114_typed_refuel_intents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=114')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(x=>x.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(114)');
  });
}
async function guarded(db,current,fn,mutation=false){
  const revoked=Error('Typed refuel intent scope revoked'),check=()=>{if(!live(current))throw revoked;};
  let changed=false;
  try{
    check();const result=await db.tx(async raw=>{check();const r=await fn({query:async(...args)=>{check();const out=await raw.query(...args);check();return out;}});check();
      changed=mutation&&(r.code==='reserved'||r.code==='released');return r;
    },()=>{
      // The exact original authorization must survive SQL COMMIT submission
      // even when a reservation/release callback completed successfully.
      if(changed)check();
    });
    return live(current)?result:{code:mutation?'unknown':'denied'};
  }catch(e){return {code:e===revoked?'denied':'unknown'};}
}
const prepared=async t=>(await t.query('SELECT version FROM regal_migrations WHERE version=114')).rows.length>0;
const selected=async(t,p,lock=false)=>!!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2'+(lock?' FOR UPDATE':''),[p.owner,p.characterId])).rows[0];
const columns='owner_id AS owner,character_id::text AS "characterId",vehicle_id::text AS "vehicleId",operation_key AS "operationKey",station_id AS "stationId",model_key AS model,policy_version AS "policyVersion",fuel_type AS type,quantity_ml AS "quantityMl",price_per_litre::text AS "pricePerLitre",cost::text AS "expectedCost",capacity_ml AS "expectedCapacityMl",previous_ml AS "expectedRemainingMl",previous_balance::text AS "expectedBalance",state,settled_key AS "settledKey"';
async function reserveRow(db,p,token,current){return guarded(db,current,async t=>{
  if(!await prepared(t))return {code:'unavailable'};
  if(!await selected(t,p,true))return {code:'denied'};
  if((await t.query("SELECT 1 FROM regal_typed_refuel_intents WHERE character_id=$1 AND state='pending'",[p.characterId])).rows.length)return {code:'recoveryRequired'};
  const owned=(await t.query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[p.characterId,p.vehicleId])).rows[0];
  if(!owned||owned.model!==p.model)return {code:'denied'};
  const tank=(await t.query('SELECT capacity_ml AS "capacityMl",remaining_ml AS "remainingMl",liquid_type AS type,liquid_policy_version AS "policyVersion",liquid_model AS model,liquid_bind_key AS "bindKey" FROM regal_vehicle_fuel WHERE vehicle_id=$1::bigint FOR UPDATE',[p.vehicleId])).rows[0];
  if(!tank||!tank.bindKey||tank.type!==p.type||tank.policyVersion!==p.policyVersion||tank.model!==p.model||tank.capacityMl!==p.expectedCapacityMl||
    tank.remainingMl!==p.expectedRemainingMl||await readCash(t,p.owner,p.characterId)!==p.expectedBalance)return {code:'stale'};
  if((await t.query('SELECT 1 FROM regal_typed_refuels WHERE operation_key=$1 UNION ALL SELECT 1 FROM regal_cash_ledger WHERE operation_key=$1',[p.operationKey])).rows.length)return {code:'conflict'};
  await t.query('SELECT pg_advisory_xact_lock(756721,114)');
  if((await t.query("SELECT count(*)::int AS n FROM regal_typed_refuel_intents WHERE state='pending'")).rows[0].n>=64)return {code:'busy'};
  const row=(await t.query('INSERT INTO regal_typed_refuel_intents(operation_key,owner_id,character_id,vehicle_id,model_key,policy_version,fuel_type,bind_key,station_id,capacity_ml,previous_ml,quantity_ml,price_per_litre,cost,previous_balance,attempt_token) VALUES($1,$2,$3,$4::bigint,$5,$6,$7,$8,$9,$10,$11,$12,$13::bigint,$14::bigint,$15::bigint,$16) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
    [p.operationKey,p.owner,p.characterId,p.vehicleId,p.model,p.policyVersion,p.type,tank.bindKey,p.stationId,p.expectedCapacityMl,p.expectedRemainingMl,p.quantityMl,p.pricePerLitre,p.expectedCost,p.expectedBalance,token])).rows[0];
  return {code:row?'reserved':'conflict'};
},true);}
async function release(db,p,token,current){return guarded(db,current,async t=>{
  if(!await selected(t,p,true))return {code:'unknown'};
  if((await t.query('SELECT 1 FROM regal_typed_refuels WHERE operation_key=$1 UNION ALL SELECT 1 FROM regal_cash_ledger WHERE operation_key=$1',[p.operationKey])).rows.length)return {code:'unknown'};
  const row=(await t.query('SELECT '+columns+' FROM regal_typed_refuel_intents WHERE operation_key=$1 AND attempt_token=$2 FOR UPDATE',[p.operationKey,token])).rows[0];
  if(!row||row.state!=='pending'||!same(row,p))return {code:'unknown'};
  const released=(await t.query("UPDATE regal_typed_refuel_intents SET state='released' WHERE operation_key=$1 AND attempt_token=$2 AND state='pending' RETURNING operation_key",[p.operationKey,token])).rows;
  return {code:released.length===1?'released':'unknown'};
},true);}
function exactReceipt(p,r){return r&&r.model===p.model&&r.policyVersion===p.policyVersion&&r.type===p.type&&r.stationId===p.stationId&&
  r.capacityMl===p.expectedCapacityMl&&r.quantityMl===p.quantityMl&&r.remainingMl===p.expectedRemainingMl+p.quantityMl&&
  r.pricePerLitre===p.pricePerLitre&&r.cost===p.expectedCost&&r.balanceAfter===String(BigInt(p.expectedBalance)-BigInt(p.expectedCost));}
const quote=p=>Object.freeze({policyVersion:p.policyVersion,type:p.type,quantityMl:p.quantityMl,pricePerLitre:p.pricePerLitre,expectedCost:p.expectedCost});
function createTypedRefuelIntents(db){
  if(!db||typeof db.tx!=='function'||typeof db.query!=='function')throw TypeError('Invalid typed refuel intent DB');
  const attempts=new WeakMap(),discoveries=new WeakMap();
  async function reserve(input,current,...extra){
    if(extra.length||!valid(input)||typeof current!=='function')return {code:'invalid'};
    const p=terms(input),token=randomBytes(16).toString('hex'),r=await reserveRow(db,p,token,current);
    if(r.code!=='reserved')return r;if(!live(current))return {code:'unknown'};
    const attempt=Object.freeze({});attempts.set(attempt,{p,token,current});return {code:'reserved',attempt};
  }
  async function pay(attempt,current,...extra){
    if(extra.length||!attempt||typeof attempt!=='object'||typeof current!=='function')return {code:'invalid'};
    const original=attempts.get(attempt);if(!original)return {code:'denied'};attempts.delete(attempt);
    const guard=()=>live(current)&&live(original.current);if(!guard())return {code:'unknown'};
    let r;try{r=await typedRefuelAt(db,original.p,guard,original.token);}catch(_e){return {code:'unknown'};}
    if(!guard())return {code:'unknown'};
    if(r.code==='applied'||r.code==='replayed')return exactReceipt(original.p,r.receipt)?r:{code:'unknown'};
    // Only actual original definite refusal may release; absent receipt,
    // exception, revoked context or replacement process can never release.
    if(!['stale','capacity','insufficient','ineligible','unknownContents','conflict','invalid'].includes(r.code))return {code:'unknown'};
    return (await release(db,original.p,original.token,guard)).code==='released'?r:{code:'unknown'};
  }
  async function pending(input,current,...extra){
    if(extra.length||!scope(input)||typeof current!=='function')return {code:'invalid'};
    const p={owner:input.owner,characterId:input.characterId};
    return guarded(db,current,async t=>{
      if(!await prepared(t))return {code:'unavailable'};if(!await selected(t,p))return {code:'denied'};
      return {code:(await t.query("SELECT 1 FROM regal_typed_refuel_intents WHERE character_id=$1 AND state='pending'",[p.characterId])).rows.length?'recoveryRequired':'clear'};
    });
  }
  async function discover(input,current,...extra){
    if(extra.length||!scope(input)||typeof current!=='function')return {code:'invalid'};
    const p={owner:input.owner,characterId:input.characterId};
    const r=await guarded(db,current,async t=>{
      if(!await prepared(t))return {code:'unavailable'};if(!await selected(t,p))return {code:'denied'};
      const where=' FROM regal_typed_refuel_intents WHERE character_id=$1',args=[p.characterId];
      const original=(await t.query('SELECT '+columns+where+" AND state='pending' LIMIT 1",args)).rows[0]||
        (await t.query('SELECT '+columns+where+' ORDER BY id DESC LIMIT 1',args)).rows[0];
      if(!original)return {code:'none'};
      if(original.owner!==p.owner||!valid(original))return {code:'unknown'};
      return {code:'observed',original};
    });
    if(r.code!=='observed')return r;if(!live(current))return {code:'denied'};
    const recovery=Object.freeze({});discoveries.set(recovery,{p:terms(r.original),current});
    return {code:'discovered',recovery,pending:r.original.state==='pending',quote:quote(r.original)};
  }
  async function readOriginal(input,recovery,current,renewed,...extra){
    if(extra.length||!scope(input)||!recovery||typeof recovery!=='object'||typeof current!=='function')return {code:'invalid'};
    const cap=discoveries.get(recovery),p=cap?.p;
    if(!p||input.owner!==p.owner||input.characterId!==p.characterId||(!renewed&&!live(cap.current))||!live(current))return {code:'denied'};
    return guarded(db,()=>live(current)&&(renewed||live(cap.current)),async t=>{
      if(!await selected(t,p))return {code:'denied'};
      const row=(await t.query('SELECT '+columns+' FROM regal_typed_refuel_intents WHERE operation_key=$1 AND owner_id=$2 AND character_id=$3 AND vehicle_id=$4::bigint',[p.operationKey,p.owner,p.characterId,p.vehicleId])).rows[0];
      if(!row||!same(row,p))return {code:'unknown'};
      if(row.state==='released')return {code:'released',operationKey:p.operationKey};
      if(row.state!=='settled'||row.settledKey!==p.operationKey)return {code:'unknown',quote:quote(p)};
      const r=await readTypedRefuelReceipt(t,p,p.operationKey);
      return exactReceipt(p,r)?{code:'settled',historical:true,operationKey:p.operationKey,receipt:r}:{code:'unknown'};
    });
  }
  // Renewal is exact original capability only; never rediscover latest by matching amounts.
  const recoverDiscovered=(input,row,current,...extra)=>readOriginal(input,row,current,false,...extra);
  const recoverOriginal=(input,row,current,...extra)=>readOriginal(input,row,current,true,...extra);
  return Object.freeze({reserve,pay,pending,discover,recoverDiscovered,recoverOriginal});
}
module.exports={prepareTypedRefuelIntents,createTypedRefuelIntents};
