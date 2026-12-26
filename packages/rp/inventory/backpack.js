'use strict';
const {lockInventory}=require('./move');
const {FIELD_BACKPACK}=require('./item-visuals');
const ITEM=FIELD_BACKPACK.itemKey, STARTER='system:starter-backpack:v1';
const PERSONAL='personal', BAG='backpack';
const tables=Object.freeze({personal:'regal_inventory_slots',backpack:'regal_backpack_slots'});

async function prepareBackpacks(c) {
  // Grants loads the inventory module, so defer this require until initialization.
  await require('./grants').migrateGrants(c);
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=44')).rows.length)return;
    await t.query('INSERT INTO regal_inventory_catalog (item_key,label,category,grant_stack_limit) VALUES ($1,$2,$3,1)',[ITEM,'Рюкзак','equipment']);
    await t.query(`CREATE TABLE regal_backpack_equipment(
      character_id integer PRIMARY KEY REFERENCES regal_characters(id) ON DELETE CASCADE,
      item_key text NOT NULL REFERENCES regal_inventory_catalog(item_key) CHECK(item_key='field_backpack')
    )`);
    await t.query(`CREATE TABLE regal_backpack_slots(
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 30),
      item_key text NOT NULL REFERENCES regal_inventory_catalog(item_key) CHECK (item_key<>'field_backpack'),
      quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 9999),
      PRIMARY KEY(character_id,slot),
      FOREIGN KEY(character_id) REFERENCES regal_backpack_equipment(character_id) DEFERRABLE INITIALLY DEFERRED
    )`);
    await t.query(`CREATE TABLE regal_backpack_receipts(
      op_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      request_key text NOT NULL CHECK(char_length(request_key) BETWEEN 1 AND 32),
      expected_version bigint NOT NULL CHECK(expected_version>=0),
      intent text NOT NULL CHECK(char_length(intent) BETWEEN 1 AND 96),
      UNIQUE(character_id,request_key)
    )`);
    await t.query('CREATE INDEX regal_backpack_receipts_recent ON regal_backpack_receipts(character_id,op_id DESC)');
    for(const table of ['regal_backpack_equipment','regal_backpack_slots']){
      await t.query(`CREATE TRIGGER regal_bag_revision AFTER INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION regal_bump_inventory_version()`);
    }
    await t.query('INSERT INTO regal_migrations(version) VALUES(44)');
  });
}
function claim(c,owner,id) {
  return require('./grants').grantFirstAvailable(c,{owner,characterId:id,eventKey:STARTER,item:ITEM,quantity:1});
}
async function readEquipped(c,owner,id) {
  const {rows}=await c.query('SELECT COALESCE(h.version,0)::text AS version, e.character_id IS NOT NULL AS equipped '+
    'FROM regal_characters c LEFT JOIN regal_inventory_heads h ON h.character_id=c.id '+
    'LEFT JOIN regal_backpack_equipment e ON e.character_id=c.id WHERE c.id=$1 AND c.owner_id=$2',[id,owner]);
  return rows[0]||null;
}
const slot=(box,n)=>Number.isInteger(n) && n>=1 && (box===PERSONAL?n<=100:box===BAG && n<=30);
function valid(action,key,version,args) {
  if(typeof key!=='string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(key) ||
    typeof version!=='string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(version) ||
    (version.length===19 && version>'9223372036854775807') || !Array.isArray(args))return false;
  if(action==='wear' || action==='stow')return args.length===1 && slot(PERSONAL,args[0]);
  if(action!=='bagMove' || args.length!==4)return false;
  const [fromBox,from,toBox,to]=args;
  return slot(fromBox,from) && slot(toBox,to) && (fromBox===BAG || toBox===BAG) && (fromBox!==toBox || from!==to);
}
async function readSlot(t,id,box,n) {
  return (await t.query(`SELECT item_key,quantity FROM ${tables[box]} WHERE character_id=$1 AND slot=$2 FOR UPDATE`,[id,n])).rows[0];
}
function insertSlot(t,id,box,n,item,qty) {
  return t.query(`INSERT INTO ${tables[box]}(character_id,slot,item_key,quantity) VALUES ($1,$2,$3,$4)`,[id,n,item,qty]);
}
function deleteSlot(t,id,box,n) {
  return t.query(`DELETE FROM ${tables[box]} WHERE character_id=$1 AND slot=$2`,[id,n]);
}
async function mutate(c,owner,id,action,key,version,args,active=()=>true) {
  if(!valid(action,key,version,args))return {code:'invalid'};
  const intent=JSON.stringify([action,...args]);
  return c.tx(async t=>{
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    if(!active())return {code:'unavailable'};
    const receipt=(await t.query('SELECT expected_version::text AS version,intent FROM regal_backpack_receipts WHERE character_id=$1 AND request_key=$2',[id,key])).rows[0];
    if(receipt)return {code:receipt.version===version && receipt.intent===intent?'replayed':'invalid'};
    if(current!==version)return {code:'stale'};
    const equipped=(await t.query('SELECT item_key FROM regal_backpack_equipment WHERE character_id=$1 FOR UPDATE',[id])).rows[0];
    let code;
    if(action==='wear'){
      if(equipped)return {code:'already_equipped'};
      const [n]=args, item=await readSlot(t,id,PERSONAL,n);
      if(!item)return {code:'empty'};
      if(item.item_key!==ITEM || item.quantity!==1)return {code:'not_backpack'};
      if(!active())return {code:'unavailable'};
      await deleteSlot(t,id,PERSONAL,n);
      await t.query('INSERT INTO regal_backpack_equipment(character_id,item_key) VALUES($1,$2)',[id,ITEM]);
      code='equipped';
    } else {
      if(!equipped)return {code:'not_equipped'};
      if(action==='stow'){
        const [n]=args;
        if((await t.query('SELECT slot FROM regal_backpack_slots WHERE character_id=$1 LIMIT 1',[id])).rows.length)return {code:'not_empty'};
        if(await readSlot(t,id,PERSONAL,n))return {code:'occupied'};
        if(!active())return {code:'unavailable'};
        await t.query('DELETE FROM regal_backpack_equipment WHERE character_id=$1',[id]);
        await insertSlot(t,id,PERSONAL,n,equipped.item_key,1);
        code='stowed';
      } else {
        const [fromBox,from,toBox,to]=args;
        const item=await readSlot(t,id,fromBox,from);
        if(!item)return {code:'empty'};
        if(item.item_key==='delivery_parcel')return {code:'protected'};
        if(toBox===BAG && item.item_key===ITEM)return {code:'nested'};
        if(await readSlot(t,id,toBox,to))return {code:'occupied'};
        if(!active())return {code:'unavailable'};
        await deleteSlot(t,id,fromBox,from);
        await insertSlot(t,id,toBox,to,item.item_key,item.quantity);
        code='moved';
      }
    }
    await t.query('INSERT INTO regal_backpack_receipts(character_id,request_key,expected_version,intent) VALUES($1,$2,$3,$4)',[id,key,version,intent]);
    await t.query('DELETE FROM regal_backpack_receipts WHERE character_id=$1 AND op_id IN (SELECT op_id FROM regal_backpack_receipts WHERE character_id=$1 ORDER BY op_id DESC OFFSET 128)',[id]);
    return {code};
  });
}
module.exports={prepareBackpacks,claim,mutate,valid,readEquipped,STARTER};
