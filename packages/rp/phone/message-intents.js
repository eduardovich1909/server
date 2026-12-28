'use strict';
const fs=require('fs'),path=require('path'),{randomBytes}=require('crypto');
const {isScope,isPhoneId,readIdentity}=require('./identity');
const {prepareMessageReads}=require('./message-read');
const {isMessageKey,isMessageText,sendMessageAt,readMessageReceipt}=require('./messages');
const {readRelatedTarget}=require('./related-target');
const validScope=p=>isScope(p)&&isPhoneId(p.recipientPhoneId)&&['thread','contact'].includes(p.source);
const valid=p=>validScope(p)&&isMessageKey(p.operationKey)&&isMessageText(p.text);
const scope=p=>({owner:p.owner,characterId:p.characterId,recipientPhoneId:p.recipientPhoneId,source:p.source});
const terms=p=>({...scope(p),operationKey:p.operationKey,text:p.text});
const allowed=f=>{try{return typeof f==='function'&&f()===true;}catch(_){return false;}};
async function prepareMessageIntents(c){
  await prepareMessageReads(c);
  const sql=fs.readFileSync(path.join(__dirname,'109_phone_message_intents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=109')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(x=>x.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(109)');
  });
}
// Separate additive preparation keeps existing 109 workflows unchanged.
async function prepareMessageDiscovery(c){
  await prepareMessageIntents(c);
  const sql=fs.readFileSync(path.join(__dirname,'112_phone_message_discovery.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=112')).rows.length)return;
    await t.query(sql);await t.query('INSERT INTO regal_migrations(version) VALUES(112)');
  });
}
// Use the same sorted character locks as sends and marker writes. Contact
// removal also serializes on the caller row. No lock held across transactions.
async function locked(t,p){
  const own=await readIdentity(t,p);
  if(!own||own.kind!=='identity'||own.phoneId===p.recipientPhoneId)return null;
  const rows=(await t.query('SELECT ch.id::text AS id,ch.owner_id AS owner,i.phone_id AS phone FROM regal_characters ch JOIN regal_phone_identities i ON i.character_id=ch.id WHERE i.phone_id IN ($1,$2) ORDER BY ch.id FOR UPDATE OF ch',[own.phoneId,p.recipientPhoneId])).rows;
  return rows.length===2&&rows.some(r=>r.id===p.characterId&&r.owner===p.owner&&r.phone===own.phoneId)?own.phoneId:null;
}
// Carry the lease check to the database adapter's final synchronous guard,
// so a stale callback cannot create, settle or release a durable reservation.
async function guarded(db,current,fn){
  const revoked=Error('Message intent scope revoked');
  const check=()=>{if(!allowed(current))throw revoked;};
  let out;try{check();out=await db.tx(async t=>{check();const result=await fn({query:async(...a)=>{check();const r=await t.query(...a);check();return r;}});check();return result;},check);}
  catch(e){return {code:e===revoked?'denied':'unknown'};}
  return allowed(current)?out:{code:'unknown'};
}
async function reserve(db,p,token,current){return guarded(db,current,async t=>{
  const sender=await locked(t,p);if(!sender||!await readRelatedTarget(t,p,p.recipientPhoneId,p.source))return {code:'unavailable'};
  if((await t.query("SELECT 1 FROM regal_phone_message_intents WHERE sender_phone_id=$1 AND state='pending'",[sender])).rows.length)return {code:'recoveryRequired'};
  // Serialize only global reservations on this disjoint lock. A full budget
  // fails closed; no expiry/eviction of unresolved intents.
  await t.query('SELECT pg_advisory_xact_lock(756721,109)');
  if((await t.query("SELECT count(*)::int AS n FROM regal_phone_message_intents WHERE state='pending'")).rows[0].n>=64)return {code:'busy'};
  if((await t.query('SELECT 1 FROM regal_phone_messages WHERE operation_key=$1',[p.operationKey])).rows.length)return {code:'conflict'};
  const row=(await t.query('INSERT INTO regal_phone_message_intents(operation_key,owner_id,character_id,sender_phone_id,recipient_phone_id,body,source,attempt_token) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
    [p.operationKey,p.owner,p.characterId,sender,p.recipientPhoneId,p.text,p.source,token])).rows[0];
  return {code:row?'reserved':'conflict'};
});}
async function release(db,p,token,current){return guarded(db,current,async t=>{
  const sender=await locked(t,p);if(!sender)return {code:'unknown'};
  if((await t.query('SELECT 1 FROM regal_phone_messages WHERE operation_key=$1',[p.operationKey])).rows.length)return {code:'unknown'};
  const rows=(await t.query("UPDATE regal_phone_message_intents SET state='released' WHERE operation_key=$1 AND owner_id=$2 AND character_id=$3 AND sender_phone_id=$4 AND recipient_phone_id=$5 AND body COLLATE \"C\"=$6 AND source=$7 AND attempt_token=$8 AND state='pending' RETURNING operation_key",
    [p.operationKey,p.owner,p.characterId,sender,p.recipientPhoneId,p.text,p.source,token])).rows;
  return {code:rows.length===1?'released':'unknown'};
});}
// A fresh closure can recover but cannot reconstruct an attempt token. An
// attempted token is consumed before the first write, even on an exception.
function createMessageIntents(db){
  if(!db||typeof db.tx!=='function'||typeof db.query!=='function')throw TypeError('Invalid message intents DB');
  const attempts=new WeakMap(),discoveries=new WeakMap();
  async function reserveIntent(input,current,...extra){
    if(extra.length||!valid(input)||typeof current!=='function')return {code:'invalid'};
    const p=Object.freeze(terms(input)),token=randomBytes(16).toString('hex');
    const result=await reserve(db,p,token,current);
    if(result.code!=='reserved')return result;
    if(!allowed(current))return {code:'unknown'};
    const attempt=Object.freeze({});attempts.set(attempt,{p,token,current});return {code:'reserved',attempt};
  }
  async function send(attempt,current,...extra){
    if(extra.length||!attempt||typeof attempt!=='object'||typeof current!=='function')return {code:'invalid'};
    const original=attempts.get(attempt);if(!original)return {code:'denied'};attempts.delete(attempt);
    const live=()=>allowed(current)&&allowed(original.current);
    if(!live())return {code:'unknown'};
    let result;try{result=await sendMessageAt(db,original.p,live,original.token);}catch(_){return {code:'unknown'};}
    if(!live())return {code:'unknown'};
    if(result.code==='persisted'||result.code==='replayed')return result;
    // Only a definitive return from this actual original call may release.
    // An exception, denied/revoked scope, lost COMMIT or absent receipt never
    // releases, and no public/host-supplied refusal code is accepted.
    if(!['invalid','unavailable','conflict'].includes(result.code))return {code:'unknown'};
    const refused=await release(db,original.p,original.token,live);
    return refused.code==='released'?result:{code:'unknown'};
  }
  async function recover(input,current,...extra){
    if(extra.length||!validScope(input)||typeof current!=='function')return {code:'invalid'};
    const p=scope(input);
    // Exact current related target required, including after process restart.
    // This is read-only; a settled historical receipt is not a pending send.
    return guarded(db,current,async t=>{
      const sender=await locked(t,p);if(!sender||!await readRelatedTarget(t,p,p.recipientPhoneId,p.source))return {code:'unavailable'};
      const latest=(await t.query('SELECT operation_key AS "operationKey",body AS text,state,settled_message_id::text AS "messageId" FROM regal_phone_message_intents WHERE owner_id=$1 AND character_id=$2 AND sender_phone_id=$3 AND recipient_phone_id=$4 ORDER BY id DESC LIMIT 1',[p.owner,p.characterId,sender,p.recipientPhoneId])).rows[0];
      if(!latest)return {code:'none'};
      if(latest.state==='released')return {code:'released'};
      if(latest.state!=='settled')return {code:'unknown',text:latest.text};
      const receipt=await readMessageReceipt(t,{...p,operationKey:latest.operationKey,text:latest.text});
      return receipt&&receipt.id===latest.messageId?{code:'settled',historical:true,text:latest.text,receipt}:{code:'unknown'};
    });
  }
  // No caller peer/key. Pending (at most one per sender) takes precedence;
  // otherwise indexed latest own intent is historical, not an unresolved
  // attempt claim. Never scan an arbitrary population or other character.
  async function discover(input,current,...extra){
    if(extra.length||!isScope(input)||typeof current!=='function')return {code:'invalid'};
    const p={owner:input.owner,characterId:input.characterId};
    const result=await guarded(db,current,async t=>{
      if(!(await t.query('SELECT version FROM regal_migrations WHERE version=112')).rows.length)return {code:'unavailable'};
      const own=await readIdentity(t,p);if(own?.kind!=='identity')return {code:'unavailable'};
      const fields='operation_key AS "operationKey",recipient_phone_id AS "recipientPhoneId",body AS text,source,state';
      const where=' FROM regal_phone_message_intents WHERE sender_phone_id=$1 AND owner_id=$2 AND character_id=$3';
      const args=[own.phoneId,p.owner,p.characterId];
      let original=(await t.query('SELECT '+fields+where+" AND state='pending' LIMIT 1",args)).rows[0];
      if(!original)original=(await t.query('SELECT '+fields+where+' ORDER BY id DESC LIMIT 1',args)).rows[0];
      if(!original)return {code:'none'};
      const related=await readRelatedTarget(t,p,original.recipientPhoneId,original.source);
      if(!related)return {code:original.state==='pending'?'unavailable':'historicalUnavailable'};
      return {code:'observed',original,sender:own.phoneId,nickname:related.nickname};
    });
    if(result.code!=='observed')return result;
    if(!allowed(current))return {code:'denied'};
    const row=Object.freeze({}),original=Object.freeze({...p,...result.original,sender:result.sender});
    discoveries.set(row,{original,current});
    return {code:'discovered',row,nickname:result.nickname,pending:original.state==='pending'};
  }
  // Re-read the *observed immutable row*, not another later intent for the
  // same peer. Current related source must still hold. Positive receipt is
  // required for settlement; this is a read-only check, no replay/release.
  async function recoverDiscovered(input,row,current,...extra){
    if(extra.length||!isScope(input)||!row||typeof row!=='object'||typeof current!=='function')return {code:'invalid'};
    const cap=discoveries.get(row),p=cap?.original;
    if(!p||input.owner!==p.owner||input.characterId!==p.characterId||!allowed(cap.current)||!allowed(current))return {code:'denied'};
    return guarded(db,()=>allowed(current)&&allowed(cap.current),async t=>{
      const sender=await locked(t,p);if(sender!==p.sender||!await readRelatedTarget(t,p,p.recipientPhoneId,p.source))return {code:'unavailable'};
      const exact=(await t.query('SELECT state,settled_message_id::text AS "messageId" FROM regal_phone_message_intents WHERE operation_key=$1 AND owner_id=$2 AND character_id=$3 AND sender_phone_id=$4 AND recipient_phone_id=$5 AND body COLLATE "C"=$6 AND source=$7',
        [p.operationKey,p.owner,p.characterId,sender,p.recipientPhoneId,p.text,p.source])).rows[0];
      if(!exact)return {code:'unknown'};
      if(exact.state==='released')return {code:'released'};
      if(exact.state!=='settled')return {code:'unknown',text:p.text};
      const receipt=await readMessageReceipt(t,p);
      return receipt&&receipt.id===exact.messageId?{code:'settled',historical:true,text:p.text,receipt,
        // Internal only: lifecycle strips these before returning the receipt
        // and may reopen precisely this observed related conversation.
        peer:Object.freeze({phoneId:p.recipientPhoneId,source:p.source})}:{code:'unknown'};
    });
  }
  return Object.freeze({reserve:reserveIntent,send,recover,discover,recoverDiscovered});
}
module.exports={prepareMessageIntents,prepareMessageDiscovery,createMessageIntents};
