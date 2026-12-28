'use strict';
const fs=require('fs');
const path=require('path');
const {preparePhone,readIdentity,lookupContact,isScope,isPhoneId}=require('./identity');
const MAX_CONTACTS=100, MAX_REV='9223372036854775807';
const revision=v=>typeof v==='string'&&v.length<=19&&/^(0|[1-9][0-9]*)$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=BigInt(MAX_REV);
async function prepareContacts(c){
  await preparePhone(c);
  const sql=fs.readFileSync(path.join(__dirname,'067_phone_contacts.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=67')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(67)');
  });
}
// Single MVCC snapshot: revision and labels are read together, sorted by
// immutable canonical identity rather than a mutable/display nickname.
async function listContacts(c,p){
  if(!isScope(p))return null;
  const rows=(await c.query('SELECT COALESCE(b.revision,0)::text AS revision, target.phone_id AS "phoneId", '+
    "ch.first_name||' '||ch.last_name AS nickname FROM regal_characters caller "+
    'JOIN regal_phone_identities own ON own.character_id=caller.id '+
    'LEFT JOIN regal_phone_contact_books b ON b.phone_id=own.phone_id '+
    'LEFT JOIN regal_phone_contacts ct ON ct.book_phone_id=b.phone_id '+
    'LEFT JOIN regal_phone_identities target ON target.phone_id=ct.target_phone_id '+
    'LEFT JOIN regal_characters ch ON ch.id=target.character_id '+
    'WHERE caller.owner_id=$1 AND caller.id=$2 ORDER BY target.phone_id COLLATE "C" LIMIT $3',
    [p.owner,p.characterId,MAX_CONTACTS+1])).rows;
  if(!rows.length)return null;
  if(rows.length>MAX_CONTACTS)throw Error('Contact book exceeds internal bound');
  return {revision:rows[0].revision,contacts:rows.filter(r=>r.phoneId!==null).map(({phoneId,nickname})=>({phoneId,nickname}))};
}
// Trusted server-side only. Expected revision is a compare-and-swap token,
// not a receipt: an ambiguous success must be reconciled by reading the book,
// never by blindly resubmitting using a newly observed revision.
async function mutate(c,input,add){
  if(!isScope(input)||!isPhoneId(input.targetPhoneId)||!revision(input.revision))return {code:'invalid'};
  const p={owner:input.owner,characterId:input.characterId,targetPhoneId:input.targetPhoneId,revision:input.revision};
  return c.tx(async t=>{
    // Serialize changes on the same owner character, including an initially
    // empty book. Separate books require no other character locks.
    if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows[0])return {code:'unavailable'};
    const own=await readIdentity(t,p);
    if(!own||own.kind!=='identity'||own.phoneId===p.targetPhoneId)return {code:'unavailable'};
    const book=(await t.query('SELECT revision::text FROM regal_phone_contact_books WHERE phone_id=$1',[own.phoneId])).rows[0];
    const current=book?book.revision:'0';
    if(current!==p.revision)return {code:'stale'};
    const args=[own.phoneId,p.targetPhoneId];
    const exists=(await t.query('SELECT 1 FROM regal_phone_contacts WHERE book_phone_id=$1 AND target_phone_id=$2',args)).rows.length>0;
    if(add&&exists)return {code:'exists',revision:current};
    if(!add&&!exists)return {code:'absent',revision:current};
    if(add){
      if((await lookupContact(t,p,p.targetPhoneId)).code!=='ready')return {code:'unavailable'};
      const n=(await t.query('SELECT count(*)::int AS n FROM regal_phone_contacts WHERE book_phone_id=$1',[own.phoneId])).rows[0].n;
      if(n>=MAX_CONTACTS)return {code:'capacity'};
    }
    if(current===MAX_REV)return {code:'capacity'};
    const next=(BigInt(current)+1n).toString();
    if(!book)await t.query('INSERT INTO regal_phone_contact_books(phone_id,revision) VALUES($1,$2)',[own.phoneId,next]);
    else await t.query('UPDATE regal_phone_contact_books SET revision=$2 WHERE phone_id=$1',[own.phoneId,next]);
    if(add)await t.query('INSERT INTO regal_phone_contacts(book_phone_id,target_phone_id) VALUES($1,$2)',args);
    else await t.query('DELETE FROM regal_phone_contacts WHERE book_phone_id=$1 AND target_phone_id=$2',args);
    return {code:add?'added':'removed',revision:next};
  });
}
const addContact=(c,p)=>mutate(c,p,true);
const removeContact=(c,p)=>mutate(c,p,false);
// Private guarded CAS using the same mutation and transaction; revocation
// inside SQL/callback or the synchronous pre-COMMIT guard rolls back both
// revision and link. Unknown COMMIT is
// reconciled only by a fresh own snapshot, never an inferred receipt.
async function mutateContactAt(c,input,kind,current){
  if(!['add','remove'].includes(kind)||typeof current!=='function')return {code:'invalid'};
  const revoked=Error('Contact book scope revoked');
  function check(){let live=false;try{live=current()===true;}catch(_){}if(!live)throw revoked;}
  let result;
  try{
    check();
    result=await mutate({tx:fn=>c.tx(async t=>{
      check();const out=await fn({query:async(...args)=>{check();const rows=await t.query(...args);check();return rows;}});
      check();return out;
    },check)},input,kind==='add');
  }catch(err){return err===revoked?{code:'denied'}:{code:'unknown'};}
  try{check();return result;}catch(_){return {code:'unknown'};}
}
module.exports={prepareContacts,listContacts,addContact,removeContact,mutateContactAt};
