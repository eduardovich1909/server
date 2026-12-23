'use strict';
// Internal only: no game event may supply route terms, order ID, or XP.
const fs=require('fs');const path=require('path');
const {prepareShifts}=require('./shifts');
const {validRoute}=require('./courier');
const {routeScope,cityDenial,readProgression}=require('./progression');
const {lockInventory}=require('../inventory/move');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {applyInTransaction}=require('../economy/cash');
const ITEM='delivery_parcel';
const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const identity=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const valid=i=>i&&identity(i.owner,i.characterId)&&hex(i.shiftId)&&hex(i.jobId);
const TYPES=new Set(['documents','food','parcel','fragile']);
const validTerms=r=>validRoute(r)&&Number.isInteger(r.xp)&&r.xp>=1&&r.xp<=100000&&(r.type===undefined||TYPES.has(r.type));
const point=({x,y,z,dimension})=>({x,y,z,dimension});
function at(current,target){try{return isWithin(interactionOrigin(current()),target,3);}catch(_){return false;}}
const fields='j.job_id AS "jobId",j.character_id::text AS "characterId",j.delivery_shift_id AS "shiftId",j.route_id AS "routeId",j.destination,j.reward::text AS reward,j.delivery_xp AS xp,j.delivery_type AS type,j.state,j.balance_after::text AS "balanceAfter",j.min_seconds AS "minSeconds",j.max_seconds AS "maxSeconds",EXTRACT(EPOCH FROM clock_timestamp()-j.started_at)::float8 AS age';
const job=r=>({jobId:r.jobId,shiftId:r.shiftId,routeId:r.routeId,...(r.type?{type:r.type}:{}),destination:r.destination,reward:r.reward,xp:r.xp,remainingSeconds:Math.max(0,Math.min(r.maxSeconds,Math.floor(r.maxSeconds-Math.max(0,r.age))))});
const receipt=r=>({jobId:r.jobId,reward:r.reward,xp:r.xp,balanceAfter:r.balanceAfter});
const row=async(t,sql,args)=>(await t.query('SELECT '+fields+' FROM regal_courier_jobs j '+sql,args)).rows[0];
const byId=(t,id)=>row(t,'WHERE j.job_id=$1',[id]);
const slotFor=async(t,id,jobId)=>(await t.query('SELECT slot FROM regal_inventory_slots WHERE character_id=$1 AND parcel_job_id=$2 AND item_key=$3 AND quantity=1',[id,jobId,ITEM])).rows[0];
const activeShift=async(t,i)=>(await t.query("SELECT transport FROM regal_delivery_shifts WHERE shift_id=$1 AND character_id=$2 AND state='active'",[i.shiftId,i.characterId])).rows[0];
const rollbackPosition=Symbol('native player no longer at job');
const rollbackTransport=Symbol('assigned service vehicle no longer available');
const rollbackMonitor=Symbol('fragile observation unavailable');
function proven(check,...args){try{return typeof check==='function'&&check(...args)===true;}catch(_){return false;}}
const intact=(check,order)=>{try{return typeof check==='function'&&check(order.jobId,order.shiftId)==='intact';}catch(_){return false;}};
async function guardedTransaction(c,fn){try{return await c.tx(fn);}catch(e){if(e===rollbackPosition)return {code:'position'};if(e===rollbackTransport)return {code:'transportRequired'};if(e===rollbackMonitor)return {code:'monitorRequired'};throw e;}}
async function prepareParcels(c){
  await prepareShifts(c);
  // Prepare existing containers (not their gameplay flags) for explicit DB constraints.
  await require('../inventory/backpack').prepareBackpacks(c);
  await require('../inventory/ground').prepareGround(c);
  const sql=fs.readFileSync(path.join(__dirname,'051_delivery_parcels.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if(!(await t.query('SELECT version FROM regal_migrations WHERE version=51')).rows.length){
      for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
      await t.query('INSERT INTO regal_migrations(version) VALUES(51)');
    }
    if(!(await t.query('SELECT version FROM regal_migrations WHERE version=53')).rows.length){
      const types=fs.readFileSync(path.join(__dirname,'053_delivery_order_types.sql'),'utf8');
      for(const stmt of types.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
      await t.query('INSERT INTO regal_migrations(version) VALUES(53)');
    }
  });
}
// Caller has locked this character. Never touch trial (shift=NULL) or another character.
// The same transaction removes expired parcel slots and marks their orders expired.
async function expireAttachedLocked(t,id){
  await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE character_id=$1 AND delivery_shift_id IS NOT NULL AND state='active' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[id]);
  await t.query("DELETE FROM regal_inventory_slots s WHERE s.character_id=$1 AND s.parcel_job_id IN (SELECT job_id FROM regal_courier_jobs WHERE character_id=$1 AND delivery_shift_id IS NOT NULL AND state='expired')",[id]);
}
async function startParcel(c,input,route,current,serviceAvailable,cityEnabled=false,fragileReady){
  if(!valid(input)||!validTerms(route)||typeof current!=='function')return {code:'invalid'};
  const r={...route,pickup:point(route.pickup),dropoff:point(route.dropoff)};
  const scope=routeScope(r,cityEnabled),fragile=r.type==='fragile';if(!scope||fragile&&typeof fragileReady!=='function')return {code:'invalid'};
  return guardedTransaction(c,async t=>{
    const id=input.characterId;
    if(await lockInventory(t,input.owner,id)===null)return {code:'denied'};
    const shift=await activeShift(t,input);if(!shift)return {code:'denied'};
    const assigned=()=>shift.transport==='walk'||typeof serviceAvailable==='function'&&serviceAvailable(input.shiftId,shift.transport)===true;
    if(!assigned())return {code:'transportRequired'};
    const monitored=()=>!fragile||proven(fragileReady,input.jobId,input.shiftId,shift.transport);
    if(scope==='city'||fragile){
      const denied=cityDenial(await readProgression(t,input.owner,id),shift.transport);
      if(denied)return {code:denied};
    }
    if(!monitored())return {code:'monitorRequired'};
    if(!at(current,r.pickup))return {code:'position'};
    const prior=await byId(t,input.jobId);
    if(prior&&(prior.characterId!==id||prior.shiftId!==input.shiftId))return {code:'conflict'};
    await expireAttachedLocked(t,id);
    // Expiring an old trial frees the shared one-active index without treating it
    // as a professional order or touching its public payout contract.
    await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE character_id=$1 AND delivery_shift_id IS NULL AND state='active' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[id]);
    const existing=await row(t,"WHERE j.character_id=$1 AND j.state='active'",[id]);
    if(existing){
      if(existing.shiftId!==input.shiftId)return {code:'busy'};
      if(!await slotFor(t,id,existing.jobId))return {code:'missing'};
      return {code:'active',job:job(existing)};
    }
    if(prior)return {code:'conflict'};
    const vacant=(await t.query('SELECT n::int AS slot FROM generate_series(1,100) AS g(n) WHERE NOT EXISTS (SELECT 1 FROM regal_inventory_slots s WHERE s.character_id=$1 AND s.slot=g.n) ORDER BY n LIMIT 1',[id])).rows[0];
    if(!vacant)return {code:'full'};
    if(!at(current,r.pickup))return {code:'position'};
    if(!assigned())return {code:'transportRequired'};
    if(!monitored())return {code:'monitorRequired'};
    const inserted=(await t.query('INSERT INTO regal_courier_jobs(job_id,character_id,route_id,destination,reward,min_seconds,max_seconds,delivery_shift_id,delivery_xp,delivery_type) VALUES($1,$2,$3,$4::jsonb,$5::bigint,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING job_id',[input.jobId,id,r.id,JSON.stringify(r.dropoff),r.reward,r.minSeconds,r.maxSeconds,input.shiftId,r.xp,r.type??null])).rows[0];
    if(!inserted)return {code:'conflict'};
    await t.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity,parcel_job_id,parcel_shift_id) VALUES($1,$2,$3,1,$4,$5)',[id,vacant.slot,ITEM,input.jobId,input.shiftId]);
    if(!at(current,r.pickup))throw rollbackPosition;
    if(!assigned())throw rollbackTransport;
    if(!monitored())throw rollbackMonitor;
    const stored=await byId(t,input.jobId);
    if(!at(current,r.pickup))throw rollbackPosition;
    if(!assigned())throw rollbackTransport;
    if(!monitored())throw rollbackMonitor;
    return {code:'started',job:job(stored)};
  });
}
async function activeParcel(c,owner,id,shiftId){
  if(!identity(owner,id)||!hex(shiftId))return null;
  return c.tx(async t=>{
    if(await lockInventory(t,owner,id)===null||!await activeShift(t,{characterId:id,shiftId}))return null;
    await expireAttachedLocked(t,id);
    const existing=await row(t,"WHERE j.character_id=$1 AND j.delivery_shift_id=$2 AND j.state='active'",[id,shiftId]);
    return existing&&await slotFor(t,id,existing.jobId)?job(existing):null;
  });
}
// Shared authority for preflight and final transaction; preflight never debits or consumes.
async function checkHandoffLocked(t,input,current){
    const id=input.characterId;
    if(await lockInventory(t,input.owner,id)===null)return {code:'denied'};
    const order=await byId(t,input.jobId);
    if(!order||order.characterId!==id||order.shiftId!==input.shiftId)return {code:'denied'};
    if(order.state==='paid')return {code:'replayed',receipt:receipt(order)};
    if(order.state==='damaged')return {code:'damaged'};
    if(order.state==='expired'||order.age>=order.maxSeconds){
      await expireAttachedLocked(t,id);return {code:'expired'};
    }
    if(!await activeShift(t,input))return {code:'denied'};
    const parcel=await slotFor(t,id,order.jobId);
    if(!parcel)return {code:'missing'};
    if(!at(current,order.destination))return {code:'position'};
    if(order.age<order.minSeconds)return {code:'tooSoon'};
    return {code:'ready',order};
}
async function prepareHandoff(c,input,current,fragileCheck){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  return guardedTransaction(c,async t=>{
    const checked=await checkHandoffLocked(t,input,current);
    if(checked.code!=='ready')return checked;
    if(checked.order.type==='fragile'&&!intact(fragileCheck,checked.order))return {code:'monitorRequired'};
    return {code:'ready',destination:checked.order.destination};
  });
}
// Damage is not a client event and cannot be inferred from a missing sample,
// reconnect or vehicle loss. The future native adapter must supply an exact
// currently valid, observed damage proof; replay is terminal and does not pay.
async function markFragileDamaged(c,input,proof){
  if(!valid(input)||typeof proof!=='function')return {code:'invalid'};
  return guardedTransaction(c,async t=>{
    const id=input.characterId;
    if(await lockInventory(t,input.owner,id)===null)return {code:'denied'};
    const order=await byId(t,input.jobId);
    if(!order||order.characterId!==id||order.shiftId!==input.shiftId||order.type!=='fragile'||order.state==='paid')return {code:'denied'};
    if(order.state==='damaged')return {code:'damaged'};
    if(order.state==='expired'||order.age>=order.maxSeconds){await expireAttachedLocked(t,id);return {code:'expired'};}
    if(!await activeShift(t,input))return {code:'denied'};
    if(!await slotFor(t,id,order.jobId))return {code:'missing'};
    if(!proven(proof,order.jobId,order.shiftId))return {code:'monitorRequired'};
    const removed=(await t.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND parcel_job_id=$2 AND item_key=$3 AND quantity=1 RETURNING slot',[id,order.jobId,ITEM])).rows[0];
    if(!removed)throw new Error('Fragile parcel invariant');
    await t.query("UPDATE regal_courier_jobs SET state='damaged' WHERE job_id=$1",[order.jobId]);
    if(!proven(proof,order.jobId,order.shiftId))throw rollbackMonitor;
    return {code:'damaged'};
  });
}
async function finishParcel(c,input,current,fragileCheck){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  return guardedTransaction(c,async t=>{
    const checked=await checkHandoffLocked(t,input,current);
    if(checked.code!=='ready')return checked;
    const id=input.characterId,order=checked.order;
    const monitored=()=>order.type!=='fragile'||intact(fragileCheck,order);
    if(!monitored())return {code:'monitorRequired'};
    const paid=await applyInTransaction(t,{owner:input.owner,characterId:id,operationKey:'delivery:'+order.jobId,source:'job:delivery',delta:order.reward});
    if(paid.code!=='applied')return {code:paid.code==='overflow'?'overflow':'conflict'};
    if(!at(current,order.destination))throw rollbackPosition;
    const deleted=(await t.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND parcel_job_id=$2 AND item_key=$3 AND quantity=1 RETURNING slot',[id,order.jobId,ITEM])).rows[0];
    if(!deleted)throw new Error('Parcel invariant');
    await t.query("UPDATE regal_courier_jobs SET state='paid',balance_after=$2::bigint WHERE job_id=$1",[order.jobId,paid.receipt.balanceAfter]);
    if(!at(current,order.destination))throw rollbackPosition;
    if(!monitored())throw rollbackMonitor;
    return {code:'paid',receipt:receipt({...order,balanceAfter:paid.receipt.balanceAfter})};
  });
}
async function professionXp(c,owner,id){
  if(!identity(owner,id))return null;
  const r=(await c.query("SELECT COALESCE(SUM(j.delivery_xp::numeric),0)::text AS xp FROM regal_characters ch LEFT JOIN regal_courier_jobs j ON j.character_id=ch.id AND j.delivery_shift_id IS NOT NULL AND j.state='paid' WHERE ch.owner_id=$1 AND ch.id=$2 GROUP BY ch.id",[owner,id])).rows[0];
  return r?r.xp:null;
}
module.exports={prepareParcels,startParcel,activeParcel,prepareHandoff,finishParcel,markFragileDamaged,professionXp,expireAttachedLocked,ITEM};
