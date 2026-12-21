'use strict';
const {defaults,validate}=require('./catalog');
const {characterId}=require('../characters/domain');
const ddl=`CREATE TABLE IF NOT EXISTS regal_appearance_v1 (
  character_id integer PRIMARY KEY REFERENCES regal_characters(id) ON DELETE CASCADE,
  rev integer NOT NULL CHECK (rev > 0),
  face text NOT NULL CHECK (face IN ('01','02','03')), hair text NOT NULL CHECK (hair IN ('01','02','03')),
  tone text NOT NULL CHECK (tone IN ('01','02','03')), kit text NOT NULL CHECK (kit IN ('01','02')))`;
function decode(row){
  return row && row.rev!=null ? {rev:row.rev,look:validate({face:row.face,hair:row.hair,tone:row.tone,kit:row.kit,...(row.advanced ? {advanced:row.advanced} : {})})} : {rev:0,look:{...defaults}};
}
async function prepareWardrobe(connection) {
  await connection.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721, 4)');
    await t.query(ddl);
    await t.query('ALTER TABLE regal_appearance_v1 ADD COLUMN IF NOT EXISTS advanced jsonb');
  });
}
async function writeLook(t,id,rev,look) {
  const row=(await t.query(`INSERT INTO regal_appearance_v1(character_id,rev,face,hair,tone,kit,advanced) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)
    ON CONFLICT(character_id) DO UPDATE SET rev=excluded.rev,face=excluded.face,hair=excluded.hair,tone=excluded.tone,kit=excluded.kit,advanced=excluded.advanced
    RETURNING rev,face,hair,tone,kit,advanced`,[id,rev,look.face,look.hair,look.tone,look.kit,look.advanced?JSON.stringify(look.advanced):null])).rows[0];
  return decode(row);
}
async function wardrobe(connection) {
  await prepareWardrobe(connection);
  const sql='SELECT p.rev,p.face,p.hair,p.tone,p.kit,p.advanced FROM regal_characters c LEFT JOIN regal_appearance_v1 p ON p.character_id=c.id WHERE c.id=$1 AND c.owner_id=$2';
  async function current(t,owner,id) {
    const row=(await t.query(sql,[characterId(id),owner])).rows[0];
    if(!row) throw Error('UNAVAILABLE');
    return decode(row);
  }
  return {
    read:(owner,id)=>current(connection,owner,id),
    save:async (owner,id,rev,raw)=>{
      if(!Number.isSafeInteger(rev)||rev<0 || rev>2147483646) throw Error('INPUT');
      const look=validate(raw);
      return connection.tx(async t=>{
        // Lock the character before inspecting the profile; a second SQL statement takes a fresh READ COMMITTED snapshot.
        const row=(await t.query('SELECT id FROM regal_characters WHERE id=$1 AND owner_id=$2 FOR UPDATE',[characterId(id),owner])).rows[0];
        if(!row) throw Error('UNAVAILABLE');
        const prev=await current(t,owner,id);
        if(prev.rev>0 && [prev.rev,prev.rev-1].includes(rev) && JSON.stringify(look)===JSON.stringify(prev.look)) return prev;
        if(prev.rev!==rev) throw Error('STALE');
        return writeLook(t,id,rev+1,look);
      });
    }
  };
}
module.exports={wardrobe,prepareWardrobe,writeLook};
