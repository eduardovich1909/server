'use strict';
const {lockInventory}=require('./move');
const MAX_THIRST=100; // Hydration percentage: 100 is full, 0 is empty.
const WATER_RESTORE=25;
const MINUTE=60000;

async function migrateWater(c) {
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=43')).rows.length)return;
    await t.query(`CREATE TABLE regal_character_hydration (
      character_id integer PRIMARY KEY REFERENCES regal_characters(id) ON DELETE CASCADE,
      thirst smallint NOT NULL CHECK(thirst BETWEEN 0 AND 100),
      revision bigint NOT NULL CHECK(revision>0)
    )`);
    await t.query(`CREATE TABLE regal_inventory_drinks (
      op_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      drink_key text NOT NULL CHECK(char_length(drink_key) BETWEEN 1 AND 32),
      expected_version bigint NOT NULL CHECK(expected_version>=0),
      slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 100),
      UNIQUE(character_id,drink_key)
    )`);
    await t.query('CREATE INDEX regal_inventory_drinks_recent ON regal_inventory_drinks(character_id,op_id DESC)');
    await t.query('INSERT INTO regal_migrations(version) VALUES(43)');
  });
}
async function readThirst(c,owner,id) {
  return (await c.query('SELECT COALESCE(h.thirst,100)::int AS thirst,COALESCE(h.revision,0)::text AS revision FROM regal_characters c LEFT JOIN regal_character_hydration h ON h.character_id=c.id WHERE c.id=$1 AND c.owner_id=$2',[id,owner])).rows[0] || null;
}
async function setThirst(t,id,thirst) {
  return (await t.query('INSERT INTO regal_character_hydration(character_id,thirst,revision) VALUES($1,$2,1) ON CONFLICT(character_id) DO UPDATE SET thirst=EXCLUDED.thirst,revision=regal_character_hydration.revision+1 RETURNING thirst::int,revision::text',[id,thirst])).rows[0];
}
// A lost scope before the transaction callback returns must roll back all
// SQL writes, including inventory revision and receipt. Only this private
// sentinel is a definitive refusal; transport/COMMIT errors stay ambiguous.
async function guardedTransaction(c,active,refusal,fn){
  const revoked={};
  let lost=false;
  const guard=()=>{
    if(lost)throw revoked;
    try{if(active())return;}catch(_){}
    lost=true;throw revoked;
  };
  try{
    guard();
    return await c.tx(async t=>{
      guard();
      const guarded={query:async(...args)=>{
        guard();const result=await t.query(...args);guard();return result;
      }};
      const result=await fn(guarded);
      guard();return result;
    });
  }catch(error){if(error===revoked)return refusal;throw error;}
}
async function advanceThirst(c,owner,id,active=()=>true) {
  return guardedTransaction(c,active,null,async t=>{
    const row=(await t.query('SELECT id FROM regal_characters WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows[0];
    if(!row)return null;
    const state=await readThirst(t,owner,id);
    return state.thirst===0 ? state : setThirst(t,id,state.thirst-1);
  });
}
// Private read-only proof for a native consequence. The character lock is
// the SAME lock as drink/advance, so a committed drink cannot be bypassed
// by a stale HUD zero. No SQL health write or replay after native attempt.
async function withEmptyThirst(c,owner,id,expectedRevision,active,apply){
  if(typeof expectedRevision!=='string'||!/^[1-9][0-9]{0,18}$/.test(expectedRevision)||/\s/.test(expectedRevision)||
    expectedRevision.length===19&&expectedRevision>'9223372036854775807'||typeof active!=='function'||typeof apply!=='function')return null;
  return guardedTransaction(c,active,null,async t=>{
    const row=(await t.query('SELECT id FROM regal_characters WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows[0];
    if(!row)return null;
    const state=await readThirst(t,owner,id);
    if(state?.thirst===0&&state.revision===expectedRevision&&active()===true){
      const result=apply();if(result&&typeof result.then==='function')throw TypeError('Native dehydration callback must be synchronous');
    }
    return state;
  });
}
function validDrink(key,version,slot) {
  return typeof key==='string' && /^[a-zA-Z0-9_-]{1,32}$/.test(key) &&
    typeof version==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(version) &&
    (version.length<19 || version<='9223372036854775807') &&
    Number.isInteger(slot) && slot>=1 && slot<=100;
}
async function drink(c,owner,id,key,version,slot,active=()=>true) {
  if(!validDrink(key,version,slot))return {code:'invalid'};
  return guardedTransaction(c,active,{code:'unavailable'},async t=>{
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    const prev=(await t.query('SELECT expected_version::text AS version,slot FROM regal_inventory_drinks WHERE character_id=$1 AND drink_key=$2',[id,key])).rows[0];
    if(prev)return {code:prev.version===version && prev.slot===slot?'replayed':'invalid'};
    if(current!==version)return {code:'stale'};
    const item=(await t.query('SELECT item_key,quantity FROM regal_inventory_slots WHERE character_id=$1 AND slot=$2 FOR UPDATE',[id,slot])).rows[0];
    if(!item)return {code:'empty'};
    if(item.item_key!=='water')return {code:'not_water'};
    const state=await readThirst(t,owner,id);
    if(state.thirst===MAX_THIRST)return {code:'full'};
    if(item.quantity===1)await t.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND slot=$2',[id,slot]);
    else await t.query('UPDATE regal_inventory_slots SET quantity=quantity-1 WHERE character_id=$1 AND slot=$2',[id,slot]);
    const next=await setThirst(t,id,Math.min(MAX_THIRST,state.thirst+WATER_RESTORE));
    await t.query('INSERT INTO regal_inventory_drinks(character_id,drink_key,expected_version,slot) VALUES($1,$2,$3,$4)',[id,key,version,slot]);
    // Old keys with the original inventory version are still stale after pruning.
    await t.query('DELETE FROM regal_inventory_drinks WHERE character_id=$1 AND op_id IN (SELECT op_id FROM regal_inventory_drinks WHERE character_id=$1 ORDER BY op_id DESC OFFSET 128)',[id]);
    return {code:'drank',...next};
  });
}
module.exports={migrateWater,readThirst,advanceThirst,withEmptyThirst,drink,validDrink,MINUTE};
