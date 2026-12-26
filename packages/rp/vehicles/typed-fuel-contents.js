'use strict';
// Private typed initialization only. One authoritative liquid volume remains
// in migration 57; migration 78 adds a nullable, immutable type binding.
const fs=require('fs'),path=require('path');
const {prepareFuel}=require('./fuel');
const {vehicleId}=require('./ownership');
const {FUEL_TYPES}=require('./fuel-profile');
const policies=new WeakMap();
const liquid=t=>FUEL_TYPES.includes(t)&&t!=='Electro';
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const version=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
const model=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v)&&!/\s/.test(v);
const ml=(v,min)=>Number.isInteger(v)&&v>=min&&v<=2147483647;
const claim=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&
  typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&!/\s/.test(p.characterId)&&Number(p.characterId)<=2147483647&&
  vehicleId(p.vehicleId)&&!/\s/.test(p.vehicleId);
function createLiquidPolicy(raw){
  if(!keys(raw,['version','models'])||!version(raw.version)||!Array.isArray(raw.models)||raw.models.length<1||raw.models.length>512)return null;
  const models=new Map();
  for(const m of raw.models){
    if(!keys(m,['model','storage','types'])||!model(m.model)||models.has(m.model)||m.storage!=='liquid-ml'||
      !Array.isArray(m.types)||m.types.length<1||m.types.length>4||new Set(m.types).size!==m.types.length||[...m.types].some(t=>!liquid(t)))return null;
    models.set(m.model,Object.freeze([...m.types].sort()));
  }
  const rows=[...models].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0).map(([model,types])=>({model,storage:'liquid-ml',types}));
  const p=Object.freeze({version:raw.version,allows:(m,t)=>models.get(m)?.includes(t)===true});
  policies.set(p,{manifest:JSON.stringify(rows),rows});
  return p;
}
async function prepareTypedContents(c){
  await prepareFuel(c);
  const sql=fs.readFileSync(path.join(__dirname,'078_vehicle_typed_contents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=78')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(78)');
  });
}
const state=row=>row.liquidType===null?{kind:'unknown',capacityMl:row.capacityMl,remainingMl:row.remainingMl}:
  {kind:'typed',type:row.liquidType,policyVersion:row.policyVersion,capacityMl:row.capacityMl,remainingMl:row.remainingMl};
const columns='f.capacity_ml AS "capacityMl",f.initial_ml AS "initialMl",f.remaining_ml AS "remainingMl",'+
  'f.liquid_type AS "liquidType",f.liquid_policy_version AS "policyVersion",f.liquid_model AS "liquidModel",'+
  'f.liquid_bind_key AS "bindKey",f.liquid_bind_mode AS "bindMode"';
async function readTypedContents(c,p){
  if(!claim(p))return null;
  const row=(await c.query('SELECT '+columns+' FROM regal_vehicle_fuel f JOIN regal_owned_vehicles v ON v.id=f.vehicle_id '+
    'JOIN regal_characters ch ON ch.id=v.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND v.id=$3::bigint',
    [p.owner,p.characterId,p.vehicleId])).rows[0];
  return row?state(row):null;
}
function valid(p){
  return claim(p)&&typeof p.operationKey==='string'&&/^fueltype:[a-zA-Z0-9_.:-]{1,87}$/.test(p.operationKey)&&!/\s/.test(p.operationKey)&&
    version(p.policyVersion)&&liquid(p.type)&&['new','empty'].includes(p.mode)&&ml(p.capacityMl,1)&&ml(p.initialMl,0)&&
    p.initialMl<=p.capacityMl&&(p.mode!=='empty'||p.initialMl===0);
}
async function bindTypedContents(c,policy,input){
  const config=policies.get(policy);
  if(!config||!valid(input)||input.policyVersion!==policy.version)return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,operationKey:input.operationKey,
    policyVersion:input.policyVersion,type:input.type,mode:input.mode,capacityMl:input.capacityMl,initialMl:input.initialMl};
  try{return await c.tx(async t=>{
    if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows[0])return {code:'denied'};
    const owned=(await t.query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[p.characterId,p.vehicleId])).rows[0];
    if(!owned)return {code:'denied'};
    if(!policy.allows(owned.model,p.type))return {code:'ineligible'};
    const before=(await t.query('SELECT '+columns+' FROM regal_vehicle_fuel f WHERE f.vehicle_id=$1::bigint FOR UPDATE',[p.vehicleId])).rows[0];
    const storedPolicy=(await t.query('SELECT manifest FROM regal_vehicle_liquid_policies WHERE version=$1',[p.policyVersion])).rows[0];
    if(storedPolicy&&storedPolicy.manifest!==config.manifest)return {code:'conflict'};
    if(before&&before.liquidType!==null){
      return before.bindKey===p.operationKey&&before.bindMode===p.mode&&before.policyVersion===p.policyVersion&&before.liquidType===p.type&&
        before.liquidModel===owned.model&&before.capacityMl===p.capacityMl&&(p.mode==='empty'||before.initialMl===p.initialMl)?
        {code:'replayed',state:state(before)}:{code:'conflict'};
    }
    if((await t.query('SELECT vehicle_id FROM regal_vehicle_fuel WHERE liquid_bind_key=$1',[p.operationKey])).rows[0])return {code:'conflict'};
    if((p.mode==='new'&&before)||(p.mode==='empty'&&!before)||(before&&before.capacityMl!==p.capacityMl))return {code:'conflict'};
    if(before&&before.remainingMl!==0)return {code:'unknownContents'};
    // Claim immutable version in the same transaction as initialization.
    if(!storedPolicy){
      const inserted=(await t.query('INSERT INTO regal_vehicle_liquid_policies(version,manifest) VALUES($1,$2) ON CONFLICT(version) DO NOTHING RETURNING version',
        [p.policyVersion,config.manifest])).rows[0];
      if(inserted){
        for(const row of config.rows)for(const type of row.types)await t.query('INSERT INTO regal_vehicle_liquid_policy_types(version,model_key,fuel_type) VALUES($1,$2,$3)',
          [p.policyVersion,row.model,type]);
      }else if((await t.query('SELECT manifest FROM regal_vehicle_liquid_policies WHERE version=$1',[p.policyVersion])).rows[0]?.manifest!==config.manifest)return {code:'conflict'};
    }
    const args=[p.vehicleId,p.type,p.policyVersion,owned.model,p.operationKey,p.mode];
    if(before)await t.query('UPDATE regal_vehicle_fuel SET liquid_type=$2,liquid_policy_version=$3,liquid_model=$4,liquid_bind_key=$5,liquid_bind_mode=$6 WHERE vehicle_id=$1::bigint',args);
    else await t.query('INSERT INTO regal_vehicle_fuel(vehicle_id,liquid_type,liquid_policy_version,liquid_model,liquid_bind_key,liquid_bind_mode,capacity_ml,initial_ml,remaining_ml) VALUES($1::bigint,$2,$3,$4,$5,$6,$7,$8,$8)',[...args,p.capacityMl,p.initialMl]);
    return {code:'initialized',state:{kind:'typed',type:p.type,policyVersion:p.policyVersion,capacityMl:p.capacityMl,remainingMl:p.initialMl}};
  });}catch(err){if((err?.code==='23505'&&err.constraint==='regal_liquid_bind_key_unique')||(err?.code==='23514'&&err.constraint==='regal_storage_kind_conflict'))return {code:'conflict'};throw err;}
}
module.exports={createLiquidPolicy,prepareTypedContents,readTypedContents,bindTypedContents};
