'use strict';
// Internal only: no game event may supply route terms, order ID, or XP.
const fs=require('fs');const path=require('path');
const {prepareShifts}=require('./shifts');
const {validRoute}=require('./courier');
const {routeScope,cityDenial,readProgression,transportDenial,normalizeThresholds,DEFAULT_THRESHOLDS}=require('./progression');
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
const fields='j.job_id AS "jobId",j.character_id::text AS "characterId",j.delivery_shift_id AS "shiftId",j.route_id AS "routeId",j.destination,j.reward::text AS reward,j.delivery_xp AS xp,j.delivery_type AS type,j.batch_id AS "batchId",j.state,j.balance_after::text AS "balanceAfter",j.min_seconds AS "minSeconds",j.max_seconds AS "maxSeconds",EXTRACT(EPOCH FROM clock_timestamp()-j.started_at)::float8 AS age';
const job=r=>({jobId:r.jobId,shiftId:r.shiftId,routeId:r.routeId,...(r.type?{type:r.type}:{}),destination:r.destination,reward:r.reward,xp:r.xp,remainingSeconds:Math.max(0,Math.min(r.maxSeconds,Math.floor(r.maxSeconds-Math.max(0,r.age))))});
const receipt=r=>({jobId:r.jobId,reward:r.reward,xp:r.xp,balanceAfter:r.balanceAfter});
const row=async(t,sql,args)=>(await t.query('SELECT '+fields+' FROM regal_courier_jobs j '+sql,args)).rows[0];
const byId=(t,id)=>row(t,'WHERE j.job_id=$1',[id]);
const slotFor=async(t,id,jobId)=>(await t.query('SELECT slot FROM regal_inventory_slots WHERE character_id=$1 AND parcel_job_id=$2 AND item_key=$3 AND quantity=1',[id,jobId,ITEM])).rows[0];
const activeShift=async(t,i)=>(await t.query("SELECT transport FROM regal_delivery_shifts WHERE shift_id=$1 AND character_id=$2 AND state='active'",[i.shiftId,i.characterId])).rows[0];
const rollbackPosition=Symbol('native player no longer at job');
const rollbackTransport=Symbol('assigned service vehicle no longer available');
const rollbackConflict=Symbol('batch issue conflict');
const rollbackMonitor=Symbol('fragile observation unavailable');
function proven(check,...args){try{return typeof check==='function'&&check(...args)===true;}catch(_){return false;}}
const intact=(check,order)=>{try{return typeof check==='function'&&check(order.jobId,order.shiftId)==='intact';}catch(_){return false;}};
async function guardedTransaction(c,fn,beforeCommit){try{return await c.tx(fn,beforeCommit);}catch(e){if(e===rollbackPosition)return {code:'position'};if(e===rollbackTransport)return {code:'transportRequired'};if(e===rollbackConflict)return {code:'conflict'};if(e===rollbackMonitor)return {code:'monitorRequired'};throw e;}}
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
    if(!(await t.query('SELECT version FROM regal_migrations WHERE version=54')).rows.length){
      const batches=fs.readFileSync(path.join(__dirname,'054_delivery_batches.sql'),'utf8');
      for(const stmt of batches.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
      await t.query('INSERT INTO regal_migrations(version) VALUES(54)');
    }
  });
}
async function closeBatchesLocked(t,id){
  await t.query("UPDATE regal_delivery_batches b SET state='closed' WHERE character_id=$1 AND state='active' AND NOT EXISTS (SELECT 1 FROM regal_courier_jobs j WHERE j.batch_id=b.batch_id AND j.state='active')",[id]);
}
// Caller has locked this character. Never touch trial (shift=NULL) or another character.
// The same transaction removes expired parcel slots and marks their orders expired.
async function expireAttachedLocked(t,id){
  await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE character_id=$1 AND delivery_shift_id IS NOT NULL AND state='active' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[id]);
  await t.query("DELETE FROM regal_inventory_slots s WHERE s.character_id=$1 AND s.parcel_job_id IN (SELECT job_id FROM regal_courier_jobs WHERE character_id=$1 AND delivery_shift_id IS NOT NULL AND state='expired')",[id]);
  if((await t.query('SELECT version FROM regal_migrations WHERE version=54')).rows.length)await closeBatchesLocked(t,id);
}
async function startParcel(c,input,route,current,serviceAvailable,cityEnabled=false,fragileReady,thresholds=DEFAULT_THRESHOLDS){
  const cfg=normalizeThresholds(thresholds);
  if(!cfg||!valid(input)||!validTerms(route)||typeof current!=='function')return {code:'invalid'};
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
      const denied=cityDenial(await readProgression(t,input.owner,id,cfg),shift.transport);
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
      if(existing.batchId||existing.shiftId!==input.shiftId)return {code:'busy'};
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
    const existing=await row(t,"WHERE j.character_id=$1 AND j.delivery_shift_id=$2 AND j.state='active' AND j.batch_id IS NULL",[id,shiftId]);
    return existing&&await slotFor(t,id,existing.jobId)?job(existing):null;
  });
}
// Shared authority for preflight and final transaction; preflight never debits or consumes.
async function checkHandoffLocked(t,input,current,batchId=null){
    const id=input.characterId;
    if(await lockInventory(t,input.owner,id)===null)return {code:'denied'};
    const order=await byId(t,input.jobId);
    if(!order||order.characterId!==id||order.shiftId!==input.shiftId||order.batchId!==batchId)return {code:'denied'};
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
async function prepareHandoffInternal(c,input,current,fragileCheck,batchId){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  return guardedTransaction(c,async t=>{
    const checked=await checkHandoffLocked(t,input,current,batchId);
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
async function finishParcelInternal(c,input,current,fragileCheck,batchId){
  if(!valid(input)||typeof current!=='function')return {code:'invalid'};
  let commitGuard;
  return guardedTransaction(c,async t=>{
    const checked=await checkHandoffLocked(t,input,current,batchId);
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
    if(batchId){await closeBatchesLocked(t,id);if(!at(current,order.destination))throw rollbackPosition;}
    // The real database adapter executes this synchronous guard after the
    // transaction callback and immediately before submitting COMMIT. A
    // lifecycle transition in that gap still rolls back the exact payout.
    commitGuard=()=>{if(!at(current,order.destination)||!current())throw rollbackPosition;if(!monitored())throw rollbackMonitor;if(!at(current,order.destination)||!current())throw rollbackPosition;};
    return {code:'paid',receipt:receipt({...order,balanceAfter:paid.receipt.balanceAfter})};
  },()=>{commitGuard?.();});
}
const validBatch=i=>i&&identity(i.owner,i.characterId)&&hex(i.shiftId)&&hex(i.batchId);
const prepareHandoff=(c,input,current,fragileCheck)=>prepareHandoffInternal(c,input,current,fragileCheck,null);
const finishParcel=(c,input,current,fragileCheck)=>finishParcelInternal(c,input,current,fragileCheck,null);
const prepareBatchHandoff=(c,input,current)=>validBatch(input)?prepareHandoffInternal(c,input,current,null,input.batchId):Promise.resolve({code:'invalid'});
const finishBatchParcel=(c,input,current)=>validBatch(input)?finishParcelInternal(c,input,current,null,input.batchId):Promise.resolve({code:'invalid'});
const batchRow=async(t,id,shiftId)=>(await t.query(`SELECT batch_id AS "batchId",size FROM regal_delivery_batches WHERE character_id=$1 AND shift_id=$2 AND state='active'`,[id,shiftId])).rows[0];
async function batchSnapshot(t,id,b){
  const rows=(await t.query('SELECT '+fields+' FROM regal_courier_jobs j WHERE j.batch_id=$1 AND j.character_id=$2 ORDER BY j.batch_ordinal',[b.batchId,id])).rows;
  if(rows.length!==b.size)return null;
  const jobs=[];
  for(const order of rows)if(order.state==='active'){
    if(!await slotFor(t,id,order.jobId))return null;
    jobs.push(job(order));
  }
  return {batchId:b.batchId,total:b.size,paid:rows.filter(r=>r.state==='paid').length,expired:rows.filter(r=>r.state==='expired').length,jobs};
}
async function activeBatch(c,owner,id,shiftId){
  if(!identity(owner,id)||!hex(shiftId))return null;
  return c.tx(async t=>{
    if(await lockInventory(t,owner,id)===null||!await activeShift(t,{characterId:id,shiftId}))return null;
    await expireAttachedLocked(t,id);
    const b=await batchRow(t,id,shiftId);
    // A known but inconsistent batch is not an empty warehouse.
    return b?(await batchSnapshot(t,id,b)||{batchId:b.batchId,missing:true}):null;
  });
}
function snapshotBatchTerms(items){
  if(!Array.isArray(items)||items.length<3||items.length>5||!items.every(i=>i&&hex(i.jobId)&&validTerms(i.route)&&i.route.type==='parcel'&&routeScope(i.route,true)))return null;
  if(new Set(items.map(i=>i.jobId)).size!==items.length||new Set(items.map(i=>i.route.id)).size!==items.length)return null;
  const result=items.map(i=>({jobId:i.jobId,route:{...i.route,pickup:point(i.route.pickup),dropoff:point(i.route.dropoff)}}));
  const pickup=result[0].route.pickup;
  if(result.some(i=>['x','y','z','dimension'].some(k=>i.route.pickup[k]!==pickup[k])))return null;
  for(let i=0;i<result.length;i++)for(let j=0;j<i;j++)if(isWithin(result[i].route.dropoff,result[j].route.dropoff,6))return null;
  return result;
}
// Internal server-supplied batch only. Clients cannot supply addresses, amounts,
// item identities, rank or assignment proof. Each successful handoff uses the
// existing single-address cash ledger and protected parcel transaction.
async function startBatch(c,input,items,current,serviceAvailable,thresholds=DEFAULT_THRESHOLDS){
  const list=snapshotBatchTerms(items),cfg=normalizeThresholds(thresholds);
  if(!cfg||!validBatch(input)||!list||typeof current!=='function'||typeof serviceAvailable!=='function')return {code:'invalid'};
  const pickup=list[0].route.pickup;
  return guardedTransaction(c,async t=>{
    const id=input.characterId;
    if(await lockInventory(t,input.owner,id)===null)return {code:'denied'};
    const shift=await activeShift(t,input);if(!shift)return {code:'denied'};
    if(shift.transport==='walk')return {code:'transportRequired'};
    const profile=await readProgression(t,input.owner,id,cfg);
    if(!profile||profile.maxBatch<list.length)return {code:'rankRequired'};
    const denied=transportDenial(profile,shift.transport);if(denied)return {code:denied};
    const assigned=()=>proven(serviceAvailable,input.shiftId,shift.transport);
    if(!assigned())return {code:'transportRequired'};
    if(!at(current,pickup))return {code:'position'};
    await expireAttachedLocked(t,id);
    await t.query("UPDATE regal_courier_jobs SET state='expired' WHERE character_id=$1 AND delivery_shift_id IS NULL AND state='active' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[id]);
    const existing=await batchRow(t,id,input.shiftId);
    if(existing){
      const batch=await batchSnapshot(t,id,existing);
      return batch?{code:'active',batch}:{code:'missing'};
    }
    if(await row(t,"WHERE j.character_id=$1 AND j.state='active'",[id]))return {code:'busy'};
    if((await t.query('SELECT 1 FROM regal_delivery_batches WHERE batch_id=$1',[input.batchId])).rows.length)return {code:'conflict'};
    const vacant=(await t.query('SELECT n::int AS slot FROM generate_series(1,100) AS g(n) WHERE NOT EXISTS (SELECT 1 FROM regal_inventory_slots s WHERE s.character_id=$1 AND s.slot=g.n) ORDER BY n LIMIT $2',[id,list.length])).rows;
    if(vacant.length!==list.length)return {code:'full'};
    if(!at(current,pickup))return {code:'position'};
    if(!assigned())return {code:'transportRequired'};
    const made=(await t.query('INSERT INTO regal_delivery_batches(batch_id,character_id,shift_id,size) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING batch_id',[input.batchId,id,input.shiftId,list.length])).rows[0];
    if(!made)return {code:'conflict'};
    for(let i=0;i<list.length;i++){
      const {jobId,route:r}=list[i];
      const put=(await t.query('INSERT INTO regal_courier_jobs(job_id,character_id,route_id,destination,reward,min_seconds,max_seconds,delivery_shift_id,delivery_xp,delivery_type,batch_id,batch_size,batch_ordinal) VALUES($1,$2,$3,$4::jsonb,$5::bigint,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING RETURNING job_id',[jobId,id,r.id,JSON.stringify(r.dropoff),r.reward,r.minSeconds,r.maxSeconds,input.shiftId,r.xp,r.type,input.batchId,list.length,i+1])).rows[0];
      if(!put)throw rollbackConflict;
      await t.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity,parcel_job_id,parcel_shift_id) VALUES($1,$2,$3,1,$4,$5)',[id,vacant[i].slot,ITEM,jobId,input.shiftId]);
    }
    const batch=await batchSnapshot(t,id,{batchId:input.batchId,size:list.length});
    if(!batch)throw new Error('Batch parcel invariant');
    if(!at(current,pickup))throw rollbackPosition;
    if(!assigned())throw rollbackTransport;
    return {code:'started',batch};
  });
}
// Read-only confirmation of the exact previously issued order. No native
// position, inventory lock, expiry mutation, animation or cash application.
// Persisted state is authoritative, even after the shift is closed.
async function readSettlement(c,input){
  if(!valid(input)||input.batchId!=null&&!hex(input.batchId))return {code:'invalid'};
  const r=(await c.query(`SELECT j.job_id AS "jobId",j.delivery_shift_id AS "shiftId",j.batch_id AS "batchId",
    j.state,j.reward::text AS reward,j.delivery_xp AS xp,j.balance_after::text AS "balanceAfter",
    CASE WHEN j.batch_id IS NOT NULL THEN (
      SELECT jsonb_build_object('total',j.batch_size,'paid',COUNT(*) FILTER (WHERE member.state='paid'),
        'expired',COUNT(*) FILTER (WHERE member.state='expired'))
      FROM regal_courier_jobs member WHERE member.batch_id=j.batch_id AND member.character_id=j.character_id
        AND member.delivery_shift_id=j.delivery_shift_id
      HAVING COUNT(*)=j.batch_size
    ) END AS progress
    FROM regal_courier_jobs j JOIN regal_characters ch ON ch.id=j.character_id
    WHERE ch.owner_id=$1 AND ch.id=$2 AND j.delivery_shift_id=$3 AND j.job_id=$4
      AND j.batch_id IS NOT DISTINCT FROM $5::text`,
    [input.owner,input.characterId,input.shiftId,input.jobId,input.batchId??null])).rows[0];
  if(!r)return {code:'denied'};
  if(!['active','paid','expired','damaged'].includes(r.state)||r.state==='paid'&&(r.balanceAfter==null||r.xp==null))return {code:'unavailable'};
  return {code:'settlement',status:r.state,shiftId:r.shiftId,jobId:r.jobId,batchId:r.batchId,
    ...(r.state==='paid'?{receipt:receipt(r)}:{}),...(r.progress?{progress:r.progress}:{})};
}
async function professionXp(c,owner,id){
  if(!identity(owner,id))return null;
  const r=(await c.query("SELECT COALESCE(SUM(j.delivery_xp::numeric),0)::text AS xp FROM regal_characters ch LEFT JOIN regal_courier_jobs j ON j.character_id=ch.id AND j.delivery_shift_id IS NOT NULL AND j.state='paid' WHERE ch.owner_id=$1 AND ch.id=$2 GROUP BY ch.id",[owner,id])).rows[0];
  return r?r.xp:null;
}
module.exports={prepareParcels,startParcel,activeParcel,prepareHandoff,finishParcel,startBatch,activeBatch,prepareBatchHandoff,finishBatchParcel,markFragileDamaged,readSettlement,professionXp,expireAttachedLocked,ITEM};
