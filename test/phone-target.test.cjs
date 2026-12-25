'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');const contacts=require('../packages/rp/phone/contacts');
const {sendMessage,prepareMessages}=require('../packages/rp/phone/messages');const {createPhoneLifecycle}=require('../packages/rp/phone/lifecycle');
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');const id=n=>'phone:'+uid(n);
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await prepareMessages(c);const store=new Store(c);
  const a={owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id};
  const d={owner:'david',characterId:(await store.create('david','d','Давид','Кимов')).id};
  for(const [p,n] of [[a,1],[b,2],[d,3]])await issueIdentity(c,{...p,phoneId:id(n)});
  await sendMessage(c,{...b,recipientPhoneId:id(1),operationKey:'message:'+uid(1),text:'hello'});
  const pa={identity:a,generation:{}},pd={identity:d,generation:{}};let now=100;
  const config={db:c,getSelectedIdentity:p=>p.identity,getPlayerGeneration:p=>p.generation,isPhoneAllowed:()=>true,hasPresented:()=>false,resolveContactTarget:()=>id(3),now:()=>now};
  return {c,a,b,d,pa,pd,config,tick:ms=>now+=ms};
}
test('only actual own thread observed row grants selection or add; raw target/resolver denied',async t=>{
  const {c,a,pa,pd,config,tick}=await fixture(t),l=createPhoneLifecycle(config),p=await l.open(pa),other=await l.open(pd);
  assert.deepEqual(await l.select(pa,p.handle,id(3)),{code:'invalid'});
  const thread=await l.openThreads(pa,p.handle);assert.equal(thread.code,'threads');assert.equal(thread.conversations.length,1);
  assert.equal(thread.conversations[0].phoneId,id(2));
  assert.deepEqual(l.targetFromThread(pa,thread.list,thread.snapshot,{}),{code:'denied'});
  const selected=l.targetFromThread(pa,thread.list,thread.snapshot,thread.conversations[0].row);assert.equal(selected.code,'target');
  assert.deepEqual(await l.select(pd,other.handle,selected.target),{code:'denied'});
  thread.conversations[0].phoneId=id(3);
  const book=await l.openContacts(pa,p.handle,selected.target);assert.equal(book.code,'book');assert.ok(book.addProof);
  assert.deepEqual(await l.offerAdd(pa,book.book,book.snapshot,{}),{code:'denied'});
  const offered=await l.offerAdd(pa,book.book,book.snapshot,book.addProof);assert.equal(offered.contact.phoneId,id(2));
  assert.deepEqual(await l.applyContact(pa,book.book,offered.ticket),{code:'added',revision:'1'});
  tick(1000);const current=await l.refreshContacts(pa,book.book);assert.equal(current.addProof,null);
  assert.deepEqual(await contacts.listContacts(c,a),{revision:'1',contacts:[{phoneId:id(2),nickname:'Борис Денисов'}]});
  const target=l.targetFromContact(pa,current.book,current.snapshot,current.contacts[0].row);assert.equal(target.code,'target');
  assert.equal((await l.select(pa,p.handle,target.target)).code,'selected');
});
test('deleted saved relation, replaced scope, expiry and generation revoke target',async t=>{
  const {c,a,pa,config,tick}=await fixture(t),l=createPhoneLifecycle(config),p=await l.open(pa);
  await contacts.addContact(c,{...a,targetPhoneId:id(3),revision:'0'});
  let book=await l.openContacts(pa,p.handle),cap=l.targetFromContact(pa,book.book,book.snapshot,book.contacts[0].row);
  await contacts.removeContact(c,{...a,targetPhoneId:id(3),revision:'1'});
  assert.deepEqual(await l.select(pa,p.handle,cap.target),{code:'unavailable'});
  tick(1000);let th=await l.openThreads(pa,p.handle);cap=l.targetFromThread(pa,th.list,th.snapshot,th.conversations[0].row);
  tick(30000);assert.deepEqual(await l.select(pa,p.handle,cap.target),{code:'denied'});
  th=await l.openThreads(pa,p.handle);cap=l.targetFromThread(pa,th.list,th.snapshot,th.conversations[0].row);pa.generation={};
  assert.deepEqual(await l.select(pa,p.handle,cap.target),{code:'denied'});
});
