'use strict';
// Single-character, whole-stack moves. No split, swap, transfer, grant or destroy endpoint.
const migration=[
  'CREATE TABLE regal_inventory_heads(character_id integer PRIMARY KEY REFERENCES regal_characters(id) ON DELETE CASCADE, version bigint NOT NULL CHECK(version>=0))',
  'CREATE TABLE regal_inventory_moves(op_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,character_id integer NOT NULL REFERENCES regal_characters(id) ON DELETE CASCADE, move_key text NOT NULL CHECK(char_length(move_key) BETWEEN 1 AND 48), expected_version bigint NOT NULL, from_slot smallint NOT NULL, to_slot smallint NOT NULL, UNIQUE(character_id,move_key))',
  // All slot writers advance the version, including future server-side grants.
  `CREATE FUNCTION regal_bump_inventory_version() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND OLD.character_id<>NEW.character_id) THEN
      INSERT INTO regal_inventory_heads(character_id,version) SELECT id,1 FROM regal_characters WHERE id=OLD.character_id
      ON CONFLICT(character_id) DO UPDATE SET version=regal_inventory_heads.version+1;
    END IF;
    IF TG_OP<>'DELETE' THEN
      INSERT INTO regal_inventory_heads(character_id,version) SELECT id,1 FROM regal_characters WHERE id=NEW.character_id
      ON CONFLICT(character_id) DO UPDATE SET version=regal_inventory_heads.version+1;
    END IF;
    RETURN NULL;
  END $$`,
  'CREATE TRIGGER regal_slot_revision AFTER INSERT OR UPDATE OR DELETE ON regal_inventory_slots FOR EACH ROW EXECUTE FUNCTION regal_bump_inventory_version()',
  // Existing slots are retained; after this migration they start at version 1.
  'INSERT INTO regal_inventory_heads(character_id,version) SELECT DISTINCT character_id,1 FROM regal_inventory_slots'
];
async function migrateMovement(c){
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=41')).rows.length)return;
    for(const stmt of migration)await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(41)');
  });
}
async function snapshot(c,owner,id,withThirst=false,withBag=false) {
  const values=withBag?[id,owner,require('./backpack').STARTER]:[id,owner];
  const {rows}=await c.query(
    'SELECT COALESCE(h.version,0)::text AS version,s.slot,s.item_key AS item,k.label,s.quantity,to_jsonb(s)->>\'parcel_job_id\' AS "parcelJobId"' +
    (withThirst ? ',COALESCE(w.thirst,100)::int AS thirst,COALESCE(w.revision,0)::text AS "thirstRevision"' : '') +
    (withBag ? ', eq.character_id IS NOT NULL AS "bagEquipped", '+
      'NOT EXISTS(SELECT 1 FROM regal_inventory_grants g WHERE g.character_id=c.id AND g.event_key=$3) AS "bagClaimAvailable", '+
      'bs.items AS "bagItems"' : '') +
    ' FROM regal_characters c LEFT JOIN regal_inventory_heads h ON h.character_id=c.id LEFT JOIN regal_inventory_slots s ON s.character_id=c.id LEFT JOIN regal_inventory_catalog k ON k.item_key=s.item_key' +
    (withThirst ? ' LEFT JOIN regal_character_hydration w ON w.character_id=c.id' : '') +
    (withBag ? ' LEFT JOIN regal_backpack_equipment eq ON eq.character_id=c.id LEFT JOIN LATERAL ('+
      "SELECT jsonb_agg(jsonb_build_object('slot',b.slot,'item',b.item_key,'label',i.label,'quantity',b.quantity) ORDER BY b.slot) AS items "+
      'FROM regal_backpack_slots b JOIN regal_inventory_catalog i ON i.item_key=b.item_key WHERE b.character_id=eq.character_id'+
      ') bs ON true' : '') +
    ' WHERE c.id=$1 AND c.owner_id=$2 ORDER BY s.slot',values);
  if(!rows.length)return null;
  const {version,thirst,thirstRevision,bagEquipped,bagItems,bagClaimAvailable}=rows[0];
  const items=rows.filter(r=>r.slot!==null).map(r=>({slot:r.slot,item:r.item,label:r.label,quantity:r.quantity,...(r.parcelJobId?{parcelJobId:r.parcelJobId}:{})}));
  const view={version,items};
  if(withThirst)Object.assign(view,{thirst,thirstRevision});
  if(withBag)view.backpack={equipped:bagEquipped,items:bagItems||[],claimAvailable:bagClaimAvailable};
  return view;
}
const slot=n=>Number.isInteger(n)&&n>=1&&n<=100;
function validMove(key,version,from,to){
  return typeof key==='string' && /^[a-zA-Z0-9_-]{1,48}$/.test(key) && typeof version==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(version) && slot(from)&&slot(to)&&from!==to;
}
// Common lock order: character, then revision head, then slots.
async function lockInventory(t,owner,id) {
  if(!(await t.query('SELECT id FROM regal_characters WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,owner])).rows.length)return null;
  await t.query('INSERT INTO regal_inventory_heads(character_id,version) VALUES($1,0) ON CONFLICT DO NOTHING',[id]);
  return (await t.query('SELECT version::text FROM regal_inventory_heads WHERE character_id=$1 FOR UPDATE',[id])).rows[0].version;
}
async function moveStack(c,owner,id,key,version,from,to,active=()=>true){
  if(!validMove(key,version,from,to))return {code:'invalid'};
  const revoked={};let lost=false;
  function guard(){
    if(!lost)try{if(active()===true)return;}catch(_){}
    lost=true;throw revoked;
  }
  try{
    guard();
    return await c.tx(async raw=>{
      guard();
      const t={query:async(...args)=>{
        guard();const result=await raw.query(...args);guard();return result;
      }};
      const result=await attempt(t);guard();return result;
    });
  }catch(error){if(error===revoked)return {code:'unavailable'};throw error;}
  async function attempt(t){
    const current=await lockInventory(t,owner,id);
    if(current===null)return {code:'denied'};
    const prev=(await t.query('SELECT expected_version::text AS version,from_slot,to_slot FROM regal_inventory_moves WHERE character_id=$1 AND move_key=$2',[id,key])).rows[0];
    if(prev)return {code:prev.version===version && prev.from_slot===from && prev.to_slot===to?'replayed':'invalid'};
    if(current!==version)return {code:'stale'};
    const rows=(await t.query('SELECT slot FROM regal_inventory_slots WHERE character_id=$1 AND slot IN ($2,$3) FOR UPDATE',[id,from,to])).rows;
    if(!rows.some(row=>row.slot===from))return {code:'empty'};
    if(rows.some(row=>row.slot===to))return {code:'occupied'};
    await t.query('UPDATE regal_inventory_slots SET slot=$3 WHERE character_id=$1 AND slot=$2',[id,from,to]);
    await t.query('INSERT INTO regal_inventory_moves(character_id,move_key,expected_version,from_slot,to_slot) VALUES($1,$2,$3,$4,$5)',[id,key,version,from,to]);
    await t.query('DELETE FROM regal_inventory_moves WHERE character_id=$1 AND op_id IN (SELECT op_id FROM regal_inventory_moves WHERE character_id=$1 ORDER BY op_id DESC OFFSET 128)',[id]);
    return {code:'moved'};
  }
}
module.exports={migrateMovement,snapshot,moveStack,validMove,lockInventory};
