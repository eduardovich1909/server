'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const m=require('../packages/rp/phone/messages');
const reads=()=>require('../packages/rp/phone/message-read');
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uid(n);
const send=(p,n,k)=>({...p,recipientPhoneId:id(n),operationKey:'message:'+uid(k),text:'Test'});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await m.prepareMessages(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  for(const [p,n] of [[a,1],[b,2],[alt,3]])await issueIdentity(c,{...p,phoneId:id(n)});
  return {c,a,b,alt};
}
const input=(p,n,messageId)=>({...p,peerPhoneId:id(n),messageId});
const state=(seenThrough,unreadCount,unreadOverflow=false)=>({seenThrough,unreadCount,unreadOverflow});
test('migration explicit, only incoming actual pair permits monotonic seen marker',async t=>{
  const {c,a,b,alt}=await fixture(t),r=reads();
  const a1=(await m.sendMessage(c,send(b,1,1))).receipt.id;
  const outgoing=(await m.sendMessage(c,send(a,2,2))).receipt.id;
  const a2=(await m.sendMessage(c,send(b,1,3))).receipt.id;
  const foreign=(await m.sendMessage(c,send(b,3,4))).receipt.id;
  await assert.rejects(r.readUnread(c,a,id(2)));await r.prepareMessageReads(c);await r.prepareMessageReads(c);
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(null,2));
  assert.deepEqual(await r.readUnread(c,b,id(1)),state(null,1));
  assert.equal(await r.readUnread(c,{...a,owner:'bob'},id(2)),null);
  assert.equal(await r.readUnread(c,alt,id(1)),null);
  for(const p of [input(a,2,outgoing),input(a,2,foreign),input(a,2,'99999'),input(a,1,a1),input({...a,owner:'bob'},2,a1),input(alt,2,a1)])assert.deepEqual(await r.markSeenAt(c,p,()=>true),{code:'unavailable'});
  assert.deepEqual(await r.markSeenAt(c,input(a,2,'01'),()=>true),{code:'invalid'});
  assert.deepEqual(await r.markSeenAt(c,input(a,2,a1)),{code:'invalid'});
  assert.deepEqual(await r.markSeenAt(c,input(a,2,a1),()=>true),{code:'advanced',seenThrough:a1});
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(a1,1));
  assert.deepEqual(await r.markSeenAt(c,input(a,2,a2),()=>true),{code:'advanced',seenThrough:a2});
  assert.deepEqual(await r.markSeenAt(c,input(a,2,a1),()=>true),{code:'unchanged',seenThrough:a2});
  assert.deepEqual(await r.markSeenAt(c,input(a,2,a2),()=>true),{code:'unchanged',seenThrough:a2});
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(a2,0));
  assert.deepEqual(await r.readUnread(c,b,id(1)),state(null,1));
  await m.sendMessage(c,send(b,1,5));assert.deepEqual(await r.readUnread(c,a,id(2)),state(a2,1));
  await assert.rejects(c.query('UPDATE regal_phone_message_reads SET seen_message_id=$1 WHERE own_phone_id=$2',[outgoing,id(1)]));
});
test('guard rollback and lost commit recovery; unread list scoped and ordered',async t=>{
  const {c,a,b,alt}=await fixture(t),r=reads();await r.prepareMessageReads(c);
  const first=(await m.sendMessage(c,send(b,1,1))).receipt.id;
  const second=(await m.sendMessage(c,send(alt,1,2))).receipt.id;
  let live=true;
  const guarded={tx:f=>c.tx(tx=>f({query:async(...args)=>{const out=await tx.query(...args);if(args[0].startsWith('INSERT INTO regal_phone_message_reads'))live=false;return out;}}))};
  assert.deepEqual(await r.markSeenAt(guarded,input(a,2,first),()=>live),{code:'denied'});
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(null,1));live=true;
  const lost={tx:async f=>{const result=await c.tx(f);live=false;return result;}};
  assert.deepEqual(await r.markSeenAt(lost,input(a,2,first),()=>live),{code:'unknown'});
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(first,0));
  const latest=await r.listUnreadConversations(c,a);
  assert.deepEqual(latest,{conversations:[{phoneId:id(3),nickname:'Лена Зорина',lastMessageId:second,...state(null,1)},{phoneId:id(2),nickname:'Борис Денисов',lastMessageId:first,...state(first,0)}],nextCursor:null});
  assert.equal(await r.listUnreadConversations(c,{...a,owner:'bob'}),null);
  assert.deepEqual((await r.listUnreadConversations(c,b)).conversations[0],{phoneId:id(1),nickname:'Анна Зорина',lastMessageId:first,...state(null,0)});
});
test('bounded count saturates with overflow, keyset list limits 25',async t=>{
  const {c,a,b}=await fixture(t),r=reads();await r.prepareMessageReads(c);
  let first,last;
  for(let n=1;n<=101;n++){const receipt=(await m.sendMessage(c,send(b,1,n))).receipt;if(n===1)first=receipt.id;last=receipt.id;}
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(null,100,true));
  assert.deepEqual(await r.markSeenAt(c,input(a,2,first),()=>true),{code:'advanced',seenThrough:first});
  assert.deepEqual(await r.readUnread(c,a,id(2)),state(first,100));
  for(let n=4;n<=28;n++){
    const owner='fixture'+n;await c.query('INSERT INTO regal_character_owners(owner_id) VALUES($1)',[owner]);
    const row=(await c.query("INSERT INTO regal_characters(owner_id,slot,first_name,last_name,name_key,create_request) VALUES($1,1,'Test','Fixture',$1,'seed') RETURNING id",[owner])).rows[0];
    await c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[row.id,id(n)]);
    await m.sendMessage(c,send(a,n,100+n));
  }
  const head=await r.listUnreadConversations(c,a),tail=await r.listUnreadConversations(c,a,head.nextCursor);
  assert.equal(head.conversations.length,25);assert.equal(tail.nextCursor,null);
  assert.deepEqual(tail.conversations,[{phoneId:id(2),nickname:'Борис Денисов',lastMessageId:last,...state(first,100)}]);
});
