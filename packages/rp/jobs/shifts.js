'use strict';
const fs=require('fs');const path=require('path');
const {prepareCourier}=require('./courier');
const identity=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const valid=i=>i&&identity(i.owner,i.characterId)&&typeof i.shiftId==='string'&&/^[0-9a-f]{32}$/.test(i.shiftId);
const fields='shift_id AS "shiftId",character_id::text AS "characterId",transport,state,started_at AS "startedAt",ended_at AS "endedAt",report_deliveries AS deliveries,report_earned::text AS earned,report_xp::text AS xp,FLOOR(EXTRACT(EPOCH FROM ended_at-started_at))::bigint::text AS seconds';
const record=r=>({shiftId:r.shiftId,transport:r.transport,state:r.state,startedAt:new Date(r.startedAt).toISOString(),endedAt:r.endedAt?new Date(r.endedAt).toISOString():null});
const report=r=>({deliveries:r.deliveries,earned:r.earned,xp:r.xp,seconds:Number(r.seconds)});
const read=async(c,query,args)=>(await c.query('SELECT '+fields+' FROM regal_delivery_shifts '+query,args)).rows[0];
const lock=async(t,input)=>Boolean((await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[input.owner,input.characterId])).rows[0]);
// Explicit migration only. Existing trial work has no shift/experience binding.
async function prepareShifts(c){
  await prepareCourier(c);
  const sql=fs.readFileSync(path.join(__dirname,'050_delivery_shifts.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=50')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(50)');
  });
}
async function activeShift(c,owner,characterId){
  if(!identity(owner,characterId))return null;
  const r=await read(c,"WHERE character_id IN (SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2) AND state='active'",[owner,characterId]);
  return r?record(r):null;
}
// Trusted internal domain only. The future office adapter must resolve the
// authenticated native character and assign the shift ID; transport options
// stay blocked until their license/availability contract is implemented.
async function startShift(c,input,authorize=()=>true){
  if(!valid(input)||input.transport!=='walk')return {code:'invalid'};
  return c.tx(async t=>{
    if(!await lock(t,input)||!authorize())return {code:'denied'};
    const prior=await read(t,'WHERE shift_id=$1',[input.shiftId]);
    if(prior)return prior.characterId===input.characterId&&prior.transport===input.transport?{code:'replayed',shift:record(prior)}:{code:'conflict'};
    const current=await read(t,"WHERE character_id=$1 AND state='active'",[input.characterId]);
    if(current)return {code:'active',shift:record(current)};
    if(!authorize())return {code:'denied'};
    const created=(await t.query('INSERT INTO regal_delivery_shifts(shift_id,character_id,transport) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING '+fields,[input.shiftId,input.characterId,input.transport])).rows[0];
    return created?{code:'started',shift:record(created)}:{code:'conflict'};
  });
}
async function endShift(c,input,authorize=()=>true){
  if(!valid(input))return {code:'invalid'};
  return c.tx(async t=>{
    if(!await lock(t,input)||!authorize())return {code:'denied'};
    const current=await read(t,'WHERE shift_id=$1 AND character_id=$2',[input.shiftId,input.characterId]);
    if(!current)return {code:'denied'};
    if(current.state==='ended')return {code:'replayed',shift:record(current),report:report(current)};
    if(!authorize())return {code:'denied'};
    // Expiration only applies to jobs attached to this shift. Legacy jobs are unaffected.
    if((await t.query('SELECT version FROM regal_migrations WHERE version=51')).rows.length){
      await require('../inventory/move').lockInventory(t,input.owner,input.characterId);
      if(!authorize())return {code:'denied'};
      await require('./parcels').expireAttachedLocked(t,input.characterId);
    }else await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE delivery_shift_id=$1 AND state='active' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[input.shiftId]);
    if((await t.query("SELECT 1 FROM regal_courier_jobs WHERE delivery_shift_id=$1 AND state='active' LIMIT 1",[input.shiftId])).rows[0])return {code:'busy'};
    const totals=(await t.query("SELECT COUNT(*)::int AS deliveries, COALESCE(SUM(reward::numeric),0)::text AS earned, COALESCE(SUM(delivery_xp::numeric),0)::text AS xp FROM regal_courier_jobs WHERE delivery_shift_id=$1 AND state='paid'",[input.shiftId])).rows[0];
    if(!authorize())return {code:'denied'};
    const ended=(await t.query("UPDATE regal_delivery_shifts SET state='ended',ended_at=GREATEST(started_at,clock_timestamp()),report_deliveries=$2,report_earned=$3::numeric,report_xp=$4::numeric WHERE shift_id=$1 RETURNING "+fields,[input.shiftId,totals.deliveries,totals.earned,totals.xp])).rows[0];
    return {code:'ended',shift:record(ended),report:report(ended)};
  });
}
module.exports={prepareShifts,startShift,activeShift,endShift};
