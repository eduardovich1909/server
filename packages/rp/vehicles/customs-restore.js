'use strict';
// Closed, read-only durable paid entitlement projection. Private synchronous
// consumer can use the projection inside the ownership locks; this module
// does not itself mutate native state or authorize a release. Not a native setter,
// current installed state, compatibility attestation or permission to expose
// a spawned vehicle. A future host must recompute under its exact lifecycle
// lock and independently prove permanent installation before availability.
const {createCustomsCatalog}=require('./customs');
const {vehicleId}=require('./ownership');
const canonical=p=>p&&typeof p.owner==='string'&&p.owner.length>0&&p.owner.length<=128&&typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&Number(p.characterId)<=2147483647&&vehicleId(p.id)&&p.session;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.prototype.hasOwnProperty.call(v,x));
function indexParts(parts,m){
 if(!Array.isArray(parts)||parts.length!==m.slots.length)return null;
 const values=new Map();
 for(const row of parts){
  if(!exact(row,['slot','option'])||values.has(row.slot)||!m.slots.some(s=>s.key===row.slot&&s.options.some(o=>o.key===row.option)))return null;
  values.set(row.slot,row.option);
 }
 return values;
}
function createCustomsRestorePlan({catalog:raw,approved,db,isCurrent}={}){
 const catalog=createCustomsCatalog(raw,approved);
 if(!catalog||typeof db?.tx!=='function'||typeof isCurrent!=='function')throw TypeError('Missing closed Customs restore contract');
 async function locked(claim,use){
  let p;try{if(!canonical(claim))return {code:'denied'};p=Object.freeze({owner:claim.owner,characterId:claim.characterId,id:claim.id,session:claim.session});if(!canonical(p))return {code:'denied'};}catch(_){return {code:'denied'};}
  const current=()=>{try{return isCurrent(p)===true;}catch(_){return false;}};
  const denied={code:'denied'},unavailable={code:'unavailable'};
  if(!current())return denied;
  try{
   const result=await db.tx(async t=>{
    await t.query("SET LOCAL lock_timeout = '2000ms'");if(!current())return denied;
    if((await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows.length!==1||!current())return denied;
    const owned=(await t.query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[p.characterId,p.id])).rows;
    if(owned.length!==1||!current())return denied;
    const pending=(await t.query("SELECT 1 FROM regal_customs_install_intents WHERE vehicle_id=$1::bigint AND state='pending' LIMIT 1",[p.id])).rows;
    if(!current())return denied;if(pending.length)return {code:'pending'};
    // Do not infer entitlement from observed native snapshots or cancelled
    // intents. Latest paid order for each semantic slot only; duplicate paid
    // revision is ambiguous, not a basis for choosing arbitrary history.
    const rows=(await t.query(`WITH ranked AS (
      SELECT i.*,COUNT(*) OVER(PARTITION BY slot_key,after_revision) AS same_revision,
      ROW_NUMBER() OVER(PARTITION BY slot_key ORDER BY after_revision DESC,order_key) AS rn
      FROM regal_customs_install_intents i WHERE vehicle_id=$1::bigint AND character_id=$2 AND state='paid'
    ) SELECT i.model_key AS model,i.catalog_version AS version,i.catalog_digest AS digest,i.slot_key AS slot,
      i.before_option AS before,i.target_option AS option,i.price::text AS price,i.before_revision::text AS previous,
      i.after_revision::text AS revision,i.same_revision::text AS duplicates,
      a.parts AS initial,b.parts AS final,a.native_revision AS native_before,b.native_revision AS native_after,
      (l.operation_key IS NOT NULL) AS charged
      FROM ranked i LEFT JOIN regal_customs_observations a ON a.vehicle_id=i.vehicle_id AND a.revision=i.before_revision
      LEFT JOIN regal_customs_observations b ON b.vehicle_id=i.vehicle_id AND b.revision=i.after_revision
      LEFT JOIN regal_cash_ledger l ON l.operation_key=i.charge_key AND l.character_id=i.character_id
        AND l.source='vehicle:customs' AND l.delta=-i.price AND l.balance_after=i.balance_after
      WHERE i.rn=1 ORDER BY i.slot_key LIMIT 33`,[p.id,p.characterId])).rows;
    if(!current())return denied;if(!rows.length)return {code:'none'};
    const model=catalog.read(owned[0].model);if(!model||rows.length>model.slots.length)return unavailable;
    const entries=[];
    for(const row of rows){
     if(row.model!==model.model||row.version!==catalog.version||row.digest!==catalog.digest||row.duplicates!=='1'||row.charged!==true||!vehicleId(row.previous)||!vehicleId(row.revision)||BigInt(row.revision)!==BigInt(row.previous)+1n||typeof row.native_before!=='string'||typeof row.native_after!=='string'||row.native_before===row.native_after||row.before===row.option)return unavailable;
     const slot=model.slots.find(s=>s.key===row.slot),option=slot?.options.find(o=>o.key===row.option);
     if(!option||typeof option.price!=='string'||option.price==='0'||option.price!==row.price)return unavailable;
     const a=indexParts(row.initial,model),b=indexParts(row.final,model);
     if(!a||!b||a.get(row.slot)!==row.before||b.get(row.slot)!==row.option||model.slots.some(s=>s.key!==row.slot&&a.get(s.key)!==b.get(s.key)))return unavailable;
     entries.push(Object.freeze({slot:row.slot,option:row.option,revision:row.revision}));
    }
    const plan=Object.freeze({kind:'paid-restore-plan',model:model.model,catalogVersion:catalog.version,catalogDigest:catalog.digest,entries:Object.freeze(entries),current:false,applyEnabled:false});
    if(!current())return denied;
    // Private synchronous consumer only: no detached plan or nested DB lock.
    // Consumer may not release the vehicle, even if a native sample matches.
    if(use){const sample=use(plan);if(!sample||typeof sample.then==='function')throw TypeError('Asynchronous restore consumer');return sample;}
    return {code:'planned',plan};
   },()=>{if(!current())throw Error('Customs restore scope lost before commit');});
   return current()?result:denied;
  }catch(_err){return current()?unavailable:denied;}
 }
 return Object.freeze({read:(claim,...extra)=>extra.length?Promise.resolve({code:'denied'}):locked(claim),
  withLockedPlan:(claim,use,...extra)=>extra.length||typeof use!=='function'?Promise.resolve({code:'denied'}):locked(claim,use)});
}
module.exports={createCustomsRestorePlan};
