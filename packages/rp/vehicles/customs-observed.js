'use strict';
// Historical observations, not desired/installed state or paid receipts.
// Explicit permanent native proof callback and operator catalog are mandatory.
// Neither proof source nor real native compatibility is supplied here.
const fs=require('fs'),path=require('path'),{randomBytes}=require('crypto');
const {prepareOwnership,readOwned,vehicleId}=require('./ownership');
const {createCustomsCatalog}=require('./customs');
const {createStationObserver,sameStationDriver}=require('./station-context');
const TTL=8000,MAX_PENDING=4,MAX_REV=9223372036854775807n,clock=()=>Number(process.hrtime.bigint()/1000000n);
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
const revision=v=>vehicleId(v,true)&&!/\s/.test(v);
const nativeRevision=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const newObservationKey=()=>randomBytes(16).toString('hex');
async function prepareCustomsObservations(c){
  await prepareOwnership(c);
  const sql=fs.readFileSync(path.join(__dirname,'102_customs_observations.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=102')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(102)');
  });
}
const cols='o.vehicle_id::text AS "vehicleId",o.model_key AS model,o.revision::text AS revision,o.catalog_version AS "catalogVersion",o.catalog_digest AS "catalogDigest",o.native_revision AS "nativeRevision",o.parts';
const sameParts=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>x.slot===b[i].slot&&x.option===b[i].option);
const sameProof=(a,b)=>!!a&&!!b&&a.revision===b.revision&&sameParts(a.parts,b.parts);
function projection(row){
  const semanticKey=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v)&&!/\s/.test(v);
  if(!row||!revision(row.revision)||row.revision==='0'||!nativeRevision(row.catalogVersion)||typeof row.catalogDigest!=='string'||
    !/^[0-9a-f]{64}$/.test(row.catalogDigest)||row.catalogDigest.length!==64||!semanticKey(row.model)||
    !Array.isArray(row.parts)||row.parts.length<1||row.parts.length>32||row.parts.some(x=>!exact(x,['slot','option'])||!semanticKey(x.slot)||!semanticKey(x.option))||
    new Set(row.parts.map(x=>x.slot)).size!==row.parts.length)throw new Error('Invalid historical customs observation');
  // Never portray historical observation as native installed/current truth.
  return {kind:'observed',model:row.model,revision:row.revision,catalogVersion:row.catalogVersion,catalogDigest:row.catalogDigest,
    parts:row.parts.map(x=>({slot:x.slot,option:x.option})),current:false,installEnabled:false,previewEnabled:false};
}
function createCustomsObservationStore({catalog:raw,approved,nativeReadAccepted,garage,getIdentity,canTune,observeInstalled,verifyPermanent,db,now=clock}={}){
  const catalog=createCustomsCatalog(raw,approved);
  if(!catalog||nativeReadAccepted!==true||!garage||typeof garage.observeDriver!=='function'||typeof getIdentity!=='function'||
    typeof canTune!=='function'||typeof observeInstalled!=='function'||typeof verifyPermanent!=='function'||!db||
    typeof db.query!=='function'||typeof db.tx!=='function'||typeof now!=='function')throw new TypeError('Missing accepted permanent customs observation provider');
  function selected(p){
    try{
      const i=getIdentity(p);
      if(!i||typeof i!=='object'||typeof i.owner!=='string'||i.owner.length<1||i.owner.length>128||
        typeof i.characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(i.characterId)||/\s/.test(i.characterId)||Number(i.characterId)>2147483647)return null;
      return {identity:i,owner:i.owner,characterId:i.characterId};
    }catch(_e){return null;}
  }
  const sameSelected=(a,b)=>!!a&&!!b&&a.identity===b.identity&&a.owner===b.owner&&a.characterId===b.characterId;
  function driver(p){
    try{const i=selected(p),d=garage.observeDriver(p);
      return i&&d&&d.identity===i.identity&&canTune(p,d)===true&&sameSelected(i,selected(p))?d:null;
    }catch(_e){return null;}
  }
  const observe=createStationObserver(catalog.locations,driver),pending=new WeakSet(),active=new WeakMap(),actors=new Set();
  const actor=s=>JSON.stringify([s.owner,s.characterId]);
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_e){return null;}}
  function begin(p,s,isRecovery=false){
    const t=time();if(!s||t===null)return null;const k=actor(s);if(pending.has(p)||actors.has(k)||actors.size>=MAX_PENDING)return false;
    const op={...s,last:t,deadline:t+TTL,isRecovery,k};pending.add(p);actors.add(k);active.set(p,op);return op;
  }
  function finish(p,op){if(active.get(p)===op)active.delete(p);pending.delete(p);actors.delete(op.k);}
  function current(p,op){
    const t=time();if(active.get(p)!==op||t===null||t<op.last||t>=op.deadline)return false;
    if(!(op.isRecovery?sameSelected(op,selected(p)):sameStationDriver(op,observe(p))))return false;
    op.last=t;return true;
  }
  function proof(p,op,model){
    if(!model?.slots.length||!current(p,op))return null;
    try{
      const scope=Object.freeze({identity:op.identity,generation:op.generation,vehicleId:op.vehicleId,model:model.model,catalogVersion:catalog.version,catalogDigest:catalog.digest});
      const source=observeInstalled(p,scope,model.slots);
      if(!current(p,op)||!exact(source,['kind','revision','values'])||source.kind!=='confirmed'||!nativeRevision(source.revision)||
        !Array.isArray(source.values)||source.values.length!==model.slots.length)return null;
      const parts=[],seen=new Set(),values=new Map();
      for(const row of source.values){
        if(!exact(row,['slot','nativeValue'])||seen.has(row.slot))return null;seen.add(row.slot);
        const slot=model.slots.find(s=>s.key===row.slot),option=slot?.options.find(o=>o.nativeValue===row.nativeValue);
        if(!option)return null;values.set(slot.key,option.key);
      }
      for(const slot of model.slots)parts.push(Object.freeze({slot:slot.key,option:values.get(slot.key)}));
      const mapped=Object.freeze({revision:source.revision,parts:Object.freeze(parts)});
      // Permanent evidence is distinct from observing a temporary preview.
      // Provider must verify this exact source/scope/mapping, not a client flag.
      if(verifyPermanent(p,scope,source,mapped)!==true||!current(p,op))return null;
      return mapped;
    }catch(_e){return null;}
  }
  function run(p,isRecovery,fn,mutation=false){
    if(!p||typeof p!=='object')return Promise.resolve({code:'invalid'});
    const op=begin(p,isRecovery?selected(p):observe(p),isRecovery);
    if(op===null)return Promise.resolve({code:'denied'});if(op===false)return Promise.resolve({code:'busy'});
    return (async()=>{try{
      if(!current(p,op))return {code:'denied'};
      const r=await fn(op);
      if(!current(p,op))return {code:mutation&&['recorded','unchanged','unknown'].includes(r.code)?'unknown':'denied'};
      return r;
    }catch(_e){return {code:mutation?'unknown':'unavailable'};}finally{finish(p,op);}})();
  }
  function readLatest(p,...extra){
    if(extra.length)return Promise.resolve({code:'invalid'});
    return run(p,false,async op=>{
      const owned=await readOwned(db,op.owner,op.characterId,op.vehicleId);
      if(!current(p,op)||!owned||owned.id!==op.vehicleId)return {code:'denied'};
      const row=(await db.query('SELECT '+cols+' FROM regal_customs_observations o JOIN regal_owned_vehicles v ON v.id=o.vehicle_id '+
        'JOIN regal_characters ch ON ch.id=v.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND v.id=$3::bigint ORDER BY o.revision DESC LIMIT 1',
        [op.owner,op.characterId,op.vehicleId])).rows[0];
      if(!current(p,op))return {code:'denied'};
      return row?{code:'observed',observation:projection(row)}:{code:'unknown',revision:'0'};
    });
  }
  function recover(p,key,...extra){
    if(extra.length||!token(key))return Promise.resolve({code:'invalid'});
    return run(p,true,async op=>{
      try{
        const row=(await db.query('SELECT '+cols+' FROM regal_customs_observations o JOIN regal_owned_vehicles v ON v.id=o.vehicle_id '+
          'JOIN regal_characters ch ON ch.id=v.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND o.observation_key=$3',[op.owner,op.characterId,key])).rows[0];
        if(!current(p,op))return {code:'denied'};
        return row?{code:'observed',observation:projection(row)}:{code:'unknown'};
      }catch(_e){return {code:'unknown'};}
    });
  }
  // Trusted server-only capture intent, key retained privately before attempt.
  // Caller can recover by exact key; no retry of a historical capture mutation.
  function capture(p,expected,key,...extra){
    if(extra.length||!revision(expected)||!token(key))return Promise.resolve({code:'invalid'});
    return run(p,false,async op=>{
      const revoked=Error('revoked observation'),unproven=Error('changed native proof');
      const check=()=>{if(!current(p,op))throw revoked;};
      let m,sample;
      try{
        const result=await db.tx(async t=>{
          const query=async(...a)=>{check();const r=await t.query(...a);check();return r;};
          if(!(await query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[op.owner,op.characterId])).rows[0])return {code:'denied'};
          const owned=(await query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[op.characterId,op.vehicleId])).rows[0];
          if(!owned)return {code:'denied'};
          m=catalog.read(owned.model);if(!m?.slots.length)return {code:'ineligible'};
          sample=proof(p,op,m);check();if(!sample)return {code:'unproven'};
          const assertProof=()=>{check();const live=proof(p,op,m);check();if(!sameProof(sample,live))throw unproven;};
          if((await query('SELECT observation_key FROM regal_customs_observations WHERE observation_key=$1',[key])).rows[0])return {code:'conflict'};
          const prev=(await query('SELECT '+cols+' FROM regal_customs_observations o WHERE o.vehicle_id=$1::bigint ORDER BY o.revision DESC LIMIT 1',[op.vehicleId])).rows[0];
          if(prev&&(prev.catalogVersion!==catalog.version||prev.catalogDigest!==catalog.digest||prev.model!==owned.model))return {code:'policyMismatch'};
          if((prev?.revision??'0')!==expected)return {code:'stale'};
          if(prev&&prev.nativeRevision===sample.revision){
            if(!sameParts(prev.parts,sample.parts))return {code:'conflict'};
            assertProof();return {code:'unchanged',observation:projection(prev)};
          }
          if(BigInt(expected)>=MAX_REV)return {code:'overflow'};
          if((await query('SELECT native_revision FROM regal_customs_observations WHERE vehicle_id=$1::bigint AND native_revision=$2',[op.vehicleId,sample.revision])).rows[0])return {code:'conflict'};
          await query('INSERT INTO regal_customs_observation_catalogs(version,digest) VALUES($1,$2) ON CONFLICT(version) DO NOTHING',[catalog.version,catalog.digest]);
          const manifest=(await query('SELECT digest FROM regal_customs_observation_catalogs WHERE version=$1',[catalog.version])).rows[0];
          if(manifest?.digest!==catalog.digest)return {code:'policyMismatch'};
          assertProof();
          const next=String(BigInt(expected)+1n);
          const row=(await query('INSERT INTO regal_customs_observations(vehicle_id,character_id,model_key,revision,previous_revision,catalog_version,catalog_digest,observation_key,native_revision,parts) '+
            'VALUES($1::bigint,$2,$3,$4::bigint,$5::bigint,$6,$7,$8,$9,$10::jsonb) RETURNING vehicle_id::text AS "vehicleId",model_key AS model,revision::text AS revision,catalog_version AS "catalogVersion",catalog_digest AS "catalogDigest",parts',
            [op.vehicleId,op.characterId,owned.model,next,expected==='0'?null:expected,catalog.version,catalog.digest,key,sample.revision,JSON.stringify(sample.parts)])).rows[0];
          assertProof();return {code:'recorded',observation:projection(row)};
        });
        return current(p,op)?result:{code:'unknown'};
      }catch(e){
        if(e===revoked)return {code:'denied'};
        if(e===unproven)return {code:'unproven'};
        if(e?.code==='23505')return {code:'conflict'};
        // DB failure including COMMIT ambiguity: absence of receipt is not
        // proof of rollback, never automatically issue another capture.
        return {code:'unknown'};
      }
    },true);
  }
  const invalidate=p=>active.delete(p);
  return Object.freeze({readLatest,recover,capture,invalidate});
}
module.exports={prepareCustomsObservations,createCustomsObservationStore,newObservationKey};
