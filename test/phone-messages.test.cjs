'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity,preparePhone}=require('../packages/rp/phone/identity');
const msg=()=>require('../packages/rp/phone/messages');
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uid(n),key=n=>'message:'+uid(n);
const send=(p,n,k,text='Привет!')=>({...p,recipientPhoneId:id(n),operationKey:key(k),text});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await preparePhone(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
  return {c,a,b,alt};
}
test('explicit migration, canonical payload, private sender and recipient',async t=>{
  const {c,a,b,alt}=await fixture(t),m=msg();
  await assert.rejects(m.listConversations(c,a));await m.prepareMessages(c);await m.prepareMessages(c);
  assert.deepEqual(await m.listConversations(c,a),{conversations:[],nextCursor:null});
  assert.equal(await m.listConversations(c,alt),null);
  assert.equal(await m.listHistory(c,{...a,owner:'bob'},id(2)),null);
  for(const p of [send(a,1,1),send(a,3,1),send({...a,owner:'bob'},2,1),send(alt,2,1)])assert.deepEqual(await m.sendMessage(c,p),{code:'unavailable'});
  for(const text of ['', ' \n ', 'a\0b','a\rb','a\tb','\ud800','e\u0301','😀'.repeat(513)])assert.deepEqual(await m.sendMessage(c,send(a,2,1,text)),{code:'invalid'});
  assert.deepEqual(await m.sendMessage(c,{...send(a,2,1),operationKey:key(1)+'\n'}),{code:'invalid'});
  const input=send(a,2,1,'  Привет\n😀  '),first=await m.sendMessage(c,input);
  assert.equal(first.code,'persisted');assert.match(first.receipt.id,/^[1-9][0-9]*$/);assert.match(first.receipt.timestamp,/Z$/);
  assert.deepEqual(await m.sendMessage(c,input),{code:'replayed',receipt:first.receipt});
  assert.deepEqual(await m.sendMessage(c,{...input,text:'Другой'}),{code:'conflict'});
  assert.deepEqual(await m.sendMessage(c,send(b,1,1)),{code:'conflict'});
  await issueIdentity(c,{...alt,phoneId:id(3)});
  assert.deepEqual(await m.sendMessage(c,send(a,3,1,input.text)),{code:'conflict'});
  assert.deepEqual(await m.listHistory(c,alt,id(1)),{messages:[],nextCursor:null});
  assert.deepEqual(await m.listHistory(c,a,id(2)),{messages:[{...first.receipt,direction:'outgoing',text:input.text}],nextCursor:null});
  assert.deepEqual(await m.listHistory(c,b,id(1)),{messages:[{...first.receipt,direction:'incoming',text:input.text}],nextCursor:null});
  assert.deepEqual(await m.listHistory(c,a,id(99)),{messages:[],nextCursor:null});
  assert.equal(await m.listHistory(c,a,id(1)),null);
});
test('bounded history and conversation list, stable message cursor and live nickname',async t=>{
  const {c,a,b,alt}=await fixture(t),m=msg();await m.prepareMessages(c);await issueIdentity(c,{...alt,phoneId:id(3)});
  for(let i=1;i<=27;i++)assert.equal((await m.sendMessage(c,i%2?send(a,2,i,String(i)):send(b,1,i,String(i)))).code,'persisted');
  await m.sendMessage(c,send(a,3,28,'другое'));
  const latest=await m.listHistory(c,a,id(2));
  assert.equal(latest.messages.length,25);assert.equal(latest.messages[0].text,'27');
  assert.equal(latest.messages[24].text,'3');
  await m.sendMessage(c,send(b,1,29,'новое'));
  const older=await m.listHistory(c,a,id(2),latest.nextCursor);
  assert.deepEqual(older.messages.map(r=>r.text),['2','1']);assert.equal(older.nextCursor,null);
  const conversations=await m.listConversations(c,a);
  assert.deepEqual(conversations.conversations.map(r=>[r.phoneId,r.nickname,r.message.text,r.message.direction]),[[id(2),'Борис Денисов','новое','incoming'],[id(3),'Лена Зорина','другое','outgoing']]);
  await c.query('UPDATE regal_characters SET first_name=$2 WHERE id=$1',[b.characterId,'Игорь']);
  assert.equal((await m.listConversations(c,a)).conversations[0].nickname,'Игорь Денисов');
  assert.equal(await m.listHistory(c,a,id(2),'01'),null);
  assert.equal(await m.listConversations(c,a,'9223372036854775808'),null);
  const rollback={tx:f=>c.tx(async tx=>{await f(tx);throw Error('fixture rollback');})};
  await assert.rejects(m.sendMessage(rollback,send(a,2,30)),/fixture rollback/);
  assert.deepEqual(await m.listConversations(c,a),{...conversations,conversations:[{...conversations.conversations[0],nickname:'Игорь Денисов'},conversations.conversations[1]]});
});

test('conversation page is bounded and each peer appears once',async t=>{
  const {c,a}=await fixture(t),m=msg();await m.prepareMessages(c);
  for(let n=3;n<=27;n++){
    const owner='fixture'+n;
    await c.query('INSERT INTO regal_character_owners(owner_id) VALUES($1)',[owner]);
    const row=(await c.query("INSERT INTO regal_characters(owner_id,slot,first_name,last_name,name_key,create_request) VALUES($1,1,'Test','Fixture',$1,'seed') RETURNING id",[owner])).rows[0];
    await c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[row.id,id(n)]);
  }
  for(let n=2;n<=27;n++)assert.equal((await m.sendMessage(c,send(a,n,n))).code,'persisted');
  const head=await m.listConversations(c,a),tail=await m.listConversations(c,a,head.nextCursor);
  assert.equal(head.conversations.length,25);assert.equal(tail.conversations.length,1);
  assert.equal(tail.nextCursor,null);assert.equal(tail.conversations[0].phoneId,id(2));
  assert.equal(new Set([...head.conversations,...tail.conversations].map(r=>r.phoneId)).size,26);
  await m.sendMessage(c,send(a,2,30));
  assert.equal((await m.listConversations(c,a)).conversations[0].phoneId,id(2));
  assert.deepEqual(await m.listConversations(c,a,head.nextCursor),{conversations:[],nextCursor:null});
});
