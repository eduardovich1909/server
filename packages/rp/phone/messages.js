'use strict';
const fs=require('fs');
const path=require('path');
const {prepareContacts}=require('./contacts');
const {readIdentity,isScope,isPhoneId}=require('./identity');
const {readRelatedTarget}=require('./related-target');
const PAGE=25, MAX_ID=9223372036854775807n;
const cursorOk=v=>v===undefined||v===null||(typeof v==='string'&&v.length<=19&&/^[1-9][0-9]*$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=MAX_ID);
const keyOk=v=>typeof v==='string'&&v.length===44&&v.startsWith('message:')&&isPhoneId('phone:'+v.slice(8));
// Canonical exact text: reject rather than rewrite. Only LF is permitted among
// control characters; reject unpaired surrogates before UTF-8 encoding.
const textOk=v=>typeof v==='string'&&v.length>=1&&v.length<=2048&&v.trim().length>0&&
  !/[\x00-\x09\x0b-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(v)&&v===v.normalize('NFC')&&Buffer.byteLength(v,'utf8')<=2048;
const timestamp=alias=>`to_char(${alias}.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
async function prepareMessages(c){
  await prepareContacts(c);
  const sql=fs.readFileSync(path.join(__dirname,'070_phone_messages.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=70')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(70)');
  });
}
async function previous(t,key){
  return (await t.query(`SELECT m.id::text AS id,${timestamp('m')} AS timestamp,m.sender_phone_id AS sender,m.recipient_phone_id AS recipient,m.body AS text FROM regal_phone_messages m WHERE m.operation_key=$1`,[key])).rows[0];
}
const receipt=r=>({id:r.id,timestamp:r.timestamp});
const replay=(r,own,p)=>r&&r.sender===own&&r.recipient===p.recipientPhoneId&&r.text===p.text?{code:'replayed',receipt:receipt(r)}:{code:'conflict'};
// Trusted server-only. The future session adapter creates the operation key,
// binds it to the selected identity and exact intent, and retains it for retries.
async function sendMessage(c,input,attemptToken){
  if(!isScope(input)||!isPhoneId(input.recipientPhoneId)||!keyOk(input.operationKey)||!textOk(input.text))return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,recipientPhoneId:input.recipientPhoneId,operationKey:input.operationKey,text:input.text};
  return c.tx(async t=>{
    const own=await readIdentity(t,p);
    if(!own||own.kind!=='identity'||own.phoneId===p.recipientPhoneId)return {code:'unavailable'};
    // Every message involving a character serializes on that character, in
    // numeric lock order. Identity FKs are immutable. ID allocation occurs
    // only after both locks, giving stable per-participant chronology.
    const locked=(await t.query('SELECT ch.id::text AS id,ch.owner_id AS owner,p.phone_id AS phone FROM regal_characters ch '+
      'JOIN regal_phone_identities p ON p.character_id=ch.id WHERE p.phone_id IN ($1,$2) ORDER BY ch.id FOR UPDATE OF ch',
      [own.phoneId,p.recipientPhoneId])).rows;
    if(locked.length!==2||!locked.some(r=>r.phone===own.phoneId&&r.id===p.characterId&&r.owner===p.owner))return {code:'unavailable'};
    const prev=await previous(t,p.operationKey);if(prev)return replay(prev,own.phoneId,p);
    // Once the additive intent schema is prepared, all NEW writes need the
    // exact original reservation. Historical exact replay stays read-only.
    const durable=(await t.query('SELECT version FROM regal_migrations WHERE version=109')).rows.length>0;
    if(durable){
      if(typeof attemptToken!=='string'||!/^[0-9a-f]{32}$/.test(attemptToken))return {code:'recoveryRequired'};
      const intent=(await t.query('SELECT source FROM regal_phone_message_intents WHERE operation_key=$1 AND owner_id=$2 AND character_id=$3 AND sender_phone_id=$4 AND recipient_phone_id=$5 AND body COLLATE "C"=$6 AND attempt_token=$7 AND state=\'pending\'',
        [p.operationKey,p.owner,p.characterId,own.phoneId,p.recipientPhoneId,p.text,attemptToken])).rows[0];
      if(!intent)return {code:'recoveryRequired'};
      if(!await readRelatedTarget(t,p,p.recipientPhoneId,intent.source))return {code:'unavailable'};
    }else if(attemptToken!==undefined)return {code:'recoveryRequired'};
    const row=(await t.query('INSERT INTO regal_phone_messages AS m(operation_key,sender_phone_id,recipient_phone_id,body) VALUES($1,$2,$3,$4) '+
      `ON CONFLICT(operation_key) DO NOTHING RETURNING m.id::text AS id,${timestamp('m')} AS timestamp`,
      [p.operationKey,own.phoneId,p.recipientPhoneId,p.text])).rows[0];
    if(!row)return replay(await previous(t,p.operationKey),own.phoneId,p);
    for(const [a,b] of [[own.phoneId,p.recipientPhoneId],[p.recipientPhoneId,own.phoneId]]){
      await t.query('INSERT INTO regal_phone_message_threads(own_phone_id,peer_phone_id,last_message_id) VALUES($1,$2,$3) '+
        'ON CONFLICT(own_phone_id,peer_phone_id) DO UPDATE SET last_message_id=EXCLUDED.last_message_id',[a,b,row.id]);
    }
    if(durable){
      const settled=(await t.query("UPDATE regal_phone_message_intents SET state='settled',settled_message_id=$2::bigint WHERE operation_key=$1 AND state='pending' RETURNING operation_key",[p.operationKey,row.id])).rows;
      if(settled.length!==1)throw Error('Message intent settlement lost');
    }
    return {code:'persisted',receipt:receipt(row)};
  });
}
const owned='SELECT p.phone_id FROM regal_characters ch JOIN regal_phone_identities p ON p.character_id=ch.id WHERE ch.owner_id=$1 AND ch.id=$2';
const message=r=>({id:r.id,timestamp:r.timestamp,text:r.text,direction:r.direction});
function page(rows,map){
  const items=rows.filter(r=>r.id!==null);
  return {items:items.slice(0,PAGE).map(map),nextCursor:items.length>PAGE?items[PAGE-1].id:null};
}
async function listHistory(c,p,peer,before){
  if(!isScope(p)||!isPhoneId(peer)||!cursorOk(before))return null;
  const rows=(await c.query(`WITH own AS (${owned}) SELECT q.* FROM own LEFT JOIN LATERAL (`+
    `SELECT m.id::text AS id,${timestamp('m')} AS timestamp,m.body AS text,CASE WHEN m.sender_phone_id=own.phone_id THEN 'outgoing' ELSE 'incoming' END AS direction `+
    'FROM regal_phone_messages m WHERE ((m.sender_phone_id=own.phone_id AND m.recipient_phone_id=$3) OR (m.sender_phone_id=$3 AND m.recipient_phone_id=own.phone_id)) '+
    'AND ($4::bigint IS NULL OR m.id<$4::bigint) ORDER BY m.id DESC LIMIT $5) q ON true WHERE own.phone_id<>$3 ORDER BY q.id::bigint DESC NULLS LAST',
    [p.owner,p.characterId,peer,before??null,PAGE+1])).rows;
  if(!rows.length)return null;
  const {items,nextCursor}=page(rows,message);return {messages:items,nextCursor};
}
async function listConversations(c,p,before){
  if(!isScope(p)||!cursorOk(before))return null;
  const rows=(await c.query(`WITH own AS (${owned}) SELECT q.* FROM own LEFT JOIN LATERAL (`+
    `SELECT m.id::text AS id,${timestamp('m')} AS timestamp,m.body AS text,CASE WHEN m.sender_phone_id=own.phone_id THEN 'outgoing' ELSE 'incoming' END AS direction, `+
    'th.peer_phone_id AS "phoneId",ch.first_name||\' \'||ch.last_name AS nickname FROM regal_phone_message_threads th '+
    'JOIN regal_phone_messages m ON m.id=th.last_message_id AND ((m.sender_phone_id=th.own_phone_id AND m.recipient_phone_id=th.peer_phone_id) OR (m.sender_phone_id=th.peer_phone_id AND m.recipient_phone_id=th.own_phone_id)) '+
    'JOIN regal_phone_identities peer ON peer.phone_id=th.peer_phone_id JOIN regal_characters ch ON ch.id=peer.character_id '+
    'WHERE th.own_phone_id=own.phone_id AND ($3::bigint IS NULL OR th.last_message_id<$3::bigint) ORDER BY th.last_message_id DESC LIMIT $4) q ON true ORDER BY q.id::bigint DESC NULLS LAST',
    [p.owner,p.characterId,before??null,PAGE+1])).rows;
  if(!rows.length)return null;
  const {items,nextCursor}=page(rows,r=>({phoneId:r.phoneId,nickname:r.nickname,message:message(r)}));return {conversations:items,nextCursor};
}
// Guard the existing transaction without duplicating persistence or replay.
// Revocation inside callback or the synchronous pre-COMMIT guard aborts the
// transaction; revocation observed only
// after COMMIT has an unknown outcome from the former session's perspective.
async function sendMessageAt(c,input,current,attemptToken){
  if(typeof current!=='function')return {code:'invalid'};
  const revoked=Error('Message scenario revoked');
  function check(){let live=false;try{live=current()===true;}catch(_){}if(!live)throw revoked;}
  let result;
  try{
    check();
    result=await sendMessage({tx:fn=>c.tx(async t=>{
      check();
      const out=await fn({query:async(...args)=>{check();const rows=await t.query(...args);check();return rows;}});
      check();return out;
    },check)},input,attemptToken);
  }catch(err){if(err===revoked)return {code:'denied'};throw err;}
  try{check();return result;}catch(err){if(err===revoked)return {code:'unknown'};throw err;}
}
// Exact read-only settlement; no foreign/conflicting receipt disclosure.
async function readMessageReceipt(c,p){
  if(!isScope(p)||!isPhoneId(p.recipientPhoneId)||!keyOk(p.operationKey)||!textOk(p.text))return null;
  const row=(await c.query(`SELECT m.id::text AS id,${timestamp('m')} AS timestamp FROM regal_phone_messages m `+
    'JOIN regal_phone_identities own ON own.phone_id=m.sender_phone_id JOIN regal_characters ch ON ch.id=own.character_id '+
    'WHERE ch.owner_id=$1 AND ch.id=$2 AND m.operation_key=$3 AND m.recipient_phone_id=$4 AND m.body COLLATE "C"=$5',
    [p.owner,p.characterId,p.operationKey,p.recipientPhoneId,p.text])).rows[0];
  return row?receipt(row):null;
}
module.exports={prepareMessages,sendMessage,listHistory,listConversations,sendMessageAt,readMessageReceipt,isMessageKey:keyOk,isMessageText:textOk};
