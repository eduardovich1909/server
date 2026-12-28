'use strict';
const fs=require('fs');
const path=require('path');
const {prepareMessages}=require('./messages');
const {isScope,isPhoneId}=require('./identity');
const COUNT_CAP=100,PAGE=25,MAX_ID=9223372036854775807n;
const idOk=v=>typeof v==='string'&&v.length<=19&&/^[1-9][0-9]*$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=MAX_ID;
async function prepareMessageReads(c){
  await prepareMessages(c);
  const sql=fs.readFileSync(path.join(__dirname,'076_phone_message_reads.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=76')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(76)');
  });
}
const owned='SELECT p.phone_id FROM regal_characters ch JOIN regal_phone_identities p ON p.character_id=ch.id WHERE ch.owner_id=$1 AND ch.id=$2';
// A marker is an acknowledgement of a trusted recipient-side view, not a
// sender-visible delivery/read receipt. No public call accepts arbitrary IDs.
// Future adapter must bind current() to selected identity, exact conversation
// and an actually presented high-water mark (all earlier incoming accepted).
// The same guard runs immediately before the database adapter submits COMMIT.
async function markSeenAt(c,input,current){
  if(!isScope(input)||!isPhoneId(input.peerPhoneId)||!idOk(input.messageId)||typeof current!=='function')return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,peerPhoneId:input.peerPhoneId,messageId:input.messageId};
  const revoked=Error('Phone view revoked');
  function check(){let live=false;try{live=current()===true;}catch(_){}if(!live)throw revoked;}
  let result;
  try{
    check();
    result=await c.tx(async t=>{
      const q=async(...args)=>{check();const out=await t.query(...args);check();return out;};
      // Same character lock as sendMessage, only the recipient. Never take
      // another character lock after this; incoming/outgoing sends serialize.
      const own=(await q(owned+' FOR UPDATE OF ch',[p.owner,p.characterId])).rows[0];
      if(!own||own.phone_id===p.peerPhoneId)return {code:'unavailable'};
      const args=[own.phone_id,p.peerPhoneId,p.messageId];
      const actual=(await q('SELECT m.id FROM regal_phone_messages m JOIN regal_phone_message_threads th ON th.own_phone_id=m.recipient_phone_id AND th.peer_phone_id=m.sender_phone_id '+
        'WHERE m.recipient_phone_id=$1 AND m.sender_phone_id=$2 AND m.id=$3::bigint AND m.id<=th.last_message_id',args)).rows[0];
      if(!actual)return {code:'unavailable'};
      const row=(await q('INSERT INTO regal_phone_message_reads AS r(own_phone_id,peer_phone_id,seen_message_id) VALUES($1,$2,$3::bigint) '+
        'ON CONFLICT(own_phone_id,peer_phone_id) DO UPDATE SET seen_message_id=EXCLUDED.seen_message_id WHERE r.seen_message_id<EXCLUDED.seen_message_id '+
        'RETURNING seen_message_id::text AS "seenThrough"',args)).rows[0];
      if(row){check();return {code:'advanced',seenThrough:row.seenThrough};}
      const prev=(await q('SELECT seen_message_id::text AS "seenThrough" FROM regal_phone_message_reads WHERE own_phone_id=$1 AND peer_phone_id=$2',args.slice(0,2))).rows[0];
      if(!prev)throw Error('Phone marker missing after conflict');
      check();return {code:'unchanged',seenThrough:prev.seenThrough};
    },check);
  }catch(err){if(err===revoked)return {code:'denied'};return {code:'unknown'};}
  try{check();return result;}catch(err){if(err===revoked)return {code:'unknown'};throw err;}
}
// Scan at most COUNT_CAP+1 actual incoming rows per thread, supported by
// migration 70's (sender,recipient,id) index. No unbounded total count.
const countJoin='LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM (SELECT 1 FROM regal_phone_messages m '+
  'WHERE m.sender_phone_id=q.peer_phone_id AND m.recipient_phone_id=own.phone_id AND m.id>COALESCE(r.seen_message_id,0) ORDER BY m.id LIMIT '+(COUNT_CAP+1)+') bounded) cnt ON true';
const markerJoin='LEFT JOIN regal_phone_message_reads r ON r.own_phone_id=own.phone_id AND r.peer_phone_id=q.peer_phone_id ';
const state=r=>({seenThrough:r.seenThrough,unreadCount:Math.min(r.n,COUNT_CAP),unreadOverflow:r.n>COUNT_CAP});
async function readUnread(c,p,peer){
  if(!isScope(p)||!isPhoneId(peer))return null;
  const row=(await c.query(`WITH own AS (${owned}) SELECT r.seen_message_id::text AS "seenThrough",cnt.n FROM own `+
    'JOIN regal_phone_message_threads q ON q.own_phone_id=own.phone_id AND q.peer_phone_id=$3 '+markerJoin+countJoin,
    [p.owner,p.characterId,peer])).rows[0];
  return row?state(row):null;
}
async function listUnreadConversations(c,p,before){
  if(!isScope(p)||(before!==undefined&&before!==null&&!idOk(before)))return null;
  // Page the own thread index BEFORE counting incoming rows. The page,
  // nickname, marker and limited counts all share a single MVCC snapshot.
  const rows=(await c.query(`WITH own AS (${owned}) SELECT q.peer_phone_id AS "phoneId",q.last_message_id::text AS "lastMessageId",q.nickname,`+
    'r.seen_message_id::text AS "seenThrough",cnt.n FROM own LEFT JOIN LATERAL ('+
    'SELECT th.peer_phone_id,th.last_message_id,ch.first_name||\' \'||ch.last_name AS nickname FROM regal_phone_message_threads th '+
    'JOIN regal_phone_identities peer ON peer.phone_id=th.peer_phone_id JOIN regal_characters ch ON ch.id=peer.character_id '+
    'WHERE th.own_phone_id=own.phone_id AND ($3::bigint IS NULL OR th.last_message_id<$3::bigint) ORDER BY th.last_message_id DESC LIMIT $4) q ON true '+
    markerJoin+countJoin+' ORDER BY q.last_message_id DESC NULLS LAST',[p.owner,p.characterId,before??null,PAGE+1])).rows;
  if(!rows.length)return null;
  const actual=rows.filter(r=>r.phoneId!==null);
  return {conversations:actual.slice(0,PAGE).map(r=>({phoneId:r.phoneId,nickname:r.nickname,lastMessageId:r.lastMessageId,...state(r)})),nextCursor:actual.length>PAGE?actual[PAGE-1].lastMessageId:null};
}
// Trusted frozen page proof. Check the exact unseen prefix through its newest
// presented incoming ID, not just the number on the newest history page.
// Per-recipient message IDs are allocated after the recipient lock; later
// inserts are higher, and concurrent markers can only shorten this prefix.
async function provePresentedBoundary(c,p,peer,incoming){
  if(!isScope(p)||!isPhoneId(peer)||!Array.isArray(incoming)||incoming.length<1||incoming.length>PAGE||!incoming.every(idOk)||new Set(incoming).size!==incoming.length)return {code:'invalid'};
  const boundary=incoming.reduce((a,b)=>BigInt(a)>BigInt(b)?a:b);
  const rows=(await c.query(`WITH own AS (${owned}) SELECT r.seen_message_id::text AS "seenThrough",q.id::text AS id FROM own `+
    'JOIN regal_phone_message_threads th ON th.own_phone_id=own.phone_id AND th.peer_phone_id=$3 '+
    'JOIN regal_phone_messages target ON target.id=$4::bigint AND target.recipient_phone_id=own.phone_id AND target.sender_phone_id=$3 '+
    'LEFT JOIN regal_phone_message_reads r ON r.own_phone_id=own.phone_id AND r.peer_phone_id=$3 '+
    'LEFT JOIN LATERAL (SELECT m.id FROM regal_phone_messages m WHERE m.sender_phone_id=$3 AND m.recipient_phone_id=own.phone_id '+
    'AND m.id>COALESCE(r.seen_message_id,0) AND m.id<=$4::bigint ORDER BY m.id LIMIT $5) q ON true',
    [p.owner,p.characterId,peer,boundary,PAGE+1])).rows;
  if(!rows.length)return {code:'unavailable'};
  const seenThrough=rows[0].seenThrough;
  if(seenThrough!==null&&BigInt(seenThrough)>=BigInt(boundary))return {code:'unchanged',seenThrough};
  const ids=new Set(incoming),actual=rows.filter(r=>r.id!==null);
  if(!actual.length||actual.length>PAGE||actual.some(r=>!ids.has(r.id)))return {code:'gap'};
  return {code:'proved',boundary};
}
module.exports={prepareMessageReads,markSeenAt,readUnread,listUnreadConversations,provePresentedBoundary};
