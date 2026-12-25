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
async function fromThread(l,p,h){const list=await l.openThreads(p,h);assert.equal(list.code,'threads');const cap=l.targetFromThread(p,list.list,list.snapshot,list.conversations[0].row);assert.equal(cap.code,'target');return cap.target;}
async function choose(l,p,h){return l.select(p,h,await fromThread(l,p,h));}
test('issued owner opens, trusted exact page presentation required, no auto acknowledgement',async t=>{
  const {c,a,b,pa,pb,contexts,alt,config,presented,tick}=await fixture(t);
  let observed;const l=factory()({...config,hasPresented:(p,ticket,proof)=>{observed=proof;return presented.has(ticket);}});
  const first=(await m.sendMessage(c,send(b,1,1))).receipt.id;
  contexts.get(pb).identity=alt;assert.deepEqual(await l.open(pb),{code:'unavailable'});tick(1000);
  const opened=await l.open(pa);assert.equal(opened.code,'opened');
  assert.deepEqual(await l.select(pa,{},{}),{code:'denied'});
  const chosen=await choose(l,pa,opened.handle);assert.equal(chosen.code,'selected');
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
  const one=await l.open(pa),first=await choose(l,pa,one.handle),page=await l.read(pa,first.conversation);
  const draft=l.issueMessage(pa,first.conversation,'old');assert.equal(draft.code,'issued');
  assert.equal(l.close(pa,one.handle),true);tick(1000);
  const two=await l.open(pa),second=await choose(l,pa,two.handle);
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
  l=factory()({...config,db});phone=await l.open(pa);let selected=await choose(l,pa,phone.handle);
  revokeRead=true;assert.deepEqual(await l.read(pa,selected.conversation),{code:'denied'});tick(1000);
  phone=await l.open(pa);selected=await choose(l,pa,phone.handle);let page=await l.read(pa,selected.conversation);presented.add(page.ticket);
  revokeWrite=true;assert.deepEqual(await l.acknowledgePresented(pa,selected.conversation,page.ticket),{code:'denied'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);contexts.get(pa).allowed=true;revokeWrite=false;tick(1000);
  phone=await l.open(pa);selected=await choose(l,pa,phone.handle);page=await l.read(pa,selected.conversation);presented.add(page.ticket);
  loseCommit=true;assert.deepEqual(await l.acknowledgePresented(pa,selected.conversation,page.ticket),{code:'unknown'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,0);
  assert.deepEqual(await l.recoverView(pa,selected.conversation,page.ticket),{code:'denied'});
});

test('superseded pending selection cannot revive after newer selection request',async t=>{
  const {c,b,pa,config,tick}=await fixture(t);await m.sendMessage(c,send(b,1,1));let release,entered,block=false;
  const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
  const db={tx:c.tx,query:async(...args)=>{const out=await c.query(...args);if(block){entered();await gate;}return out;}};
  const l=factory()({...config,db});const phone=await l.open(pa);const target=await fromThread(l,pa,phone.handle);block=true;
  const pending=l.select(pa,phone.handle,target);await started;
  assert.deepEqual(await l.openThreads(pa,phone.handle),{code:'busy'});
  block=false;release();assert.deepEqual(await pending,{code:'denied'});
  tick(1000);assert.equal((await choose(l,pa,phone.handle)).code,'selected');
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

test('Messages A preview proves unread for matching latest row only and never marks seen',async t=>{
 const {c,a,b,pa,config,tick}=await fixture(t),l=factory()(config);
 const id1=(await m.sendMessage(c,send(b,1,1))).receipt.id;
 const opened=await l.open(pa);let page=await l.openMessageThreads(pa,opened.handle);
 assert.equal(page.code,'threads');assert.equal(page.conversations[0].unread,true);assert.equal(page.conversations[0].message.id,id1);
 assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);
 tick(1000);
 const marked=await r.markSeenAt(c,{...a,peerPhoneId:id(2),messageId:id1},()=>true);assert.ok(['advanced','unchanged'].includes(marked.code));
 page=await l.openMessageThreads(pa,opened.handle);assert.equal(page.conversations[0].unread,false);
});

test('private compose and receipt recovery through actual PGlite lifecycle, exact Cyrillic LF and no read ACK',async t=>{
 const {c,a,b,pa,contexts,config,tick}=await fixture(t);await m.sendMessage(c,send(b,1,1));
 let lose=false;const db={query:c.query,tx:async f=>{const out=await c.tx(f);if(lose){lose=false;throw Error('lost response after commit');}return out;}};
 const host=factory()({...config,db}),events=[];const v=require('../packages/rp/phone/garage-presenter').createGaragePresenter({host,player:pa,current:()=>contexts.get(pa).allowed,now:config.now,emit:(...args)=>events.push(args)});
 await v.start();const gen=events[0][1],state=()=>events.filter(e=>e[0]==='state').at(-1)[2],act=(name,...args)=>v.action(gen,state().seq,name,...args);
 await act('unlock');await act('messages');assert.equal(await act('composeFromThread',0),false);await v.composeFromThread(gen,state().seq,0);assert.equal(state().kind,'compose');assert.equal(state().nickname,'Борис Денисов');
 const text='Привет, мир!\n'+'Ж'.repeat(1000);assert.equal(m.isMessageText(text),true);assert.equal(await act('sendMessage',text+'Ж'.repeat(30)),false);
 lose=true;await act('sendMessage',text);assert.equal(state().kind,'dialogueUnknown');assert.equal((await m.listHistory(c,b,id(1))).messages[0].text,text);assert.equal(await act('sendMessage',text),false);
 await act('recoverMessage');assert.equal(state().kind,'dialogue');assert.equal(state().messages[0].text,text);assert.equal(state().messages[0].direction,'outgoing');assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===text).length,1);assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);
 tick(1000);await act('sendMessage','Ещё одно');assert.equal(state().messages[0].text,'Ещё одно');assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text==='Ещё одно').length,1);
 contexts.get(pa).allowed=false;assert.equal(v.pulse(),false);assert.equal(events.at(-1)[0],'hide');
});
