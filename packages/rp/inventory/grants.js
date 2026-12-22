'use strict';
// Internal inventory writes: client messages never supply these inputs directly.
const { migrateInventory }=require('./index');
const { migrateMovement,lockInventory }=require('./move');

const changes=[
  "ALTER TABLE regal_inventory_catalog ADD COLUMN category text CHECK(category IN ('medical','equipment','consumable'))",
  'ALTER TABLE regal_inventory_catalog ADD COLUMN grant_stack_limit smallint CHECK(grant_stack_limit BETWEEN 1 AND 9999)',
  `UPDATE regal_inventory_catalog SET
      category=CASE item_key WHEN 'water' THEN 'consumable' WHEN 'bandage' THEN 'medical' WHEN 'toolkit' THEN 'equipment' END,
      grant_stack_limit=CASE item_key WHEN 'water' THEN 5 WHEN 'bandage' THEN 10 WHEN 'toolkit' THEN 1 END
    WHERE item_key IN ('water','bandage','toolkit')`,
  'ALTER TABLE regal_inventory_catalog ADD CONSTRAINT regal_inventory_metadata_pair CHECK ((category IS NULL) = (grant_stack_limit IS NULL))',
  `CREATE TABLE regal_inventory_grants (
      character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE,
      event_key text NOT NULL CHECK(char_length(event_key) BETWEEN 1 AND 96),
      expected_version bigint NOT NULL CHECK(expected_version>=0),
      slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 100),
      item_key text NOT NULL REFERENCES regal_inventory_catalog(item_key),
      quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 9999),
      granted_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(character_id,event_key)
    )`
];
// Invoked explicitly by isolated QA and the opt-in welcome flow; never from startup.
async function migrateGrants(connection) {
  await migrateInventory(connection);
  await migrateMovement(connection);
  await connection.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=42')).rows.length)return;
    for(const statement of changes)await t.query(statement);
    await t.query('INSERT INTO regal_migrations(version) VALUES(42)');
  });
}
async function listGrantCatalog(c) {
  const {rows}=await c.query('SELECT item_key AS item,label,category,grant_stack_limit AS "stackLimit" FROM regal_inventory_catalog WHERE grant_stack_limit IS NOT NULL AND item_key<>\'delivery_parcel\' ORDER BY item_key');
  return rows;
}
function validReward(x) {
  return x && typeof x.owner==='string' && x.owner.length>=1 && x.owner.length<=128 &&
    typeof x.characterId==='string' && /^[1-9][0-9]{0,9}$/.test(x.characterId) && Number(x.characterId)<=2147483647 &&
    typeof x.eventKey==='string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(x.eventKey) &&
    typeof x.item==='string' && /^[a-z][a-z0-9_]{0,47}$/.test(x.item) &&
    Number.isInteger(x.quantity) && x.quantity>=1 && x.quantity<=9999;
}
const matchesReward=(prev,item,quantity)=>prev.item===item && prev.quantity===quantity;
async function receipt(t,id,eventKey) {
  return (await t.query(
    'SELECT expected_version::text AS version,slot,item_key AS item,quantity FROM regal_inventory_grants WHERE character_id=$1 AND event_key=$2',
    [id,eventKey])).rows[0];
}
async function writeLocked(t,{id,eventKey,version,slot,item,quantity}) {
  const metadata=(await t.query('SELECT grant_stack_limit AS "stackLimit" FROM regal_inventory_catalog WHERE item_key=$1 AND grant_stack_limit IS NOT NULL FOR SHARE',[item])).rows[0];
  if(!metadata)return {code:'item'};
  if(quantity>metadata.stackLimit)return {code:'quantity'};
  const inserted=await t.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,$2,$3,$4) ON CONFLICT(character_id,slot) DO NOTHING RETURNING slot',[id,slot,item,quantity]);
  if(!inserted.rows.length)return {code:'occupied'};
  await t.query('INSERT INTO regal_inventory_grants(character_id,event_key,expected_version,slot,item_key,quantity) VALUES($1,$2,$3,$4,$5,$6)',[id,eventKey,version,slot,item,quantity]);
  return {code:'granted'};
}
// Explicit slot workflow retains its exact receipt and version semantics.
async function grantToSlot(c,x) {
  if(!validReward(x) || !Number.isInteger(x.slot) || x.slot<1 || x.slot>100 ||
    typeof x.expectedVersion!=='string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(x.expectedVersion) ||
    x.expectedVersion.length===19 && x.expectedVersion>'9223372036854775807')return {code:'invalid'};
  if(x.item==='delivery_parcel')return {code:'item'};
  const {owner,characterId:id,eventKey,expectedVersion,slot,item,quantity}=x;
  return c.tx(async t=>{
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    const prev=await receipt(t,id,eventKey);
    if(prev)return {code:prev.version===expectedVersion && prev.slot===slot && matchesReward(prev,item,quantity)?'replayed':'conflict'};
    if(current!==expectedVersion)return {code:'stale'};
    return writeLocked(t,{id,eventKey,version:current,slot,item,quantity});
  });
}
// First-free grants share the inventory lock and revision with moves. A retry is tied
// to the same event and reward, not to the current inventory layout or revision.
async function grantFirstAvailable(c,x) {
  if(!validReward(x))return {code:'invalid'};
  if(x.item==='delivery_parcel')return {code:'item'};
  const {owner,characterId:id,eventKey,item,quantity}=x;
  return c.tx(async t=>{
    const version=await lockInventory(t,owner,id);
    if(version===null)return {code:'denied'};
    const prev=await receipt(t,id,eventKey);
    if(prev)return {code:matchesReward(prev,item,quantity)?'replayed':'conflict'};
    const slot=(await t.query(
      'SELECT n::int AS slot FROM generate_series(1,100) AS g(n) WHERE NOT EXISTS (SELECT 1 FROM regal_inventory_slots s WHERE s.character_id=$1 AND s.slot=g.n) ORDER BY n LIMIT 1',[id])).rows[0];
    return slot?writeLocked(t,{id,eventKey,version,slot:slot.slot,item,quantity}):{code:'full'};
  });
}
module.exports={migrateGrants,listGrantCatalog,grantToSlot,grantFirstAvailable};
