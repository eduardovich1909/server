'use strict';

const {migrateMovement,lockInventory}=require('./move');
const {isWithin}=require('./world-proximity');
const LIMIT=30, RADIUS=3, WORLD_BOUND=100000;
const maxId='9223372036854775807';
const uint64Text=(value,zero=false)=>typeof value==='string' &&
  (zero ? /^(?:0|[1-9][0-9]{0,18})$/ : /^[1-9][0-9]{0,18}$/).test(value) &&
  (value.length<19 || value<=maxId);

async function prepareGround(c) {
  await require('./index').migrateInventory(c);
  await migrateMovement(c);
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length)return;
    await t.query(`CREATE TABLE regal_ground_items(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      item_key text NOT NULL REFERENCES regal_inventory_catalog(item_key),
      quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 9999),
      dimension bigint NOT NULL CHECK(dimension BETWEEN 0 AND 4294967295),
      x double precision NOT NULL CHECK(x BETWEEN -100000 AND 100000),
      y double precision NOT NULL CHECK(y BETWEEN -100000 AND 100000),
      z double precision NOT NULL CHECK(z BETWEEN -100000 AND 100000)
    )`);
    await t.query('CREATE INDEX regal_ground_by_character ON regal_ground_items(character_id,dimension,id)');
    await t.query(`CREATE TABLE regal_ground_receipts(
      op_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      request_key text NOT NULL CHECK(char_length(request_key) BETWEEN 1 AND 32),
      expected_version bigint NOT NULL CHECK(expected_version>=0),
      intent text NOT NULL CHECK(char_length(intent) BETWEEN 1 AND 64),
      drop_id bigint NOT NULL CHECK(drop_id>0),
      UNIQUE(character_id,request_key)
    )`);
    await t.query('CREATE INDEX regal_ground_receipts_recent ON regal_ground_receipts(character_id,op_id DESC)');
    await t.query('INSERT INTO regal_migrations(version) VALUES(45)');
  });
}

// Callbacks are built by the server integration from the active actor, never the network payload.
function currentPoint(sample) {
  try {
    const {x,y,z,dimension}=sample();
    if(![x,y,z].every(v=>Number.isFinite(v) && Math.abs(v)<=WORLD_BOUND) ||
       !Number.isSafeInteger(dimension) || dimension<0 || dimension>4294967295)return null;
    return {x,y,z,dimension};
  } catch (_) {return null;}
}
function worldPoint(row){return {x:row.x,y:row.y,z:row.z,dimension:Number(row.dimension)};}
function valid(op){
  return op && ['drop','pick'].includes(op.action) &&
    typeof op.req==='string' && /^[a-zA-Z0-9_-]{1,32}$/.test(op.req) &&
    uint64Text(op.version,true) && Number.isInteger(op.slot) && op.slot>=1 && op.slot<=100 &&
    (op.action==='drop' ? op.dropId===undefined : uint64Text(op.dropId));
}
async function nearby(c,owner,id,sample){
  const before=currentPoint(sample);
  if(!before)return [];
  const {rows}=await c.query(`SELECT g.id::text AS "dropId",g.x,g.y,g.z,g.dimension,g.item_key AS item,cat.label,g.quantity
    FROM regal_ground_items g JOIN regal_characters ch ON ch.id=g.character_id
    JOIN regal_inventory_catalog cat ON cat.item_key=g.item_key
    WHERE g.character_id=$1 AND ch.owner_id=$2 AND g.dimension=$3 ORDER BY g.id LIMIT $4`,
    [id,owner,before.dimension,LIMIT]);
  const after=currentPoint(sample);
  return rows.filter(r=>isWithin(after,worldPoint(r),RADIUS)).map(({dropId,item,label,quantity})=>({dropId,item,label,quantity}));
}
async function transfer(c,owner,id,op,sample){
  if(!valid(op))return {code:'invalid'};
  const {action,req,version,slot,dropId}=op;
  const intent=JSON.stringify([action,slot,dropId??null]);
  const anchor=currentPoint(sample);
  if(!anchor)return {code:'unavailable'};
  const revoked=Object.freeze({});let reason='unavailable',target=anchor,written=false;
  function check(){
    const p=currentPoint(sample);
    if(!p){reason='unavailable';throw revoked;}
    if(!isWithin(p,anchor,RADIUS)||!isWithin(p,target,RADIUS)){reason='out_of_range';throw revoked;}
    return p;
  }
  try{
    const result=await c.tx(async tx=>{
    // Guard each SQL boundary, including every awaited statement inside the
    // shared inventory lock, and throw to roll back the complete transaction.
    const t={query:async(...args)=>{check();const r=await tx.query(...args);check();return r;}};
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    check();
    const receipt=(await t.query(`SELECT expected_version::text AS version,intent,drop_id::text AS "dropId"
      FROM regal_ground_receipts WHERE character_id=$1 AND request_key=$2`,[id,req])).rows[0];
    if(receipt)return receipt.version===version && receipt.intent===intent?
      {code:'replayed',dropId:receipt.dropId}:{code:'invalid'};
    if(current!==version)return {code:'stale'};
    const stored=(await t.query('SELECT item_key,quantity FROM regal_inventory_slots WHERE character_id=$1 AND slot=$2 FOR UPDATE',[id,slot])).rows[0];
    let actualId,code;
    if(action==='drop'){
      if(!stored)return {code:'empty'};
      if(stored.item_key==='delivery_parcel')return {code:'protected'};
      const count=(await t.query('SELECT count(*)::int AS n FROM regal_ground_items WHERE character_id=$1',[id])).rows[0].n;
      if(count>=LIMIT)return {code:'full'};
      const p=check();target=p;written=true;
      actualId=(await t.query(`INSERT INTO regal_ground_items(character_id,item_key,quantity,dimension,x,y,z)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text AS id`,[id,stored.item_key,stored.quantity,p.dimension,p.x,p.y,p.z])).rows[0].id;
      await t.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND slot=$2',[id,slot]);
      code='dropped';
    }else{
      if(stored)return {code:'occupied'};
      const found=(await t.query('SELECT item_key,quantity,dimension,x,y,z FROM regal_ground_items WHERE id=$1 AND character_id=$2 FOR UPDATE',[dropId,id])).rows[0];
      if(!found)return {code:'missing'};
      if(found.item_key==='delivery_parcel')return {code:'protected'};
      const p=check();
      if(!isWithin(p,worldPoint(found),RADIUS))return {code:'out_of_range'};
      target=worldPoint(found);written=true;
      await t.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,$2,$3,$4)',[id,slot,found.item_key,found.quantity]);
      await t.query('DELETE FROM regal_ground_items WHERE id=$1 AND character_id=$2',[dropId,id]);
      actualId=dropId;code='picked';
    }
    await t.query('INSERT INTO regal_ground_receipts(character_id,request_key,expected_version,intent,drop_id) VALUES($1,$2,$3,$4,$5)',[id,req,version,intent,actualId]);
    await t.query('DELETE FROM regal_ground_receipts WHERE character_id=$1 AND op_id IN (SELECT op_id FROM regal_ground_receipts WHERE character_id=$1 ORDER BY op_id DESC OFFSET 128)',[id]);
    check();return {code,dropId:actualId};
    },()=>{check();});
    // Once COMMIT has returned, never claim a live success under revoked
    // authority. The original durable receipt remains the read-only recovery.
    if(['dropped','picked','replayed'].includes(result.code)){
      try{check();}catch(_){return {code:'unknown'};}
    }
    return result;
  }catch(err){
    if(err===revoked)return {code:reason};
    if(written)return {code:'unknown'};
    throw err;
  }
}
const adapters=new WeakMap();
async function forStore(getStore){
  const store=await getStore(),c=store.connection;
  if(!adapters.has(c)){
    const prepared=prepareGround(c).then(()=>({
      nearby:(owner,id,origin)=>nearby(c,owner,id,origin),
      transfer:(owner,id,op,origin)=>transfer(c,owner,id,op,origin)
    })).catch(e=>{adapters.delete(c);throw e;});
    adapters.set(c,prepared);
  }
  return adapters.get(c);
}
module.exports={prepareGround,nearby,transfer,forStore,valid};
