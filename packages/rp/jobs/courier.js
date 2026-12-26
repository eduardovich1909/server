'use strict';

const fs=require('fs');
const path=require('path');
const {prepareCash,applyInTransaction}=require('../economy/cash');
const {hasConstructionShift}=require('./active-work');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const radius=3;
const identity=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&
  typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const valid=input=>input&&identity(input.owner,input.characterId)&&
  typeof input.jobId==='string'&&/^[0-9a-f]{32}$/.test(input.jobId);
const coordinates=({x,y,z,dimension})=>({x,y,z,dimension});
const point=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
function validRoute(r){
  return r&&typeof r.id==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(r.id)&&
    point(r.pickup)&&point(r.dropoff)&&r.pickup.dimension===r.dropoff.dimension&&
    !isWithin(r.pickup,r.dropoff,25)&&typeof r.reward==='string'&&/^[1-9][0-9]{0,15}$/.test(r.reward)&&
    BigInt(r.reward)<=9007199254740991n&&Number.isInteger(r.minSeconds)&&r.minSeconds>=10&&r.minSeconds<=3600&&
    Number.isInteger(r.maxSeconds)&&r.maxSeconds>r.minSeconds&&r.maxSeconds<=86400;
}
async function prepareCourier(c){
  await prepareCash(c);
  const sql=fs.readFileSync(path.join(__dirname,'049_courier.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=49')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(49)');
  });
}
const fields='j.job_id AS "jobId",j.character_id::text AS "characterId",j.route_id AS "routeId",j.destination,j.reward::text AS reward,'+
  'to_jsonb(j)->>\'delivery_shift_id\' AS "shiftId",j.state,j.balance_after::text AS "balanceAfter",j.min_seconds AS "minSeconds",j.max_seconds AS "maxSeconds",'+
  'EXTRACT(EPOCH FROM clock_timestamp()-j.started_at)::float8 AS age';
const job=row=>({jobId:row.jobId,routeId:row.routeId,destination:row.destination,reward:row.reward});
const receipt=row=>({jobId:row.jobId,reward:row.reward,balanceAfter:row.balanceAfter});
async function activeDelivery(c,owner,id){
  if(!identity(owner,id))return null;
  const row=(await c.query('SELECT '+fields+' FROM regal_courier_jobs j JOIN regal_characters ch ON ch.id=j.character_id '+
    "WHERE ch.owner_id=$1 AND ch.id=$2 AND j.state='active' AND to_jsonb(j)->>'delivery_shift_id' IS NULL AND clock_timestamp()<j.started_at+j.max_seconds*interval '1 second'",[owner,id])).rows[0];
  return row?job(row):null;
}
// Historical receipt only: no job expiry, creation, payout, replay mutation
// or current-balance implication. Require the exact original matching cash
// journal rather than treating a paid-looking row alone as a receipt.
async function readDeliveryReceipt(c,input){
  if(!valid(input))return null;
  const row=(await c.query('SELECT j.job_id AS "jobId",j.reward::text AS reward,j.balance_after::text AS "balanceAfter" '+
    'FROM regal_courier_jobs j JOIN regal_characters ch ON ch.id=j.character_id '+
    "JOIN regal_cash_ledger l ON l.operation_key='courier:'||j.job_id AND l.character_id=j.character_id AND l.source='job:courier' AND l.delta=j.reward AND l.balance_after=j.balance_after "+
    "WHERE ch.owner_id=$1 AND ch.id=$2 AND j.job_id=$3 AND j.state='paid' AND to_jsonb(j)->>'delivery_shift_id' IS NULL",
    [input.owner,input.characterId,input.jobId])).rows[0];
  return row?receipt(row):null;
}
async function lockCharacter(t,input){
  return Boolean((await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[input.owner,input.characterId])).rows[0]);
}
function at(current,target){
  try{return isWithin(interactionOrigin(current()),target,radius);}catch(_){return false;}
}
const byId=async(t,id)=>(await t.query('SELECT '+fields+' FROM regal_courier_jobs j WHERE j.job_id=$1',[id])).rows[0];
// Trusted server supplies the route and a fresh native player callback which
// returns null if the authenticated selected character/session is no longer live.
// A client never supplies the coordinates, duration, amount or job ID at start.
async function startDelivery(c,input,route,current){
  if(!valid(input)||!validRoute(route)||typeof current!=='function')return {code:'invalid'};
  // Snapshot validated configuration; preserve delivery even if config changes.
  const r={...route,pickup:coordinates(route.pickup),dropoff:coordinates(route.dropoff)};
  const revoked=new Error('Courier pickup position revoked');
  function check(){if(!at(current,r.pickup))throw revoked;}
  try{return await c.tx(async t=>{
    if(!await lockCharacter(t,input))return {code:'denied'};
    // Every subsequent await in the pickup transaction shares the same live
    // native guard. Expiring a prior job is part of this attempted replacement,
    // not an independent maintenance operation committed on a stale callback.
    check();
    const guarded={query:async(...args)=>{
      check();const result=await t.query(...args);check();return result;
    }};
    if(await hasConstructionShift(guarded,input.characterId)){check();return {code:'busy'};}
    const prev=await byId(guarded,input.jobId);
    if(prev&&prev.characterId!==input.characterId){check();return {code:'conflict'};}
    await guarded.query("UPDATE regal_courier_jobs j SET state='expired' WHERE character_id=$1 AND state='active' AND to_jsonb(j)->>'delivery_shift_id' IS NULL "+
      "AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[input.characterId]);
    const existing=(await guarded.query('SELECT '+fields+" FROM regal_courier_jobs j WHERE j.character_id=$1 AND j.state='active'",[input.characterId])).rows[0];
    if(existing){check();return existing.shiftId?{code:'busy'}:{code:'active',job:job(existing)};}
    if(prev){check();return {code:'conflict'};}
    const inserted=(await guarded.query('INSERT INTO regal_courier_jobs(job_id,character_id,route_id,destination,reward,min_seconds,max_seconds) '+
      'VALUES($1,$2,$3,$4::jsonb,$5::bigint,$6,$7) ON CONFLICT DO NOTHING RETURNING job_id',
      [input.jobId,input.characterId,r.id,JSON.stringify(r.dropoff),r.reward,r.minSeconds,r.maxSeconds])).rows[0];
    check(); // Last synchronous guard at transaction callback / COMMIT boundary.
    return inserted?{code:'started',job:{jobId:input.jobId,routeId:r.id,destination:r.dropoff,reward:r.reward}}:{code:'conflict'};
  });}catch(err){
    if(err===revoked)return {code:'position'};
    // No inferred rollback after an unknown commit; existing sync reads the
    // exact active order, and the session suppresses stale responses.
    throw err;
  }
}
async function finishDelivery(c,input,current){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  const revoked=new Error('Courier payout position revoked');
  try{return await c.tx(async t=>{
    if(!await lockCharacter(t,input))return {code:'denied'};
    const row=await byId(t,input.jobId);
    if(!row||row.characterId!==input.characterId||row.shiftId)return {code:'denied'};
    // Historical receipt recovery remains a read, independent of position.
    if(row.state==='paid')return {code:'replayed',receipt:receipt(row)};
    if(row.state==='expired'||row.age>=row.maxSeconds){
      // This owner-scoped finalization only records already elapsed DB time.
      // It remains independent of arrival position and never pays a reward.
      if(row.state==='active')await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE job_id=$1",[input.jobId]);
      return {code:'expired'};
    }
    if(!at(current,row.destination))return {code:'position'};
    if(row.age<row.minSeconds)return {code:'tooSoon'};
    function check(){if(!at(current,row.destination))throw revoked;}
    const guarded={query:async(...args)=>{
      check();const result=await t.query(...args);check();return result;
    }};
    check();
    const paid=await applyInTransaction(guarded,{owner:input.owner,characterId:input.characterId,operationKey:'courier:'+input.jobId,source:'job:courier',delta:row.reward});
    check();
    if(paid.code!=='applied')return {code:paid.code==='overflow'?'overflow':'conflict'};
    await guarded.query("UPDATE regal_courier_jobs SET state='paid',balance_after=$2::bigint WHERE job_id=$1",[input.jobId,paid.receipt.balanceAfter]);
    check(); // Last synchronous guard at transaction callback / COMMIT boundary.
    return {code:'paid',receipt:receipt({...row,balanceAfter:paid.receipt.balanceAfter})};
  });}catch(err){
    if(err===revoked)return {code:'position'};
    // Unknown commit/transport outcome is not a definitive refusal; the
    // existing exact paid receipt may be recovered by the trusted session.
    throw err;
  }
}

module.exports={prepareCourier,activeDelivery,startDelivery,finishDelivery,readDeliveryReceipt,validRoute};
