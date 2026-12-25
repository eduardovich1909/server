'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const m=require('../packages/rp/phone/messages'),r=require('../packages/rp/phone/message-read');
const factory=()=>require('../packages/rp/phone/conversation-view').createConversationView;
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uid(n);
const send=(p,n,k)=>({...p,recipientPhoneId:id(n),operationKey:'message:'+uid(k),text:'Test'});
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await r.prepareMessageReads(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
  const pa={},pb={},contexts=new Map([[pa,{identity:a,scenario:{peerPhoneId:id(2)}}],[pb,{identity:b,scenario:{peerPhoneId:id(1)}}]]);
  let now=100;const config={db:c,getSelectedIdentity:p=>contexts.get(p)?.identity,getScenario:p=>contexts.get(p)?.scenario,now:()=>now};
  return {c,a,b,pa,pb,contexts,config,tick:ms=>now+=ms};
}
test('view ID only, no auto ack, exact frozen page and new arrival remains unread',async t=>{
  const {c,a,b,pa,pb,config,tick}=await fixture(t),v=factory()(config);
  const incoming=(await m.sendMessage(c,send(b,1,1))).receipt.id;
  await m.sendMessage(c,send(a,2,2));
  const page=await v.open(pa,id(2));assert.equal(page.code,'view');assert.equal(page.messages.length,2);
  assert.deepEqual(await r.readUnread(c,a,id(2)),{seenThrough:null,unreadCount:1,unreadOverflow:false});
  assert.deepEqual(await v.acknowledge(pb,page.viewId),{code:'denied'});
  assert.deepEqual(await v.acknowledge(pa,page.viewId,incoming),{code:'invalid'});
  await m.sendMessage(c,send(b,1,3));
  page.messages.push({id:'999999',direction:'incoming'}); // returned DTO cannot change private evidence
  assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'advanced',seenThrough:incoming});
  assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'unknown'});
  assert.deepEqual(await r.readUnread(c,a,id(2)),{seenThrough:incoming,unreadCount:1,unreadOverflow:false});
  assert.equal((await v.recover(pa,page.viewId)).code,'settled');
  tick(1000);assert.deepEqual(await v.open(pa,id(1)),{code:'denied'});
});
test('newest page alone cannot mark older incoming; exact server cursor and older contiguous page',async t=>{
  const {c,a,b,pa,config,tick}=await fixture(t),v=factory()(config);
  let first;for(let n=1;n<=26;n++){const x=await m.sendMessage(c,send(b,1,n));if(n===1)first=x.receipt.id;}
  const latest=await v.open(pa,id(2));assert.equal(latest.messages.length,25);assert.equal(latest.hasOlder,true);
  assert.deepEqual(await v.acknowledge(pa,latest.viewId),{code:'gap'});
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,26);
  assert.deepEqual(await v.older(pa,latest.viewId,'1'),{code:'invalid'});
  tick(1000);const older=await v.older(pa,latest.viewId);assert.equal(older.messages.length,1);assert.equal(older.messages[0].id,first);
  assert.deepEqual(await v.acknowledge(pa,older.viewId),{code:'advanced',seenThrough:first});
  tick(1000);const again=await v.open(pa,id(2));assert.equal((await v.acknowledge(pa,again.viewId)).code,'advanced');
  assert.equal((await r.readUnread(c,a,id(2))).unreadCount,0);
});
test('revoke during DB read or write; unknown COMMIT recovered without mutation',async t=>{
  const {c,a,b,pa,contexts,config,tick}=await fixture(t);
  await m.sendMessage(c,send(b,1,1));let readRevoke=false,writeRevoke=false,loseCommit=false;
  const db={query:async(...args)=>{const out=await c.query(...args);if(readRevoke)contexts.get(pa).scenario={peerPhoneId:id(2)};return out;},tx:async f=>{
    const out=await c.tx(tx=>f({query:async(...args)=>{const result=await tx.query(...args);if(writeRevoke&&args[0].startsWith('INSERT INTO regal_phone_message_reads'))contexts.get(pa).scenario={peerPhoneId:id(2)};return result;}}));
    if(loseCommit)throw Error('lost commit response');return out;
  }};
  const v=factory()({...config,db});readRevoke=true;
  assert.deepEqual(await v.open(pa,id(2)),{code:'denied'});readRevoke=false;tick(1000);
  let page=await v.open(pa,id(2));writeRevoke=true;
  assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'denied'});assert.equal((await r.readUnread(c,a,id(2))).unreadCount,1);
  writeRevoke=false;tick(1000);page=await v.open(pa,id(2));loseCommit=true;
  assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'unknown'});
  assert.equal((await v.recover(pa,page.viewId)).code,'settled');
  contexts.get(pa).identity={...a};assert.deepEqual(await v.recover(pa,page.viewId),{code:'denied'});
});

test('own outgoing-only view, expiry, invalidation and rate',async t=>{
  const {c,a,pa,config,tick}=await fixture(t),v=factory()(config);
  await m.sendMessage(c,send(a,2,1));const page=await v.open(pa,id(2));
  assert.deepEqual(page.unread,{seenThrough:null,unreadCount:0,unreadOverflow:false});
  assert.deepEqual(await v.open(pa,id(2)),{code:'rate'});
  assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'no-incoming'});
  assert.deepEqual(await v.older(pa,page.viewId),{code:'end'});
  tick(30000);assert.deepEqual(await v.acknowledge(pa,page.viewId),{code:'denied'});
  const next=await v.open(pa,id(2));v.invalidate(pa);assert.deepEqual(await v.recover(pa,next.viewId),{code:'denied'});
});
test('global read bound and owner cooldown survive reconnect',async()=>{
  let now=100,release;const gate=new Promise(r=>release=r);
  const db={query:async()=>{await gate;return {rows:[]};},tx:()=>{throw Error('no mutation expected');}};
  const v=factory()({db,getSelectedIdentity:p=>p.identity,getScenario:p=>p.scenario,now:()=>now});
  const players=Array.from({length:5},(_,i)=>({identity:{owner:'fixture'+i,characterId:String(i+1)},scenario:{peerPhoneId:id(2)}}));
  const calls=players.slice(0,4).map(p=>v.open(p,id(2)));
  assert.deepEqual(await v.open(players[4],id(2)),{code:'busy'});
  const other={identity:{...players[0].identity},scenario:{peerPhoneId:id(2)}};
  assert.deepEqual(await v.open(other,id(2)),{code:'busy'});
  release();assert.deepEqual((await Promise.all(calls)).map(r=>r.code),Array(4).fill('unavailable'));
  assert.deepEqual(await v.open(other,id(2)),{code:'rate'});
  now+=1000;assert.deepEqual(await v.open(other,id(2)),{code:'unavailable'});
});
