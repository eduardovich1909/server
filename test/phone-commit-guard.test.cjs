'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const characterRoot=path.join(__dirname,'../packages/rp/characters');
const store=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const contacts=require('../packages/rp/phone/contacts');
const messages=require('../packages/rp/phone/messages');
const reads=require('../packages/rp/phone/message-read');
const intents=require('../packages/rp/phone/message-intents');
const uuid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uuid(n),key=n=>'message:'+uuid(n);
const msg=(p,n,k)=>({...p,recipientPhoneId:id(n),operationKey:key(k),text:'Привет!',source:'thread'});
const contact=(p,n,revision)=>({...p,targetPhoneId:id(n),revision});
async function fixture(t){
  // The actual production database.js issues BEGIN/COMMIT/ROLLBACK against
  // a disposable PostgreSQL WASM database. Only the pg Pool transport is a double.
  const pg=new PGlite();t.after(()=>pg.close());
  const client={query:(...args)=>pg.query(...args),release(){}};
  class Pool{on(){}async connect(){return client;}query(...args){return client.query(...args);}}
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(characterRoot,'database.js'),'utf8'),{
    module:mod,exports:mod.exports,require:k=>k==='pg'?{Pool}:k==='./store'?store:k==='./domain'?require(path.join(characterRoot,'domain')):require(k),console:{error(){}}
  });
  const s=await mod.exports.connect('postgres://fixture@127.0.0.1/regal_test',{bind:'127.0.0.1',announce:false}).store(),db=s.connection;
  await reads.prepareMessageReads(db);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  for(const [p,n] of [[a,1],[b,2]])assert.equal((await issueIdentity(db,{...p,phoneId:id(n)})).code,'issued');
  const first=(await messages.sendMessage(db,msg(b,1,1))).receipt.id;
  let live=true,pre=null,post=null;
  const scoped={query:db.query,tx:async(fn,beforeCommit)=>{
    const result=await db.tx(async tx=>{
      const out=await fn(tx);
      if(pre?.(out))live=false; // original domain callback finished, COMMIT not submitted
      return out;
    },beforeCommit);
    if(post?.(result))live=false; // legitimate durable result, subsequent scope loss
    return result;
  }};
  return {db,scoped,a,b,first,live:()=>live,armPre:f=>{live=true;pre=f;post=null;},armPost:f=>{live=true;post=f;pre=null;},reset:()=>{live=true;pre=post=null;}};
}
test('contact book cannot commit a link or revision after lease revocation; true post-COMMIT loss remains unknown',async t=>{
  const f=await fixture(t),{db,scoped,a,live}=f;
  f.armPre(r=>r.code==='added');
  const denied=await contacts.mutateContactAt(scoped,contact(a,2,'0'),'add',live);
  assert.deepEqual(await contacts.listContacts(db,a),{revision:'0',contacts:[]});
  assert.deepEqual(denied,{code:'denied'});
  f.reset();
  assert.deepEqual(await contacts.mutateContactAt(scoped,contact(a,2,'0'),'add',live),{code:'added',revision:'1'});
  f.armPre(r=>r.code==='removed');
  assert.deepEqual(await contacts.mutateContactAt(scoped,contact(a,2,'1'),'remove',live),{code:'denied'});
  assert.equal((await contacts.listContacts(db,a)).revision,'1');
  f.armPost(r=>r.code==='removed');
  assert.deepEqual(await contacts.mutateContactAt(scoped,contact(a,2,'1'),'remove',live),{code:'unknown'});
  assert.deepEqual(await contacts.listContacts(db,a),{revision:'2',contacts:[]});
});
test('send message rollback includes both thread pointers when scope revoked before COMMIT; legitimate post-COMMIT receipt is recoverable',async t=>{
  const f=await fixture(t),{db,scoped,a,b,first,live}=f,p=msg(a,2,2);
  f.armPre(r=>r.code==='persisted');
  const denied=await messages.sendMessageAt(scoped,p,live);
  assert.equal(await messages.readMessageReceipt(db,p),null);
  assert.deepEqual(denied,{code:'denied'});
  for(const [actor,peer] of [[a,id(2)],[b,id(1)]]){
    assert.equal((await messages.listHistory(db,actor,peer)).messages.length,1);
    assert.equal((await messages.listConversations(db,actor)).conversations[0].message.id,first);
  }
  f.armPost(r=>r.code==='persisted');
  assert.deepEqual(await messages.sendMessageAt(scoped,p,live),{code:'unknown'});
  assert.ok(await messages.readMessageReceipt(db,p));
  assert.equal((await messages.listHistory(db,b,id(1))).messages.length,2);
  f.reset();
  assert.equal((await messages.sendMessageAt(scoped,p,live)).code,'replayed');
  assert.equal((await messages.listHistory(db,b,id(1))).messages.length,2);
});
test('seen marker may not consume unread messages after view revocation before COMMIT; post-COMMIT loss remains unknown',async t=>{
  const f=await fixture(t),{db,scoped,a,first,live}=f,p={...a,peerPhoneId:id(2),messageId:first};
  f.armPre(r=>r.code==='advanced');
  const denied=await reads.markSeenAt(scoped,p,live);
  assert.deepEqual(await reads.readUnread(db,a,id(2)),{seenThrough:null,unreadCount:1,unreadOverflow:false});
  assert.deepEqual(denied,{code:'denied'});
  f.armPost(r=>r.code==='advanced');
  assert.deepEqual(await reads.markSeenAt(scoped,p,live),{code:'unknown'});
  assert.deepEqual(await reads.readUnread(db,a,id(2)),{seenThrough:first,unreadCount:0,unreadOverflow:false});
});
test('durable intent reserve cannot strand a pending row after revocation before COMMIT',async t=>{
  const f=await fixture(t),{db,scoped,a,live}=f;
  await intents.prepareMessageIntents(db);
  const domain=intents.createMessageIntents(scoped),p=msg(a,2,2);
  const states=async()=> (await db.query('SELECT state FROM regal_phone_message_intents ORDER BY id')).rows.map(r=>r.state);
  f.armPre(r=>r.code==='reserved');
  const denied=await domain.reserve(p,live);
  assert.deepEqual(await states(),[]);
  assert.deepEqual(denied,{code:'denied'});
  f.reset();
  assert.equal((await domain.reserve(p,live)).code,'reserved');
});
test('durable send before revoked COMMIT must leave reservation pending, not send a message',async t=>{
  const f=await fixture(t),{db,scoped,a,live}=f;
  await intents.prepareMessageIntents(db);
  const domain=intents.createMessageIntents(scoped),p=msg(a,2,2);
  const states=async()=> (await db.query('SELECT state FROM regal_phone_message_intents ORDER BY id')).rows.map(r=>r.state);
  const reserved=await domain.reserve(p,live);assert.equal(reserved.code,'reserved');
  f.armPre(r=>r.code==='persisted');
  assert.deepEqual(await domain.send(reserved.attempt,live),{code:'unknown'});
  assert.deepEqual(await states(),['pending']);
  assert.equal(await messages.readMessageReceipt(db,p),null);
  assert.deepEqual(await domain.send(reserved.attempt,live),{code:'denied'});
});
test('revoked durable release rolls back only its own state; no fabricated receipt or reissue',async t=>{
  const f=await fixture(t),{db,scoped,a,live}=f;
  await contacts.addContact(db,contact(a,2,'0'));
  await intents.prepareMessageIntents(db);
  const domain=intents.createMessageIntents(scoped),p={...msg(a,2,2),source:'contact'};
  const reserved=await domain.reserve(p,live);assert.equal(reserved.code,'reserved');
  await contacts.removeContact(db,contact(a,2,'1'));
  f.armPre(r=>r.code==='released');
  assert.deepEqual(await domain.send(reserved.attempt,live),{code:'unknown'});
  assert.deepEqual((await db.query('SELECT state FROM regal_phone_message_intents')).rows.map(r=>r.state),['pending']);
  assert.equal(await messages.readMessageReceipt(db,p),null);
});
