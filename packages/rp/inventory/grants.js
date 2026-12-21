'use strict';
// Deliberately internal: no import from any RAGE event adapter or process entry point.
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
// Invoked explicitly by isolated QA or a future reviewed migration path; never from startup.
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
  const {rows}=await c.query('SELECT item_key AS item,label,category,grant_stack_limit AS "stackLimit" FROM regal_inventory_catalog WHERE grant_stack_limit IS NOT NULL ORDER BY item_key');
  return rows;
}
function validate(x) {
  return x && typeof x.owner==='string' && x.owner.length>=1 && x.owner.length<=128 &&
    typeof x.characterId==='string' && /^[1-9][0-9]{0,9}$/.test(x.characterId) && Number(x.characterId)<=2147483647 &&
    typeof x.eventKey==='string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(x.eventKey) &&
    typeof x.expectedVersion==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(x.expectedVersion) &&
    (x.expectedVersion.length<19 || x.expectedVersion<='9223372036854775807') &&
    Number.isInteger(x.slot) && x.slot>=1 && x.slot<=100 &&
    typeof x.item==='string' && /^[a-z][a-z0-9_]{0,47}$/.test(x.item) &&
    Number.isInteger(x.quantity) && x.quantity>=1 && x.quantity<=9999;
}
// The caller must pass server-verified ownership and a stable system event key on every retry.
async function grantToSlot(c,x) {
  if(!validate(x))return {code:'invalid'};
  const {owner,characterId:id,eventKey,expectedVersion,slot,item,quantity}=x;
  return c.tx(async t=>{
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    const prev=(await t.query(
      'SELECT expected_version::text AS version,slot,item_key AS item,quantity FROM regal_inventory_grants WHERE character_id=$1 AND event_key=$2',
      [id,eventKey])).rows[0];
    if(prev)return {code:prev.version===expectedVersion && prev.slot===slot && prev.item===item && prev.quantity===quantity?'replayed':'conflict'};
    if(current!==expectedVersion)return {code:'stale'};
    const metadata=(await t.query('SELECT grant_stack_limit AS "stackLimit" FROM regal_inventory_catalog WHERE item_key=$1 AND grant_stack_limit IS NOT NULL FOR SHARE',[item])).rows[0];
    if(!metadata)return {code:'item'};
    if(quantity>metadata.stackLimit)return {code:'quantity'};
    const inserted=await t.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,$2,$3,$4) ON CONFLICT(character_id,slot) DO NOTHING RETURNING slot',[id,slot,item,quantity]);
    if(!inserted.rows.length)return {code:'occupied'};
    await t.query('INSERT INTO regal_inventory_grants(character_id,event_key,expected_version,slot,item_key,quantity) VALUES($1,$2,$3,$4,$5,$6)',[id,eventKey,expectedVersion,slot,item,quantity]);
    return {code:'granted'};
  });
}
module.exports={migrateGrants,listGrantCatalog,grantToSlot};
