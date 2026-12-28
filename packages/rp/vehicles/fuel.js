'use strict';

const fs=require('fs');
const path=require('path');
const {prepareOwnership,vehicleId}=require('./ownership');
const {prepareCash,applyInTransaction}=require('../economy/cash');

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
  try{return await c.tx(async t=>{
    if(!await lockOwned(t,p))return {code:'denied'};
    const state=await lockedFuel(t,p.vehicleId);
    if(state)return state.capacityMl===p.capacityMl&&state.initialMl===p.initialMl?
      {code:'replayed',state:snapshot(state)}:{code:'conflict'};
    await t.query('INSERT INTO regal_vehicle_fuel(vehicle_id,capacity_ml,initial_ml,remaining_ml) VALUES($1::bigint,$2,$3,$3)',
      [p.vehicleId,p.capacityMl,p.initialMl]);
    return {code:'initialized',state:{capacityMl:p.capacityMl,remainingMl:p.initialMl}};
  });}catch(e){if(e?.code==='23514'&&e.constraint==='regal_storage_kind_conflict')return {code:'conflict'};throw e;}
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

// Whole-dollar cash ledger: until a rounding rule is approved, refuse
// fractional-dollar quotes rather than silently round or dispense for free.
const MAX_CASH=9007199254740991n;
const positiveCash=s=>typeof s==='string'&&/^[1-9][0-9]{0,15}$/.test(s)&&!/\s/.test(s)&&BigInt(s)<=MAX_CASH;
function refuelCost(quantityMl,pricePerLitre){
  if(!ml(quantityMl,1)||!positiveCash(pricePerLitre))return null;
  const numerator=BigInt(quantityMl)*BigInt(pricePerLitre);
  if(numerator%1000n!==0n||numerator/1000n>MAX_CASH)return null;
  return (numerator/1000n).toString();
}
// An exact display/slider bound, not a reservation or authorization. Use a
// trusted tank snapshot and canonical cash balance; zero is non-payable.
function refuelBounds(headroomMl,pricePerLitre,balance){
  if(!ml(headroomMl,0)||!positiveCash(pricePerLitre)||!(balance==='0'||positiveCash(balance)))return null;
  const price=BigInt(pricePerLitre);
  let a=1000n,b=price;
  while(b!==0n){const r=a%b;a=b;b=r;}
  const step=1000n/a,budget=BigInt(balance)*1000n/price;
  const headroom=BigInt(headroomMl),limit=budget<headroom?budget:headroom;
  const quantity=limit/step*step,maxQuantityMl=Number(quantity);
  return {headroomMl,stepMl:Number(step),maxQuantityMl,maxCost:(quantity*price/1000n).toString(),
    full:quantity>0n&&quantity===headroom};
}
function refuelTerms(input){
  if(!validClaim(input)||!ml(input.quantityMl,1)||
    typeof input.stationId!=='string'||!/^[a-z][a-z0-9_.:-]{0,47}$/.test(input.stationId)||/\s/.test(input.stationId)||
    typeof input.operationKey!=='string'||!/^refuel:[a-zA-Z0-9_.:-]{1,89}$/.test(input.operationKey)||/\s/.test(input.operationKey)||
    !positiveCash(input.pricePerLitre)||!positiveCash(input.expectedCost))return null;
  if(refuelCost(input.quantityMl,input.pricePerLitre)!==input.expectedCost)return null;
  return {owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,operationKey:input.operationKey,
    stationId:input.stationId,quantityMl:input.quantityMl,pricePerLitre:input.pricePerLitre,cost:input.expectedCost};
}
async function prepareRefuel(c){
  await prepareFuel(c);await prepareCash(c);
  const sql=fs.readFileSync(path.join(__dirname,'058_vehicle_refuels.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=58')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(58)');
  });
}
async function previousRefuel(t,key,scope){
  return (await t.query('SELECT r.character_id::text AS "characterId",r.vehicle_id::text AS "vehicleId",r.station_id AS "stationId",'+
    'r.capacity_ml AS "capacityMl",r.quantity_ml AS "quantityMl",r.remaining_ml AS "remainingMl",'+
    'r.price_per_litre::text AS "pricePerLitre",r.cost::text AS cost,l.balance_after::text AS "balanceAfter" '+
    'FROM regal_vehicle_refuels r JOIN regal_cash_ledger l ON l.operation_key=r.operation_key AND l.character_id=r.character_id '+
    "AND l.source='vehicle:refuel' AND l.delta=-r.cost WHERE r.operation_key=$1"+
    (scope?' AND r.character_id=$2 AND r.vehicle_id=$3::bigint AND EXISTS (SELECT 1 FROM regal_characters ch JOIN regal_owned_vehicles v ON v.character_id=ch.id WHERE ch.id=r.character_id AND ch.owner_id=$4 AND v.id=r.vehicle_id)':''),
    scope?[key,scope.characterId,scope.vehicleId,scope.owner]:[key])).rows[0];
}
function refuelReceipt(prev){
  const {stationId,quantityMl,pricePerLitre,cost,capacityMl,remainingMl,balanceAfter}=prev;
  return {stationId,quantityMl,pricePerLitre,cost,capacityMl,remainingMl,balanceAfter};
}
// SELECT-only historical recovery. Caller supplies trusted selected owner and
// character, exact owned vehicle and operation key, not a client identity.
async function readRefuelReceipt(c,input){
  if(!validClaim(input)||typeof input.operationKey!=='string'||!/^refuel:[a-zA-Z0-9_.:-]{1,89}$/.test(input.operationKey)||/\s/.test(input.operationKey))return null;
  const p={owner:input.owner,characterId:input.characterId,vehicleId:input.vehicleId,operationKey:input.operationKey};
  const row=await previousRefuel(c,p.operationKey,p);
  return row?refuelReceipt(row):null;
}
function replayRefuel(prev,p){
  if(prev.characterId!==p.characterId||prev.vehicleId!==p.vehicleId||prev.stationId!==p.stationId||
    prev.quantityMl!==p.quantityMl||prev.pricePerLitre!==p.pricePerLitre||prev.cost!==p.cost)return {code:'conflict'};
  return {code:'replayed',receipt:refuelReceipt(prev)};
}
// Trusted server quote ONLY: the future station adapter must supply its own
// validated tariff, quantity, operation key and native authorization, never
// accept price/owner/vehicle/delta directly from an event. No station defaults.
async function refuel(c,input){
  const p=refuelTerms(input);
  if(!p)return {code:'invalid'};
  return c.tx(async t=>{
    if(!await lockOwned(t,p))return {code:'denied'};
    const state=await lockedFuel(t,p.vehicleId);
    if(!state)return {code:'uninitialized'};
    const previous=await previousRefuel(t,p.operationKey);
    if(previous)return replayRefuel(previous,p);
    // Exact quantity or no sale: never overfill or charge for a partial fill.
    if(p.quantityMl>state.capacityMl-state.remainingMl)return {code:'capacity'};
    const paid=await applyInTransaction(t,{owner:p.owner,characterId:p.characterId,
      operationKey:p.operationKey,source:'vehicle:refuel',delta:'-'+p.cost});
    if(paid.code==='insufficient')return {code:'insufficient'};
    // A ledger replay without this exact refuel receipt is an orphan/collision;
    // it must not be used to add fuel. No debit happened on these paths.
    if(paid.code!=='applied')return {code:'conflict'};
    const remainingMl=state.remainingMl+p.quantityMl;
    // Any later failure throws, rolling back all three writes together.
    await t.query('INSERT INTO regal_vehicle_refuels(operation_key,vehicle_id,character_id,station_id,capacity_ml,quantity_ml,remaining_ml,price_per_litre,cost) '+
      'VALUES($1,$2::bigint,$3,$4,$5,$6,$7,$8::bigint,$9::bigint)',
      [p.operationKey,p.vehicleId,p.characterId,p.stationId,state.capacityMl,p.quantityMl,remainingMl,p.pricePerLitre,p.cost]);
    if(!(await t.query('UPDATE regal_vehicle_fuel SET remaining_ml=$2 WHERE vehicle_id=$1::bigint RETURNING vehicle_id',
      [p.vehicleId,remainingMl])).rows[0])throw Error('Fuel state lost inside refuel transaction');
    return {code:'applied',receipt:{stationId:p.stationId,quantityMl:p.quantityMl,pricePerLitre:p.pricePerLitre,cost:p.cost,
      capacityMl:state.capacityMl,remainingMl,balanceAfter:paid.receipt.balanceAfter}};
  });
}
// Guard all awaited SQL (including nested cash operations) and the final
// transaction callback and COMMIT submission. Never catch revocation inside the transaction.
async function refuelAt(c,input,current){
  if(typeof current!=='function')return {code:'invalid'};
  const revoked=new Error('Refuel authorization revoked');
  function check(){
    let live=false;
    try{live=current()===true;}catch(_err){}
    if(!live)throw revoked;
  }
  let changed=false;
  try{
    check();
    return await refuel({tx:fn=>c.tx(async t=>{
      check();
      const result=await fn({query:async(...args)=>{
        check();
        const row=await t.query(...args);
        check();
        return row;
      }});
      check();changed=result.code==='applied';
      return result;
    },()=>{if(changed)check();})},input);
  }catch(err){if(err===revoked)return {code:'denied'};throw err;}
}
module.exports={prepareFuel,readFuel,initialize,consume,consumeInTransaction,prepareRefuel,refuel,refuelCost,refuelBounds,refuelAt,readRefuelReceipt};
