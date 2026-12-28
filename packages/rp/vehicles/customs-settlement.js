'use strict';
// Closed server-side settlement only. No native setter, public event, boot,
// menu activation, native compatibility or fallback operator configuration.
// Host must persist the pending intent BEFORE attempting a native install;
// failed/unknown operations are recovered, never automatically reapplied.
const fs=require('fs'),path=require('path');
const {prepareCustomsObservations}=require('./customs-observed');
const {prepareCash,applyInTransaction,readCash}=require('../economy/cash');
const {createCustomsCatalog}=require('./customs');
const {vehicleId}=require('./ownership');
const {createStationObserver,sameStationDriver}=require('./station-context');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.prototype.hasOwnProperty.call(v,x));
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const semantic=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const price=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&BigInt(v)<=9007199254740991n;
const rev=v=>vehicleId(v)&&!/\s/.test(v);
const validIdentity=i=>i&&typeof i==='object'&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&Number(i.characterId)<=2147483647;
const columns='order_key AS "orderKey",vehicle_id::text AS "vehicleId",character_id::text AS "characterId",model_key AS model,catalog_version AS "catalogVersion",catalog_digest AS "catalogDigest",before_revision::text AS "beforeRevision",slot_key AS slot,before_option AS "beforeOption",target_option AS option,price::text AS price,state,after_revision::text AS "afterRevision",balance_after::text AS "balanceAfter"';
const obsCols='observation_key AS "observationKey",revision::text AS revision,model_key AS model,catalog_version AS "catalogVersion",catalog_digest AS "catalogDigest",native_revision AS "nativeRevision",parts';
const receipt=r=>Object.freeze({orderKey:r.orderKey,vehicleId:r.vehicleId,model:r.model,slot:r.slot,beforeOption:r.beforeOption,option:r.option,price:r.price,state:r.state,beforeRevision:r.beforeRevision,afterRevision:r.afterRevision,balanceAfter:r.balanceAfter});
class AccessLost extends Error {}
class ProofLost extends Error {}
class Conflict extends Error {}
async function prepareCustomsSettlement(c){
 await prepareCustomsObservations(c);await prepareCash(c);
 const sql=fs.readFileSync(path.join(__dirname,'124_customs_install_intents.sql'),'utf8');
 await c.tx(async t=>{await t.query('SELECT pg_advisory_xact_lock(756721,1)');
  if((await t.query('SELECT version FROM regal_migrations WHERE version=124')).rows.length)return;
  for(const stmt of sql.split('-- statement').map(x=>x.trim()).filter(Boolean))await t.query(stmt);
  await t.query('INSERT INTO regal_migrations(version) VALUES(124)');
 });
}
const clock=()=>Number(process.hrtime.bigint()/1000000n),TTL=8000;
function createCustomsSettlement({catalog:raw,approved,installationAccepted,garage,getIdentity,canTune,verifyInstalled,db,now=clock}={}){
 const catalog=createCustomsCatalog(raw,approved);
 if(!catalog||installationAccepted!==true||typeof garage?.observeDriver!=='function'||typeof getIdentity!=='function'||typeof canTune!=='function'||typeof verifyInstalled!=='function'||typeof db?.query!=='function'||typeof db?.tx!=='function'||typeof now!=='function')throw TypeError('Missing accepted closed Customs settlement host');
 const observe=createStationObserver(catalog.locations,p=>{const i=getIdentity(p),d=garage.observeDriver(p);return i&&d?.identity===i&&canTune(p,d)===true&&getIdentity(p)===i?d:null;});
 const active=new WeakMap(),actors=new Set(),actor=s=>JSON.stringify([s.owner,s.characterId]);
 const time=()=>{try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_){return null;}};
 const sameCatalog=r=>r?.catalogVersion===catalog.version&&r?.catalogDigest===catalog.digest;
 function parts(m,row){
  if(!sameCatalog(row)||row.model!==m.model||!rev(row.revision)||!token(row.observationKey)||typeof row.nativeRevision!=='string'||!row.nativeRevision||!Array.isArray(row.parts)||row.parts.length!==m.slots.length)return null;
  const seen=new Set(),out=[];
  for(const x of row.parts){
   if(!exact(x,['slot','option'])||seen.has(x.slot))return null;
   const slot=m.slots.find(s=>s.key===x.slot);if(!slot?.options.some(o=>o.key===x.option))return null;
   seen.add(x.slot);
  }
  for(const s of m.slots)out.push(Object.freeze({slot:s.key,option:row.parts.find(x=>x.slot===s.key).option}));
  return Object.freeze(out);
 }
 const compare=(a,b)=>a&&b&&a.length===b.length&&a.every((x,j)=>x.slot===b[j].slot&&x.option===b[j].option);
 const beforeAfter=(a,b,row)=>a&&b&&a.length===b.length&&a.every((x,j)=>x.slot===b[j].slot&&(x.slot===row.slot?x.option===row.beforeOption&&b[j].option===row.option:x.option===b[j].option));
 async function run(p,fn){
  if(!p||typeof p!=='object')return {code:'invalid'};
  if(active.has(p))return {code:'busy'};
  const s=observe(p),start=time();if(!s||start===null)return {code:'denied'};
  const a=actor(s);if(actors.has(a)||actors.size>=4)return {code:'busy'};
  const op={cancelled:false,last:start,deadline:start+TTL};active.set(p,op);actors.add(a);
  const live=()=>active.get(p)===op&&!op.cancelled;
  const check=()=>{const t=time();if(!live()||t===null||t<op.last||t>=op.deadline||!sameStationDriver(s,observe(p))||!live())throw new AccessLost();op.last=t;};
  let guard=null;
  function verify(row,phase,partList,intent){
   check();
   const scope=Object.freeze({identity:s.identity,generation:s.generation,vehicleId:s.vehicleId,station:s.station.id});
   const proof=Object.freeze({phase,model:row.model,revision:row.revision,nativeRevision:row.nativeRevision,observationKey:row.observationKey,parts:partList,slot:intent.slot,beforeOption:intent.beforeOption,option:intent.option,price:intent.price,catalogVersion:catalog.version,catalogDigest:catalog.digest});
   let accepted=false;try{accepted=verifyInstalled(p,scope,proof)===true;}catch(_){}
   check();if(!accepted)throw new ProofLost();
  }
  try{
   check();
   const out=await db.tx(async t=>{
    const q=async(...args)=>{check();const r=await t.query(...args);check();return r;};
    if(!(await q('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[s.owner,s.characterId])).rows[0])return {code:'denied'};
    const owned=(await q('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[s.characterId,s.vehicleId])).rows[0];
    if(!owned)return {code:'denied'};
    const m=catalog.read(owned.model);if(!m?.slots.length)return {code:'ineligible'};
    const latest=async()=> (await q('SELECT '+obsCols+' FROM regal_customs_observations WHERE vehicle_id=$1::bigint ORDER BY revision DESC LIMIT 1',[s.vehicleId])).rows[0];
    const byRevision=async r=> (await q('SELECT '+obsCols+' FROM regal_customs_observations WHERE vehicle_id=$1::bigint AND revision=$2::bigint',[s.vehicleId,r])).rows[0];
    const byKey=async k=> (await q('SELECT '+columns+' FROM regal_customs_install_intents WHERE order_key=$1',[k])).rows[0];
    const owns=r=>r?.characterId===s.characterId&&r.vehicleId===s.vehicleId&&r.model===owned.model&&sameCatalog(r);
    const setGuard=(row,phase,partList,intent)=>{verify(row,phase,partList,intent);guard=()=>verify(row,phase,partList,intent);};
    return fn({s,t,q,m,owned,latest,byRevision,byKey,owns,setGuard,check});
   },()=>{check();if(guard)guard();});
   try{check();return out;}catch(_){return {code:'unknown'};}
  }catch(e){if(e instanceof AccessLost)return {code:'denied'};if(e instanceof ProofLost)return {code:'unproven'};if(e instanceof Conflict)return {code:'conflict'};if(e?.code==='23505')return {code:'conflict'};return {code:'unknown'};}
  finally{if(active.get(p)===op)active.delete(p);actors.delete(a);}
 }
 function begin(p,input,...extra){
  let request;
  try{
   if(extra.length||!exact(input,['orderKey','expectedRevision','slot','option','expectedPrice']))return Promise.resolve({code:'invalid'});
   request=Object.freeze({...input});
   if(!exact(request,['orderKey','expectedRevision','slot','option','expectedPrice'])||!token(request.orderKey)||!rev(request.expectedRevision)||!semantic(request.slot)||!semantic(request.option)||!price(request.expectedPrice))return Promise.resolve({code:'invalid'});
  }catch(_err){return Promise.resolve({code:'invalid'});}
  return run(p,async ({s,t,q,m,latest,byKey,owns,setGuard,check})=>{
   const previous=await byKey(request.orderKey);
   if(previous)return owns(previous)&&previous.beforeRevision===request.expectedRevision&&previous.slot===request.slot&&previous.option===request.option&&previous.price===request.expectedPrice?
    {code:previous.state==='pending'?'recoveryRequired':'replayed',receipt:receipt(previous)}:{code:'conflict'};
   if((await q("SELECT order_key FROM regal_customs_install_intents WHERE (character_id=$1 OR vehicle_id=$2::bigint) AND state='pending'",[s.characterId,s.vehicleId])).rows.length)return {code:'recoveryRequired'};
   const slot=m.slots.find(x=>x.key===request.slot),option=slot?.options.find(x=>x.key===request.option);
   if(!option||!price(option.price))return {code:'ineligible'};if(option.price!==request.expectedPrice)return {code:'priceChanged'};
   const row=await latest();if(!row||row.revision!==request.expectedRevision)return {code:'stale'};
   if(row.revision==='9223372036854775807')return {code:'overflow'};
   const partList=parts(m,row),before=partList?.find(x=>x.slot===slot.key);if(!before||before.option===option.key)return {code:'unproven'};
   const balance=await readCash(t,s.owner,s.characterId);check();if(!price(balance)&&balance!=='0')return {code:'denied'};
   if(BigInt(balance)<BigInt(option.price))return {code:'insufficient'};
   const intent=Object.freeze({slot:slot.key,beforeOption:before.option,option:option.key,price:option.price});
   setGuard(row,'before',partList,intent);
   const r=(await q('INSERT INTO regal_customs_install_intents(order_key,vehicle_id,character_id,model_key,catalog_version,catalog_digest,before_revision,slot_key,before_option,target_option,price) VALUES($1,$2::bigint,$3,$4,$5,$6,$7::bigint,$8,$9,$10,$11::bigint) RETURNING '+columns,[request.orderKey,s.vehicleId,s.characterId,m.model,catalog.version,catalog.digest,row.revision,slot.key,before.option,option.key,option.price])).rows[0];
   if(!r)throw new Conflict();setGuard(row,'before',partList,intent);
   return {code:'prepared',receipt:receipt(r)};
  });
 }
 function finish(p,key,observationKey,paid,...extra){
  if(extra.length||!token(key)||!token(observationKey))return Promise.resolve({code:'invalid'});
  return run(p,async ({s,t,q,m,latest,byRevision,byKey,owns,setGuard,check})=>{
   const r=await byKey(key);if(!owns(r))return {code:'denied'};
   if(r.state!=='pending'){
    const final=await byRevision(r.afterRevision);
    return final?.observationKey===observationKey&&r.state===(paid?'paid':'cancelled')?{code:'replayed',receipt:receipt(r)}:{code:'conflict'};
   }
   const before=await byRevision(r.beforeRevision),after=await latest();
   const a=parts(m,before),b=parts(m,after);
   if(!a||!b||after.observationKey!==observationKey||BigInt(after.revision)<BigInt(before.revision))return {code:'unproven'};
   if(paid){
    if(BigInt(after.revision)!==BigInt(before.revision)+1n||after.nativeRevision===before.nativeRevision||!beforeAfter(a,b,r))return {code:'unproven'};
   }else if(!compare(a,b))return {code:'unproven'};
   const chosen=m.slots.find(x=>x.key===r.slot)?.options.find(x=>x.key===r.option);
   if(!chosen||chosen.price!==r.price||!price(r.price))return {code:'conflict'};
   const intent=Object.freeze({slot:r.slot,beforeOption:r.beforeOption,option:r.option,price:r.price});
   setGuard(after,paid?'installed':'restored',b,intent);
   let balance=null;
   if(paid){
    const charged=await applyInTransaction(t,{owner:s.owner,characterId:s.characterId,operationKey:'customs:install:'+key,source:'vehicle:customs',delta:'-'+r.price});
    check();if(charged.code==='insufficient')return {code:'recoveryRequired'};
    if(charged.code!=='applied')throw new Conflict();
    balance=charged.receipt.balanceAfter;
   }
   setGuard(after,paid?'installed':'restored',b,intent);
   const next=(await q('UPDATE regal_customs_install_intents SET state=$2,after_revision=$3::bigint,balance_after=$4::bigint,charge_key=$5,settled_at=now() WHERE order_key=$1 AND state=\'pending\' RETURNING '+columns,[key,paid?'paid':'cancelled',after.revision,balance,paid?'customs:install:'+key:null])).rows[0];
   if(!next)throw new Conflict();setGuard(after,paid?'installed':'restored',b,intent);
   return {code:paid?'paid':'cancelled',receipt:receipt(next)};
  });
 }
 async function recover(p,key,...extra){
  if(extra.length||!token(key))return {code:'invalid'};
  try{
   const i=getIdentity(p);if(!validIdentity(i))return {code:'denied'};const owner=i.owner,id=i.characterId;
   const r=(await db.query('SELECT '+columns+' FROM regal_customs_install_intents WHERE order_key=$1 AND character_id IN (SELECT id FROM regal_characters WHERE id=$2 AND owner_id=$3)',[key,id,owner])).rows[0];
   const next=getIdentity(p);if(next!==i||next.owner!==owner||next.characterId!==id)return {code:'denied'};
   return r?{code:'recovered',receipt:receipt(r)}:{code:'unknown'};
  }catch(_err){return {code:'unknown'};}
 }
 async function readPending(p,...extra){
  if(extra.length)return {code:'invalid'};
  try{
   const i=getIdentity(p);if(!validIdentity(i))return {code:'denied'};const owner=i.owner,id=i.characterId;
   const r=(await db.query("SELECT "+columns+" FROM regal_characters ch LEFT JOIN LATERAL (SELECT * FROM regal_customs_install_intents WHERE state='pending' AND character_id=ch.id LIMIT 1) i ON TRUE WHERE ch.id=$1 AND ch.owner_id=$2",[id,owner])).rows;
   if(getIdentity(p)!==i||i.owner!==owner||i.characterId!==id||r.length!==1)return {code:'denied'};
   return r[0].orderKey===null?{code:'none'}:{code:'pending',receipt:receipt(r[0])};
  }catch(_err){return {code:'unknown'};}
 }
 function invalidate(p){const op=p&&typeof p==='object'?active.get(p):null;if(op)op.cancelled=true;}
 return Object.freeze({begin,readPending,invalidate,settle:(p,k,o,...extra)=>finish(p,k,o,true,...extra),cancel:(p,k,o,...extra)=>finish(p,k,o,false,...extra),recover});
}
module.exports={prepareCustomsSettlement,createCustomsSettlement};
