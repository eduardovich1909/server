'use strict';
const fs=require('fs');
const path=require('path');
const {migrate}=require('../characters/store');
const scope=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&!p.owner.includes('\0')&&
  typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&!/\s/.test(p.characterId)&&Number(p.characterId)<=2147483647;
// Opaque INTERNAL routing identity. Never interpret as a dialable number, SIM,
// static character ID, device, external address or proof of authorization.
const phoneId=v=>typeof v==='string'&&v.length===42&&/^phone:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const valid=p=>scope(p)&&phoneId(p.phoneId);
const snapshot=p=>({owner:p.owner,characterId:p.characterId,phoneId:p.phoneId});
async function preparePhone(c){
  await migrate(c);
  const sql=fs.readFileSync(path.join(__dirname,'064_phone_identities.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=64')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(64)');
  });
}
async function readIdentity(c,input){
  if(!scope(input))return null;
  const row=(await c.query('SELECT p.phone_id AS "phoneId" FROM regal_characters ch LEFT JOIN regal_phone_identities p '+
    'ON p.character_id=ch.id WHERE ch.owner_id=$1 AND ch.id=$2',[input.owner,input.characterId])).rows[0];
  return !row?null:row.phoneId===null?{kind:'unissued'}:{kind:'identity',phoneId:row.phoneId};
}
// Trusted server only, NOT a purchase or activation. The calling service must
// bind selected session, verified issuance policy and any future payment to
// the same transaction. The exact proposed identifier must be server-generated
// and retained for retry, never accepted from an untrusted client.
async function issueInTransaction(t,input){
  if(!valid(input))return {code:'invalid'};
  const p=snapshot(input);
  if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows[0])return {code:'denied'};
  const prev=(await t.query('SELECT phone_id AS "phoneId" FROM regal_phone_identities WHERE character_id=$1',[p.characterId])).rows[0];
  if(prev)return prev.phoneId===p.phoneId?{code:'replayed',phoneId:p.phoneId}:{code:'conflict'};
  // The unique constraint arbitrates a global ID collision between different
  // characters even with independent connections; never disclose the winner.
  const inserted=(await t.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2) '+
    'ON CONFLICT DO NOTHING RETURNING phone_id AS "phoneId"',[p.characterId,p.phoneId])).rows[0];
  return inserted?{code:'issued',phoneId:inserted.phoneId}:{code:'conflict'};
}
async function issueIdentity(c,input){
  if(!valid(input))return {code:'invalid'};
  const p=snapshot(input);
  return c.tx(t=>issueInTransaction(t,p));
}
// A single exact contact target, not a directory/search. One query scopes the
// lookup to an owned, issued caller. No owner IDs, presence, other character
// fields, or banking data leave this domain.
async function lookupContact(c,input,id){
  if(!scope(input)||!phoneId(id))return {code:'invalid'};
  const row=(await c.query('SELECT p.phone_id AS "phoneId",ch.first_name||\' \'||ch.last_name AS nickname '+
    'FROM regal_phone_identities p JOIN regal_characters ch ON ch.id=p.character_id '+
    'WHERE p.phone_id=$3 AND ch.id<>$2 AND EXISTS(SELECT 1 FROM regal_characters caller '+
    'JOIN regal_phone_identities own ON own.character_id=caller.id WHERE caller.owner_id=$1 AND caller.id=$2)',
    [input.owner,input.characterId,id])).rows[0];
  return row?{code:'ready',contact:row}:{code:'unavailable'};
}
module.exports={preparePhone,readIdentity,issueIdentity,issueInTransaction,lookupContact,isScope:scope,isPhoneId:phoneId};
