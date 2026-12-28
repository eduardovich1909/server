'use strict';
// Trusted server domain only. No events, entities, boot migration or default map.
const fs=require('fs'),path=require('path');
const {prepareCash,applyInTransaction}=require('../economy/cash');
const {testConfig}=require('../characters/domain');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {hasCourierWork}=require('./active-work');
const hex=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const identity=(o,id)=>typeof o==='string'&&o.length>=1&&o.length<=128&&typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const valid=i=>i&&identity(i.owner,i.characterId)&&hex(i.shiftId);
const validTask=i=>valid(i)&&hex(i.taskId);
const point=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
const coord=({x,y,z,dimension})=>({x,y,z,dimension});
const distance=(a,b)=>a.dimension===b.dimension?Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z):Infinity;
const same=(a,b)=>distance(a,b)===0;
const label=v=>typeof v==='string'&&v.trim()===v&&v.length>=1&&v.length<=64&&!/[\x00-\x1f\x7f]/.test(v);
function validRoute(r,office){
 return !!(r&&point(office)&&typeof r.id==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(r.id)&&label(r.material)&&point(r.pickup)&&point(r.site)&&
 distance(r.pickup,office)>6&&distance(r.pickup,office)<=100&&distance(r.site,office)>6&&distance(r.site,office)<=200&&distance(r.pickup,r.site)>6&&distance(r.pickup,r.site)<=150&&
 typeof r.reward==='string'&&/^[1-9][0-9]{0,6}$/.test(r.reward)&&Number(r.reward)<=1000000&&Number.isInteger(r.xp)&&r.xp>=1&&r.xp<=100000&&
 Number.isInteger(r.minCarrySeconds)&&r.minCarrySeconds>=2&&r.minCarrySeconds<=300&&Number.isInteger(r.buildSeconds)&&r.buildSeconds>=2&&r.buildSeconds<=12&&Number.isInteger(r.maxSeconds)&&r.maxSeconds>r.minCarrySeconds+r.buildSeconds&&r.maxSeconds<=3600);
}
function options(env,config){
 if(env?.REGAL_CONSTRUCTION_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_COURIER_ENABLED==='1'||env.REGAL_QA_DATABASE_URL)return null;
 try{
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  const a=env.REGAL_CONSTRUCTION_FOREMAN,b=env.REGAL_CONSTRUCTION_ROUTES;
  if(typeof a!=='string'||a.length>512||typeof b!=='string'||b.length>4096)return null;
  const office=JSON.parse(a),routes=JSON.parse(b);
  if(!point(office)||!Number.isFinite(office.heading)||office.heading<0||office.heading>=360||!Array.isArray(routes)||routes.length<1||routes.length>3)return null;
  const ids=new Set(),out=[];
  for(const r of routes){
   if(!validRoute(r,office)||ids.has(r.id)||out.some(x=>!same(x.pickup,r.pickup)||distance(x.site,r.site)<=6))return null;
   ids.add(r.id);out.push(Object.freeze({...r,pickup:Object.freeze(coord(r.pickup)),site:Object.freeze(coord(r.site))}));
  }
  return Object.freeze({office:Object.freeze({...coord(office),heading:office.heading}),routes:Object.freeze(out)});
 }catch(_){return null;}
}
async function prepare(c){
 await prepareCash(c);
 const sql=fs.readFileSync(path.join(__dirname,'055_construction.sql'),'utf8');
 await c.tx(async t=>{await t.query('SELECT pg_advisory_xact_lock(756721,1)');
  if((await t.query('SELECT version FROM regal_migrations WHERE version=55')).rows.length)return;
  for(const stmt of sql.split(';').map(x=>x.trim()).filter(Boolean))await t.query(stmt);
  await t.query('INSERT INTO regal_migrations(version) VALUES(55)');
 });
}
const shiftFields='shift_id AS "shiftId",character_id::text AS "characterId",office,state,started_at AS "startedAt",ended_at AS "endedAt",report_completed AS completed,report_earned::text AS earned,report_xp::text AS xp,FLOOR(EXTRACT(EPOCH FROM ended_at-started_at))::bigint::text AS seconds';
const taskFields='task_id AS "taskId",shift_id AS "shiftId",character_id::text AS "characterId",route_id AS "routeId",material,pickup,site,reward::text AS reward,xp,min_carry_seconds AS "minCarrySeconds",build_seconds AS "buildSeconds",max_seconds AS "maxSeconds",state,balance_after::text AS "balanceAfter",EXTRACT(EPOCH FROM clock_timestamp()-started_at)::float8 AS age';
const shiftRecord=r=>({shiftId:r.shiftId,office:r.office,state:r.state,startedAt:new Date(r.startedAt).toISOString(),endedAt:r.endedAt?new Date(r.endedAt).toISOString():null});
const taskRecord=r=>({taskId:r.taskId,shiftId:r.shiftId,routeId:r.routeId,material:r.material,pickup:r.pickup,site:r.site,reward:r.reward,xp:r.xp,buildSeconds:r.buildSeconds,remainingSeconds:Math.max(0,Math.floor(r.maxSeconds-Math.max(0,r.age)))});
const report=r=>({completed:r.completed,earned:r.earned,xp:r.xp,seconds:Number(r.seconds)});
const receipt=r=>({taskId:r.taskId,reward:r.reward,xp:r.xp,balanceAfter:r.balanceAfter});
const lock=async(t,i)=>Boolean((await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[i.owner,i.characterId])).rows[0]);
const shiftRow=async(t,sql,args)=>(await t.query('SELECT '+shiftFields+' FROM regal_construction_shifts '+sql,args)).rows[0];
const taskRow=async(t,sql,args)=>(await t.query('SELECT '+taskFields+' FROM regal_construction_tasks '+sql,args)).rows[0];
const byShift=(t,i)=>shiftRow(t,'WHERE shift_id=$1 AND character_id=$2',[i.shiftId,i.characterId]);
const byTask=(t,i)=>taskRow(t,'WHERE task_id=$1 AND shift_id=$2 AND character_id=$3',[i.taskId,i.shiftId,i.characterId]);
const liveTask=(t,id)=>taskRow(t,"WHERE character_id=$1 AND state='carrying'",[id]);
const expire=async(t,id)=>t.query("UPDATE regal_construction_tasks SET state='expired' WHERE character_id=$1 AND state='carrying' AND clock_timestamp()>=started_at+max_seconds*interval '1 second'",[id]);
function at(current,target){try{return isWithin(interactionOrigin(current()),target,3);}catch(_){return false;}}
function proven(proof,i,r){try{return typeof proof==='function'&&proof(i.taskId,i.shiftId,r.buildSeconds)===true;}catch(_){return false;}}
const rollback={position:Symbol(),proofRequired:Symbol(),expired:Symbol(),conflict:Symbol()};
async function transaction(c,fn,beforeCommit){try{return await c.tx(fn,beforeCommit);}catch(e){for(const [code,s] of Object.entries(rollback))if(e===s)return {code};throw e;}}
// The native position read can itself trigger a lifecycle callback. The
// final current() check must follow that read, including at the real COMMIT
// boundary; a stale actor cannot commit even if the native ID was reused.
function commitAt(current,target){if(!at(current,target)||!current())throw rollback.position;}
async function activeShift(c,owner,id){
 if(!identity(owner,id))return null;
 const r=await shiftRow(c,"WHERE character_id IN (SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2) AND state='active'",[owner,id]);
 return r?shiftRecord(r):null;
}
async function startShift(c,i,office,current){
 if(!valid(i)||!point(office)||typeof current!=='function')return {code:'invalid'};
 const target=coord(office);let wrote=false;
 return transaction(c,async t=>{
  if(!await lock(t,i))return {code:'denied'};
  if(!at(current,target))return {code:'position'};
  const prior=await shiftRow(t,'WHERE shift_id=$1',[i.shiftId]);
  if(prior)return prior.characterId===i.characterId&&at(current,prior.office)?{code:'replayed',shift:shiftRecord(prior)}:{code:'conflict'};
  const active=await shiftRow(t,"WHERE character_id=$1 AND state='active'",[i.characterId]);
  if(active)return at(current,active.office)?{code:'active',shift:shiftRecord(active)}:{code:'position'};
  if(await hasCourierWork(t,i.characterId))return {code:'activityBusy'};
  if(!at(current,target))return {code:'position'};
  const r=(await t.query('INSERT INTO regal_construction_shifts(shift_id,character_id,office) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING '+shiftFields,[i.shiftId,i.characterId,JSON.stringify(target)])).rows[0];
  if(!r)return {code:'conflict'};
  if(!at(current,target))throw rollback.position;
  wrote=true;return {code:'started',shift:shiftRecord(r)};
 },()=>{if(wrote)commitAt(current,target);});
}
async function activeTask(c,owner,id,shiftId){
 if(!identity(owner,id)||!hex(shiftId))return null;
 return c.tx(async t=>{
  const i={owner,characterId:id,shiftId};
  if(!await lock(t,i)||(await byShift(t,i))?.state!=='active')return null;
  await expire(t,id);
  const r=await liveTask(t,id);return r?.shiftId===shiftId?taskRecord(r):null;
 });
}
async function pickup(c,i,route,current){
 if(!validTask(i)||!route||typeof current!=='function')return {code:'invalid'};
 let commitTarget;return transaction(c,async t=>{
  if(!await lock(t,i))return {code:'denied'};
  const shift=await byShift(t,i);
  if(shift?.state!=='active')return {code:'denied'};
  if(!validRoute(route,shift.office))return {code:'invalid'};
  const r={...route,pickup:coord(route.pickup),site:coord(route.site)};
  if(!at(current,r.pickup))return {code:'position'};
  const prior=await taskRow(t,'WHERE task_id=$1',[i.taskId]);
  if(prior&&(prior.characterId!==i.characterId||prior.shiftId!==i.shiftId))return {code:'conflict'};
  await expire(t,i.characterId);
  const active=await liveTask(t,i.characterId);
  if(active)return active.shiftId===i.shiftId&&at(current,r.pickup)?{code:'active',task:taskRecord(active)}:{code:'conflict'};
  if(prior)return {code:'conflict'};
  if(!at(current,r.pickup))return {code:'position'};
  const created=(await t.query('INSERT INTO regal_construction_tasks(task_id,shift_id,character_id,route_id,material,pickup,site,reward,xp,min_carry_seconds,build_seconds,max_seconds) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::bigint,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING '+taskFields,[i.taskId,i.shiftId,i.characterId,r.id,r.material,JSON.stringify(r.pickup),JSON.stringify(r.site),r.reward,r.xp,r.minCarrySeconds,r.buildSeconds,r.maxSeconds])).rows[0];
  if(!created)return {code:'conflict'};
  if(!at(current,r.pickup))throw rollback.position;
  commitTarget=r.pickup;return {code:'started',task:taskRecord(created)};
 },()=>{if(commitTarget)commitAt(current,commitTarget);});
}
async function check(t,i,current,final){
 if(!await lock(t,i))return {code:'denied'};
 const r=await byTask(t,i);
 if(!r)return {code:'denied'};
 if(r.state==='paid')return at(current,r.site)?{code:'replayed',receipt:receipt(r)}:{code:'position'};
 if(r.state==='expired'||r.age>=r.maxSeconds){await expire(t,i.characterId);return {code:'expired'};}
 if((await byShift(t,i))?.state!=='active')return {code:'denied'};
 if(!at(current,r.site))return {code:'position'};
 if(r.age<r.minCarrySeconds+(final?r.buildSeconds:0))return {code:'tooSoon'};
 return {code:'ready',row:r};
}
async function prepareBuild(c,i,current){
 if(!validTask(i)||typeof current!=='function')return {code:'invalid'};
 return transaction(c,async t=>{const r=await check(t,i,current,false);return r.code==='ready'?{code:'ready',site:r.row.site,buildSeconds:r.row.buildSeconds}:r;});
}
async function finish(c,i,current,proof){
 if(!validTask(i)||typeof current!=='function'||typeof proof!=='function')return {code:'invalid'};
 let commitRow;return transaction(c,async t=>{
  const checked=await check(t,i,current,true);
  if(checked.code!=='ready')return checked;
  const r=checked.row;
  if(!proven(proof,i,r))return {code:'proofRequired'};
  if(!at(current,r.site))return {code:'position'};
  const paid=await applyInTransaction(t,{owner:i.owner,characterId:i.characterId,operationKey:'construction:'+i.taskId,source:'job:construction',delta:r.reward});
  if(paid.code!=='applied')return {code:paid.code==='overflow'?'overflow':'conflict'};
  const updated=(await t.query("UPDATE regal_construction_tasks SET state='paid',paid_at=clock_timestamp(),balance_after=$2::bigint WHERE task_id=$1 AND state='carrying' AND clock_timestamp()<started_at+max_seconds*interval '1 second' RETURNING "+taskFields,[i.taskId,paid.receipt.balanceAfter])).rows[0];
  if(!updated)throw rollback.expired;
  if(!at(current,r.site))throw rollback.position;
  if(!proven(proof,i,r))throw rollback.proofRequired;
  if(updated.age>=r.maxSeconds)throw rollback.expired;
  commitRow=r;return {code:'paid',receipt:receipt(updated)};
 },()=>{if(commitRow){commitAt(current,commitRow.site);if(!proven(proof,i,commitRow))throw rollback.proofRequired;commitAt(current,commitRow.site);}});
}
// Recover a committed payout by its exact prior order, even after shift closure.
 // No position check, locks, expiry, migration, animation or money mutation.
async function readReceipt(c,i){
 if(!validTask(i))return {code:'invalid'};
 const r=(await c.query('SELECT t.task_id AS "taskId",t.shift_id AS "shiftId",t.state,t.reward::text AS reward,t.xp,t.balance_after::text AS "balanceAfter" FROM regal_construction_tasks t JOIN regal_characters ch ON ch.id=t.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND t.shift_id=$3 AND t.task_id=$4',[i.owner,i.characterId,i.shiftId,i.taskId])).rows[0];
 if(!r)return {code:'denied'};
 if(!['carrying','paid','expired'].includes(r.state)||r.state==='paid'&&(typeof r.balanceAfter!=='string'||!/^(0|[1-9][0-9]{0,15})$/.test(r.balanceAfter)||Number(r.balanceAfter)>Number.MAX_SAFE_INTEGER))return {code:'unavailable'};
 return {code:'receipt',status:r.state,shiftId:r.shiftId,taskId:r.taskId,...(r.state==='paid'?{receipt:receipt(r)}:{})};
}
async function progress(c,owner,id,shiftId=null){
 if(!identity(owner,id)||shiftId!==null&&!hex(shiftId))return null;
 const r=(await c.query("SELECT COALESCE(SUM(t.xp::numeric),0)::text AS xp, COUNT(t.task_id) FILTER (WHERE t.shift_id=$3::text)::int AS completed FROM regal_characters ch LEFT JOIN regal_construction_tasks t ON t.character_id=ch.id AND t.state='paid' WHERE ch.owner_id=$1 AND ch.id=$2 GROUP BY ch.id",[owner,id,shiftId])).rows[0];
 return r?{xp:r.xp,completed:r.completed}:null;
}
async function experience(c,owner,id){return (await progress(c,owner,id))?.xp??null;}
async function endShift(c,i,current){
 if(!valid(i)||typeof current!=='function')return {code:'invalid'};
 let commitTarget;return transaction(c,async t=>{
  if(!await lock(t,i))return {code:'denied'};
  const r=await byShift(t,i);if(!r)return {code:'denied'};
  if(!at(current,r.office))return {code:'position'};
  if(r.state==='ended')return {code:'replayed',shift:shiftRecord(r),report:report(r)};
  await expire(t,i.characterId);
  if(await liveTask(t,i.characterId))return {code:'busy'};
  const totals=(await t.query("SELECT COUNT(*)::int AS completed,COALESCE(SUM(reward::numeric),0)::text AS earned,COALESCE(SUM(xp::numeric),0)::text AS xp FROM regal_construction_tasks WHERE shift_id=$1 AND state='paid'",[i.shiftId])).rows[0];
  if(!at(current,r.office))return {code:'position'};
  const ended=(await t.query("UPDATE regal_construction_shifts SET state='ended',ended_at=GREATEST(started_at,clock_timestamp()),report_completed=$2,report_earned=$3::numeric,report_xp=$4::numeric WHERE shift_id=$1 AND state='active' RETURNING "+shiftFields,[i.shiftId,totals.completed,totals.earned,totals.xp])).rows[0];
  if(!ended)throw rollback.conflict;
  if(!at(current,r.office))throw rollback.position;
  commitTarget=r.office;return {code:'ended',shift:shiftRecord(ended),report:report(ended)};
 },()=>{if(commitTarget)commitAt(current,commitTarget);});
}
module.exports={prepare,options,validRoute,startShift,activeShift,pickup,activeTask,prepareBuild,finish,readReceipt,experience,progress,endShift};
