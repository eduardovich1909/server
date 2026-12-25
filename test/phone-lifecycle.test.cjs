'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const m=require('../packages/rp/phone/messages'),r=require('../packages/rp/phone/message-read');
const factory=()=>require('../packages/rp/phone/lifecycle').createPhoneLifecycle;
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uid(n);
const send=(p,n,k)=>({...p,recipientPhoneId:id(n),operationKey:'message:'+uid(k),text:'Test'});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await r.prepareMessageReads(c);const s=new Store(c);
  const a=Object.freeze({owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id});
  const b=Object.freeze({owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id});
  const alt=Object.freeze({owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id});
  await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
  const pa={},pb={},contexts=new Map([[pa,{identity:a,generation:{},allowed:true}],[pb,{identity:b,generation:{},allowed:true}]]);
  let now=100;const presented=new WeakSet();
  const config={db:c,getSelectedIdentity:p=>contexts.get(p)?.identity,getPlayerGeneration:p=>contexts.get(p)?.generation,
    isPhoneAllowed:p=>contexts.get(p)?.allowed===true,hasPresented:(p,proof)=>presented.has(proof),now:()=>now};
  return {c,a,b,alt,pa,pb,contexts,config,presented,tick:ms=>now+=ms};
}
test('issued owner opens, trusted exact page presentation required, no auto acknowledgement',async t=>{
  const {c,a,b,pa,pb,contexts,alt,config,presented,tick}=await fixture(t);
  let observed;const l=factory()({...config,hasPresented:(p,ticket,proof)=>{observed=proof;return presented.has(ticket);}});
  const first=(await m.sendMessage(c,send(b,1,1))).receipt.id;
  contexts.get(pb).identity=alt;assert.deepEqual(await l.open(pb),{code:'unavailable'});tick(1000);
  const opened=await l.open(pa);assert.equal(opened.code,'opened');
  assert.deepEqual(await l.select(pa,{},id(2)),{code:'denied'});
  const chosen=await l.select(pa,opened.handle,id(2));assert.equal(chosen.code,'selected');
  const page=await l.read(pa,chosen.conversation);assert.equal(page.code,'view');assert.equal(page.messages[0].id,first);
  assert.equal('viewId' in page,false);
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);
  assert.deepEqual(await l.acknowledgePresented(pa,chosen.conversation,{}),{code:'denied'});
  assert.deepEqual(await l.acknowledgePresented(pa,chosen.conversation,page.ticket),{code:'denied'});
  presented.add(page.ticket);page.messages[0].id='999';
  assert.deepEqual(await l.acknowledgePresented(pa,chosen.conversation,page.ticket),{code:'advanced',seenThrough:first});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,0);
  assert.equal(observed.messages[0].id,first);assert.ok(Object.isFrozen(observed.messages[0]));
  assert.deepEqual(await l.acknowledgePresented(pa,chosen.conversation,page.ticket),{code:'unknown'});
});
test('exact close/switch handles, stale tickets and intent cannot affect replacement',async t=>{
  const {c,a,b,pa,contexts,config,presented,tick}=await fixture(t),l=factory()(config);
  await m.sendMessage(c,send(b,1,1));
  const one=await l.open(pa),first=await l.select(pa,one.handle,id(2)),page=await l.read(pa,first.conversation);
  const draft=l.issueMessage(pa,first.conversation,'old');assert.equal(draft.code,'issued');
  assert.equal(l.close(pa,one.handle),true);tick(1000);
  const two=await l.open(pa),second=await l.select(pa,two.handle,id(2));
  assert.equal(l.close(pa,one.handle),false);assert.equal(l.leave(pa,first.conversation),false);
  presented.add(page.ticket);assert.deepEqual(await l.acknowledgePresented(pa,first.conversation,page.ticket),{code:'denied'});
  assert.deepEqual(await l.sendMessage(pa,second.conversation,draft.operationKey),{code:'denied'});
  const fresh=l.issueMessage(pa,second.conversation,'new');assert.equal(fresh.code,'issued');
  assert.equal((await l.sendMessage(pa,second.conversation,fresh.operationKey)).code,'persisted');
  assert.equal((await l.recoverMessage(pa,second.conversation,fresh.operationKey,'new')).code,'settled');
  contexts.get(pa).generation={};assert.deepEqual(await l.read(pa,second.conversation),{code:'denied'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);
});
test('close or live generation revocation during awaited read/write, unknown COMMIT never leaks',async t=>{
  const {c,a,b,pa,contexts,config,presented,tick}=await fixture(t);
  await m.sendMessage(c,send(b,1,1));let l,phone,revokeRead=false,revokeWrite=false,loseCommit=false;
  const db={query:async(...args)=>{const out=await c.query(...args);if(revokeRead){revokeRead=false;l.close(pa,phone.handle);}return out;},tx:async f=>{
    const out=await c.tx(tx=>f({query:async(...args)=>{const result=await tx.query(...args);if(revokeWrite&&args[0].startsWith('INSERT INTO regal_phone_message_reads'))contexts.get(pa).allowed=false;return result;}}));
    if(loseCommit){contexts.get(pa).generation={};}return out;
  }};
  l=factory()({...config,db});phone=await l.open(pa);let selected=await l.select(pa,phone.handle,id(2));
  revokeRead=true;assert.deepEqual(await l.read(pa,selected.conversation),{code:'denied'});tick(1000);
  phone=await l.open(pa);selected=await l.select(pa,phone.handle,id(2));let page=await l.read(pa,selected.conversation);presented.add(page.ticket);
  revokeWrite=true;assert.deepEqual(await l.acknowledgePresented(pa,selected.conversation,page.ticket),{code:'denied'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);contexts.get(pa).allowed=true;revokeWrite=false;tick(1000);
  phone=await l.open(pa);selected=await l.select(pa,phone.handle,id(2));page=await l.read(pa,selected.conversation);presented.add(page.ticket);
  loseCommit=true;assert.deepEqual(await l.acknowledgePresented(pa,selected.conversation,page.ticket),{code:'unknown'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,0);
  assert.deepEqual(await l.recoverView(pa,selected.conversation,page.ticket),{code:'denied'});
});

test('superseded pending selection cannot revive after newer selection request',async t=>{
  const {c,pa,config,tick}=await fixture(t);let release,entered,block=false;
  const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
  const db={tx:c.tx,query:async(...args)=>{const out=await c.query(...args);if(block){entered();await gate;}return out;}};
  const l=factory()({...config,db});const phone=await l.open(pa);block=true;
  const pending=l.select(pa,phone.handle,id(2));await started;
  assert.deepEqual(await l.select(pa,phone.handle,id(1)),{code:'busy'});
  block=false;release();assert.deepEqual(await pending,{code:'denied'});
  tick(1000);assert.equal((await l.select(pa,phone.handle,id(2))).code,'selected');
});

test('global pending and same owner bound include open, no stale opening after native revoke',async()=>{
  let release;const gate=new Promise(r=>release=r);
  const db={query:async()=>{await gate;return {rows:[{phoneId:id(1)}]};},tx:()=>{throw Error('no write expected');}};
  const players=Array.from({length:5},(_,i)=>({identity:{owner:'fixture'+i,characterId:String(i+1)},generation:{},allowed:true}));
  const l=factory()({db,getSelectedIdentity:p=>p.identity,getPlayerGeneration:p=>p.generation,isPhoneAllowed:p=>p.allowed,hasPresented:()=>false,now:()=>100});
  const pending=players.slice(0,4).map(p=>l.open(p));
  assert.deepEqual(await l.open(players[4]),{code:'busy'});
  assert.deepEqual(await l.open({...players[0],generation:{}}),{code:'busy'});
  players[0].allowed=false;release();const results=await Promise.all(pending);
  assert.deepEqual(results.map(x=>x.code),['denied','opened','opened','opened']);
});
