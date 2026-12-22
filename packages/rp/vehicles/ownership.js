'use strict';

const fs=require('fs');
const path=require('path');
const {migrate}=require('../characters/store');
const PAGE_SIZE=25;
const int64Max='9223372036854775807';
const vehicleId=(v,allowZero=false)=>typeof v==='string' &&
  (allowZero?/^(?:0|[1-9][0-9]{0,18})$/:/^[1-9][0-9]{0,18}$/).test(v) &&
  (v.length<19 || v<=int64Max);
const ownerInput=(owner,id)=>typeof owner==='string' && owner.length>=1 && owner.length<=128 &&
  typeof id==='string' && /^[1-9][0-9]{0,9}$/.test(id) && Number(id)<=2147483647;
const valid=input=>input && ownerInput(input.owner,input.characterId) &&
  typeof input.acquisitionKey==='string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(input.acquisitionKey) &&
  typeof input.model==='string' && /^[a-z][a-z0-9_]{0,31}$/.test(input.model);

async function prepareOwnership(c){
  await migrate(c);
  const sql=fs.readFileSync(path.join(__dirname,'046_vehicle_ownership.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=46')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(46)');
  });
}
async function catalog(c){
  return (await c.query('SELECT model_key AS model,label FROM regal_vehicle_catalog ORDER BY model_key')).rows;
}
function vehicle(row){return {id:row.id,model:row.model,label:row.label};}
async function listOwned(c,owner,id,after='0'){
  if(!ownerInput(owner,id) || !vehicleId(after,true))return null;
  const {rows}=await c.query(
    'SELECT v.id::text AS id,v.model_key AS model,k.label FROM regal_characters ch '+
    'LEFT JOIN regal_owned_vehicles v ON v.character_id=ch.id AND v.id>$3::bigint '+
    'LEFT JOIN regal_vehicle_catalog k ON k.model_key=v.model_key '+
    'WHERE ch.id=$1 AND ch.owner_id=$2 ORDER BY v.id LIMIT $4',[id,owner,after,PAGE_SIZE+1]);
  if(!rows.length)return null;
  const page=rows.filter(r=>r.id!==null).slice(0,PAGE_SIZE);
  return {vehicles:page.map(vehicle),nextCursor:rows.length>PAGE_SIZE?page[PAGE_SIZE-1].id:null};
}
async function readOwned(c,owner,id,key){
  if(!ownerInput(owner,id) || !vehicleId(key))return null;
  const row=(await c.query(
    'SELECT v.id::text AS id,v.model_key AS model,k.label FROM regal_owned_vehicles v '+
    'JOIN regal_characters ch ON ch.id=v.character_id JOIN regal_vehicle_catalog k ON k.model_key=v.model_key '+
    'WHERE ch.id=$1 AND ch.owner_id=$2 AND v.id=$3::bigint',[id,owner,key])).rows[0];
  return row?vehicle(row):null;
}
async function recorded(t,key){
  return (await t.query(
    'SELECT v.id::text AS id,v.character_id::text AS "characterId",v.model_key AS model,k.label '+
    'FROM regal_owned_vehicles v JOIN regal_vehicle_catalog k ON k.model_key=v.model_key WHERE v.acquisition_key=$1',[key])).rows[0];
}
function replay(row,id,model){
  return row?.characterId===id && row.model===model?{code:'replayed',vehicle:vehicle(row)}:{code:'conflict'};
}
// Internal helper for an already open server transaction. Never expose it as a
// client action. The caller must pass a confirmed selected character and an
// acquisition key assigned by a trusted server flow, not a CEF request ID.
async function recordInTransaction(t,input){
  if(!valid(input))return {code:'invalid'};
  const {owner,characterId:id,acquisitionKey,model}=input;
  const selected=(await t.query('SELECT id FROM regal_characters WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows[0];
  if(!selected)return {code:'denied'};
  const prev=await recorded(t,acquisitionKey);
  if(prev)return replay(prev,id,model);
  const entry=(await t.query('SELECT label FROM regal_vehicle_catalog WHERE model_key=$1 FOR SHARE',[model])).rows[0];
  if(!entry)return {code:'model'};
  const row=(await t.query('INSERT INTO regal_owned_vehicles(character_id,model_key,acquisition_key) VALUES($1,$2,$3) '+
    'ON CONFLICT(acquisition_key) DO NOTHING RETURNING id::text AS id',[id,model,acquisitionKey])).rows[0];
  // Under the existing READ COMMITTED Store, a competing committed acquisition
  // is visible in the next statement. Return no details for someone else's key.
  if(!row)return replay(await recorded(t,acquisitionKey),id,model);
  return {code:'recorded',vehicle:{id:row.id,model,label:entry.label}};
}
async function recordAcquisition(c,input){
  return c.tx(t=>recordInTransaction(t,input));
}
module.exports={prepareOwnership,catalog,listOwned,readOwned,recordAcquisition,recordInTransaction,vehicleId};
