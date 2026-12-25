'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const contacts=require('../packages/rp/phone/contacts');
const {createPhoneLifecycle}=require('../packages/rp/phone/lifecycle');
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await contacts.prepareContacts(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  for(const [p,n] of [[a,1],[b,2],[alt,3]])await issueIdentity(c,{...p,phoneId:id(n)});
  const player={},other={},generation={},contexts=new Map([[player,{identity:a,generation,allowed:true}],[other,{identity:b,generation:{},allowed:true}]]);
  let now=100;const targets=new WeakMap();
  const config={db:c,getSelectedIdentity:p=>contexts.get(p)?.identity,getPlayerGeneration:p=>contexts.get(p)?.generation,isPhoneAllowed:p=>contexts.get(p)?.allowed===true,hasPresented:()=>false,
    resolveContactTarget:(p,proof,identity,gen)=>{const v=targets.get(proof);return v&&p===player&&identity===a&&gen===generation?v:null;},now:()=>now};
  const target=n=>{const proof={};targets.set(proof,id(n));return proof;};
  return {c,a,b,alt,player,other,contexts,config,target,tick:ms=>now+=ms};
}
test('contact snapshot capability, exact trusted add and observed row remove, one-shot CAS',async t=>{
  const {c,a,player,other,config,target,tick}=await fixture(t),l=createPhoneLifecycle(config);
  const p=await l.open(player),book=await l.openContacts(player,p.handle);assert.equal(book.code,'book');assert.equal(book.revision,'0');
  assert.deepEqual(await l.offerAdd(player,book.book,book.snapshot,id(2)),{code:'invalid'});
  assert.deepEqual(await l.offerAdd(player,book.book,book.snapshot,{}),{code:'denied'});
  const add=await l.offerAdd(player,book.book,book.snapshot,target(2));assert.equal(add.code,'offered');
  assert.deepEqual(await l.applyContact(other,book.book,add.ticket),{code:'denied'});
  assert.deepEqual(await l.applyContact(player,book.book,add.ticket,{targetPhoneId:id(3)}),{code:'invalid'});
  assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'added',revision:'1'});
  assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'unknown'});
  tick(1000);const refreshed=await l.refreshContacts(player,book.book);assert.equal(refreshed.revision,'1');
  assert.equal(refreshed.contacts[0].nickname,'Борис Денисов');
  assert.deepEqual(l.offerRemove(player,book.book,refreshed.snapshot,{}),{code:'denied'});
  const remove=l.offerRemove(player,book.book,refreshed.snapshot,refreshed.contacts[0].row);assert.equal(remove.code,'offered');
  refreshed.contacts[0].phoneId=id(3);
  assert.deepEqual(await l.applyContact(player,book.book,remove.ticket),{code:'removed',revision:'2'});
  assert.deepEqual(await contacts.listContacts(c,a),{revision:'2',contacts:[]});
});
test('stale CAS, mode switch and old closure do not mutate new scope',async t=>{
  const {c,a,player,config,target,tick}=await fixture(t),l=createPhoneLifecycle(config);
  const p=await l.open(player),book=await l.openContacts(player,p.handle);
  const add=await l.offerAdd(player,book.book,book.snapshot,target(2));
  await contacts.addContact(c,{...a,targetPhoneId:id(3),revision:'0'});
  assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'stale'});
  tick(1000);const refreshed=await l.refreshContacts(player,book.book);
  const remove=l.offerRemove(player,book.book,refreshed.snapshot,refreshed.contacts[0].row);
  const convo=await l.select(player,p.handle,id(2));assert.equal(convo.code,'selected');
  assert.equal(l.leaveContacts(player,book.book),false);
  assert.deepEqual(await l.applyContact(player,book.book,remove.ticket),{code:'denied'});
  tick(1000);const second=await l.openContacts(player,p.handle);assert.equal(second.code,'book');
  assert.deepEqual(await l.read(player,convo.conversation),{code:'denied'});
  assert.equal(l.leaveContacts(player,book.book),false);
  assert.equal(second.contacts.length,1);
});
test('revoke during SQL rolls back entire mutation; unknown COMMIT refresh only',async t=>{
  const {c,a,player,config,contexts,target,tick}=await fixture(t);let revoke=false,lose=false;
  const db={query:c.query,tx:async fn=>{const out=await c.tx(tx=>fn({query:async(...args)=>{
    const result=await tx.query(...args);if(revoke&&args[0].startsWith('INSERT INTO regal_phone_contacts'))contexts.get(player).allowed=false;return result;
  }}));if(lose)throw Error('lost commit');return out;}};
  const l=createPhoneLifecycle({...config,db});let p=await l.open(player),book=await l.openContacts(player,p.handle),add=await l.offerAdd(player,book.book,book.snapshot,target(2));
  revoke=true;assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'denied'});
  assert.deepEqual(await contacts.listContacts(c,a),{revision:'0',contacts:[]});
  contexts.get(player).allowed=true;revoke=false;tick(1000);
  p=await l.open(player);book=await l.openContacts(player,p.handle);add=await l.offerAdd(player,book.book,book.snapshot,target(2));
  lose=true;assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'unknown'});
  assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'unknown'});
  tick(1000);const refreshed=await l.refreshContacts(player,book.book);
  assert.equal(refreshed.code,'book');assert.equal(refreshed.revision,'1');assert.equal(refreshed.contacts.length,1);
});

test('untrusted target resolver unavailable or revoked, expiry and close during read',async t=>{
  const {c,a,player,config,target,tick}=await fixture(t);let allowed=true,block=false,l,p;
  const db={tx:c.tx,query:async(...args)=>{const result=await c.query(...args);if(block)l.close(player,p.handle);return result;}};
  l=createPhoneLifecycle({...config,db,resolveContactTarget:(...args)=>allowed?config.resolveContactTarget(...args):null});
  p=await l.open(player);let book=await l.openContacts(player,p.handle),add=await l.offerAdd(player,book.book,book.snapshot,target(2));
  allowed=false;assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'denied'});
  allowed=true;tick(30000);assert.deepEqual(await l.applyContact(player,book.book,add.ticket),{code:'denied'});
  book=await l.refreshContacts(player,book.book);assert.equal(book.code,'book');
  tick(1000);block=true;assert.deepEqual(await l.refreshContacts(player,book.book),{code:'denied'});
  assert.deepEqual(await contacts.listContacts(c,a),{revision:'0',contacts:[]});
});
