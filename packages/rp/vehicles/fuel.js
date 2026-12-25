'use strict';

const fs=require('fs');
const path=require('path');
const {prepareOwnership,vehicleId}=require('./ownership');

// Integer millilitres, bounded by the PostgreSQL integer representation.
// This is a storage bound, not a model's actual tank capacity or burn rate.
const MAX_ML=2147483647;
const validClaim=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&
  typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&
  Number(p.characterId)<=2147483647&&!/\s/.test(p.characterId)&&vehicleId(p.vehicleId)&&!/\s/.test(p.vehicleId);
const ml=(v,min)=>Number.isInteger(v)&&v>=min&&v<=MAX_ML;
const validInit=p=>validClaim(p)&&ml(p.capacityMl,1)&&ml(p.initialMl,0)&&p.initialMl<=p.capacityMl;
const validConsume=p=>validClaim(p)&&ml(p.requestedMl,1)&&typeof p.operationKey==='string'&&
  /^fuel:[a-zA-Z0-9_.:-]{1,91}$/.test(p.operationKey)&&!/\s/.test(p.operationKey);

async function prepareFuel(c){
  await prepareOwnership(c);
  const sql=fs.readFileSync(path.join(__dirname,'057_vehicle_fuel.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=57')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(57)');
  });
}
const snapshot=row=>({capacityMl:row.capacityMl,remainingMl:row.remainingMl});
async function readFuel(c,p){
  if(!validClaim(p))return null;
  const row=(await c.query('SELECT f.capacity_ml AS "capacityMl",f.remaining_ml AS "remainingMl" '+
    'FROM regal_vehicle_fuel f JOIN regal_owned_vehicles v ON v.id=f.vehicle_id '+
    'JOIN regal_characters ch ON ch.id=v.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND v.id=$3::bigint',
    [p.owner,p.characterId,p.vehicleId])).rows[0];
  return row?snapshot(row):null;
}
// Both mutation paths use the same order as ownership/purchases/cash:
// selected character, owned vehicle, then fuel row. No native handle or
// network event is accepted here; callers are trusted server-only code.
async function lockOwned(t,p){
  if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',
    [p.owner,p.characterId])).rows[0])return false;
  return !!(await t.query('SELECT id FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',
    [p.characterId,p.vehicleId])).rows[0];
}
async function lockedFuel(t,id){
  return (await t.query('SELECT capacity_ml AS "capacityMl",initial_ml AS "initialMl",remaining_ml AS "remainingMl" '+
    'FROM regal_vehicle_fuel WHERE vehicle_id=$1::bigint FOR UPDATE',[id])).rows[0];
}
async function initialize(c,input){
  if(!validInit(input))return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,
    capacityMl:input.capacityMl,initialMl:input.initialMl};
  return c.tx(async t=>{
    if(!await lockOwned(t,p))return {code:'denied'};
    const state=await lockedFuel(t,p.vehicleId);
    if(state)return state.capacityMl===p.capacityMl&&state.initialMl===p.initialMl?
      {code:'replayed',state:snapshot(state)}:{code:'conflict'};
    await t.query('INSERT INTO regal_vehicle_fuel(vehicle_id,capacity_ml,initial_ml,remaining_ml) VALUES($1::bigint,$2,$3,$3)',
      [p.vehicleId,p.capacityMl,p.initialMl]);
    return {code:'initialized',state:{capacityMl:p.capacityMl,remainingMl:p.initialMl}};
  });
}
async function byKey(t,key){
  return (await t.query('SELECT vehicle_id::text AS "vehicleId",character_id::text AS "characterId",capacity_ml AS "capacityMl",requested_ml AS "requestedMl",'+
    'consumed_ml AS "consumedMl",remaining_ml AS "remainingMl" FROM regal_vehicle_fuel_consumption WHERE operation_key=$1',[key])).rows[0];
}
function replay(prev,p){
  if(!prev||prev.vehicleId!==p.vehicleId||prev.characterId!==p.characterId||prev.requestedMl!==p.requestedMl)return {code:'conflict'};
  const {capacityMl,requestedMl,consumedMl,remainingMl}=prev;
  return {code:'replayed',receipt:{requestedMl,consumedMl,remainingMl,capacityMl}};
}
// Caller owns the transaction and must roll it back if a later dependent
// step fails. A consumed receipt is historical, not a current fuel snapshot.
async function consumeInTransaction(t,input){
  if(!validConsume(input))return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,
    operationKey:input.operationKey,requestedMl:input.requestedMl};
  if(!await lockOwned(t,p))return {code:'denied'};
  const state=await lockedFuel(t,p.vehicleId);
  if(!state)return {code:'uninitialized'};
  const previous=await byKey(t,p.operationKey);
  if(previous)return replay(previous,p);
  const consumedMl=Math.min(state.remainingMl,p.requestedMl);
  const remainingMl=state.remainingMl-consumedMl;
  const receipt={requestedMl:p.requestedMl,consumedMl,remainingMl,capacityMl:state.capacityMl};
  // Claim the globally unique operation before any state mutation; a racing
  // request on another vehicle can at most win the key, never consume twice.
  const inserted=(await t.query('INSERT INTO regal_vehicle_fuel_consumption(operation_key,vehicle_id,character_id,capacity_ml,requested_ml,consumed_ml,remaining_ml) '+
    'VALUES($1,$2::bigint,$3,$4,$5,$6,$7) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
    [p.operationKey,p.vehicleId,p.characterId,state.capacityMl,p.requestedMl,consumedMl,remainingMl])).rows[0];
  if(!inserted)return replay(await byKey(t,p.operationKey),p);
  if(!(await t.query('UPDATE regal_vehicle_fuel SET remaining_ml=$2 WHERE vehicle_id=$1::bigint RETURNING vehicle_id',
    [p.vehicleId,remainingMl])).rows[0])throw Error('Fuel state lost inside transaction');
  return {code:'applied',receipt};
}
function consume(c,input){
  if(!validConsume(input))return Promise.resolve({code:'invalid'});
  const p={owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,
    operationKey:input.operationKey,requestedMl:input.requestedMl};
  return c.tx(t=>consumeInTransaction(t,p));
}
module.exports={prepareFuel,readFuel,initialize,consume,consumeInTransaction};
