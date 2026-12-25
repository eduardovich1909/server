'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const url=process.env.REGAL_DISPOSABLE_MESSAGES_PG_URL,conf={bind:'127.0.0.1',announce:false};
const uid=n=>'12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const id=n=>'phone:'+uid(n),key=n=>'message:'+uid(n);
const send=(p,n,k,text='Привет')=>({...p,recipientPhoneId:id(n),operationKey:key(k),text});
test('real PostgreSQL: message exact replay, reciprocal and disjoint-key races, reconnect privacy',{skip:!url},async()=>{
  const m=require('../packages/rp/phone/messages'),{issueIdentity}=require('../packages/rp/phone/identity');
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);let a,b,alt,d,first;
  try{
    const [s,t]=await Promise.all([x.store(),y.store()]),c=s.connection,e=t.connection;
    await Promise.all([m.prepareMessages(c),m.prepareMessages(e)]);
    a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
    b={owner:'bob',characterId:(await t.create('bob','b','Борис','Денисов')).id};
    alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
    d={owner:'david',characterId:(await t.create('david','d','Давид','Кимов')).id};
    for(const [p,n] of [[a,1],[b,2],[alt,3],[d,4]])await issueIdentity(c,{...p,phoneId:id(n)});
    const duplicate=await Promise.all([m.sendMessage(c,send(a,2,1)),m.sendMessage(e,send(a,2,1))]);
    assert.deepEqual(duplicate.map(r=>r.code).sort(),['persisted','replayed']);first=duplicate[0].receipt;
    assert.deepEqual(duplicate[1].receipt,first);
    const reciprocal=await Promise.all([m.sendMessage(c,send(a,2,2)),m.sendMessage(e,send(b,1,3))]);
    assert.deepEqual(reciprocal.map(r=>r.code),['persisted','persisted']);
    const contested=await Promise.all([m.sendMessage(c,send(a,2,4)),m.sendMessage(e,send(alt,4,4))]);
    assert.deepEqual(contested.map(r=>r.code).sort(),['conflict','persisted']);
    assert.deepEqual(contested.find(r=>r.code==='conflict'),{code:'conflict'});
    assert.deepEqual(await m.sendMessage(c,send(a,2,1,'different')),{code:'conflict'});
    const before=await m.listHistory(c,a,id(2));
    const rollback={tx:f=>c.tx(async tx=>{await f(tx);throw Error('fixture rollback');})};
    await assert.rejects(m.sendMessage(rollback,send(a,2,5)),/fixture rollback/);
    assert.deepEqual(await m.listHistory(e,a,id(2)),before);
    assert.deepEqual(await m.sendMessage(e,send(a,2,5)).then(r=>r.code),'persisted');
  }finally{await Promise.all([x.close(),y.close()]);}
  const fresh=connect(url,conf),fresh2=connect(url,conf);
  try{
    const c=(await fresh.store()).connection;await m.prepareMessages(c);
    assert.deepEqual(await m.sendMessage(c,send(a,2,1)),{code:'replayed',receipt:first});
    const {readRelatedTarget}=require('../packages/rp/phone/related-target');
    assert.deepEqual(await readRelatedTarget(c,a,id(2),'thread'),{phoneId:id(2),nickname:'Борис Денисов'});
    assert.equal(await readRelatedTarget(c,a,id(2),'contact'),null);
    assert.equal(await readRelatedTarget(c,alt,id(2),'thread'),null);
    assert.equal(await readRelatedTarget(c,{...a,owner:'bob'},id(2),'thread'),null);
    const history=await m.listHistory(c,a,id(2));assert.equal(history.messages.length>=4,true);
    assert.deepEqual(history.messages.map(r=>BigInt(r.id)),history.messages.map(r=>BigInt(r.id)).sort((a,b)=>a>b?-1:1));
    assert.deepEqual(await m.listHistory(c,alt,id(2)),{messages:[],nextCursor:null});
    assert.equal(await m.listHistory(c,{...a,owner:'bob'},id(2)),null);
    assert.equal((await m.listConversations(c,b)).conversations[0].message.direction,'incoming');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_messages')).rows[0].n,5);
    assert.deepEqual(await m.readMessageReceipt(c,send(a,2,1)),first);
    assert.equal(await m.readMessageReceipt(c,send(b,1,1)),null);
    assert.equal(await m.readMessageReceipt(c,send(a,2,1,'different')),null);
    let live=true;
    const guarded={tx:f=>c.tx(tx=>f({query:async(...args)=>{
      const result=await tx.query(...args);if(args[0].startsWith('INSERT INTO regal_phone_messages'))live=false;return result;
    }}))};
    const intent=send(a,2,66);
    assert.deepEqual(await m.sendMessageAt(guarded,intent,()=>live),{code:'denied'});
    assert.equal(await m.readMessageReceipt(c,intent),null);
    live=true;
    const loseCommit={tx:async f=>{const out=await c.tx(f);live=false;return out;}};
    assert.deepEqual(await m.sendMessageAt(loseCommit,intent,()=>live),{code:'unknown'});
    assert.ok(await m.readMessageReceipt(c,intent));
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_messages')).rows[0].n,6);
    const r=require('../packages/rp/phone/message-read');
    const e=(await fresh2.store()).connection;
    await Promise.all([r.prepareMessageReads(c),r.prepareMessageReads(e)]);
    const older=(await m.sendMessage(c,send(b,1,67))).receipt.id;
    const newer=(await m.sendMessage(e,send(b,1,68))).receipt.id;
    const ack=messageId=>({...a,peerPhoneId:id(2),messageId});
    const [lo,hi,next]=await Promise.all([
      r.markSeenAt(c,ack(older),()=>true),r.markSeenAt(e,ack(newer),()=>true),m.sendMessage(e,send(b,1,69))]);
    assert.ok(['advanced','unchanged'].includes(lo.code));assert.equal(hi.code,'advanced');
    assert.equal(next.code,'persisted');
    assert.deepEqual(await r.readUnread(e,a,id(2)),{seenThrough:newer,unreadCount:1,unreadOverflow:false});
    assert.deepEqual(await r.markSeenAt(c,ack(first.id),()=>true),{code:'unavailable'}); // outgoing
    assert.deepEqual(await r.markSeenAt(c,{...ack(newer),owner:'bob'},()=>true),{code:'unavailable'});
    live=true;
    const revokeMarker={tx:f=>c.tx(tx=>f({query:async(...args)=>{
      const out=await tx.query(...args);if(args[0].startsWith('INSERT INTO regal_phone_message_reads'))live=false;return out;
    }}))};
    assert.deepEqual(await r.markSeenAt(revokeMarker,ack(next.receipt.id),()=>live),{code:'denied'});
    assert.deepEqual(await r.readUnread(e,a,id(2)),{seenThrough:newer,unreadCount:1,unreadOverflow:false});
    live=true;
    assert.deepEqual(await r.markSeenAt(loseCommit,ack(next.receipt.id),()=>live),{code:'unknown'});
    assert.deepEqual(await r.readUnread(e,a,id(2)),{seenThrough:next.receipt.id,unreadCount:0,unreadOverflow:false});
    assert.equal((await r.listUnreadConversations(e,b)).conversations[0].seenThrough,null); // no recipient proof visibility
    assert.equal((await r.listUnreadConversations(e,a)).conversations[0].seenThrough,next.receipt.id);
    const {createConversationView}=require('../packages/rp/phone/conversation-view');
    let now=100,firstUnseen,lastUnseen;
    const player={},scenario={peerPhoneId:id(2)};
    const view=createConversationView({db:c,getSelectedIdentity:()=>a,getScenario:()=>scenario,now:()=>now});
    for(let k=100;k<126;k++){
      const sent=await m.sendMessage(e,send(b,1,k));assert.equal(sent.code,'persisted');
      if(k===100)firstUnseen=sent.receipt.id;lastUnseen=sent.receipt.id;
    }
    const head=await view.open(player,id(2));assert.equal(head.code,'view');
    assert.deepEqual(await view.acknowledge(player,head.viewId),{code:'gap'});
    now+=1000;const tail=await view.older(player,head.viewId);
    assert.deepEqual(await view.acknowledge(player,tail.viewId),{code:'advanced',seenThrough:firstUnseen});
    now+=1000;const again=await view.open(player,id(2));
    await m.sendMessage(e,send(b,1,126));
    assert.deepEqual(await view.acknowledge(player,again.viewId),{code:'advanced',seenThrough:lastUnseen});
    assert.deepEqual(await r.readUnread(e,a,id(2)),{seenThrough:lastUnseen,unreadCount:1,unreadOverflow:false});
  }finally{await Promise.all([fresh.close(),fresh2.close()]);}
});
