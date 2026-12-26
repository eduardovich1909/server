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
    // Real selected presenter accepts only exact current displayed page;
    // revoking actual presentation mid-marker SQL rolls back, and a lost
    // COMMIT is reconciled only by read-only exact marker recovery.
    let displayed=null,accepted=false,revokeProof=false,loseMarker=false,writes=0;
    const proofDb={query:(...args)=>c.query(...args),tx:async fn=>{const out=await c.tx(tx=>fn({query:async(...args)=>{
      const result=await tx.query(...args);if(args[0].startsWith('INSERT INTO regal_phone_message_reads')){writes++;if(revokeProof)accepted=false;}return result;
    }}));if(loseMarker)throw Error('lost presentation COMMIT');return out;}};
    const player2={},generation={},events=[],phone=require('../packages/rp/phone/lifecycle').createPhoneLifecycle({db:proofDb,messagePresentationAccepted:true,getSelectedIdentity:()=>a,getPlayerGeneration:()=>generation,isPhoneAllowed:()=>true,now:()=>now,
      hasPresented:(p,t,proof)=>accepted&&t===displayed?.ticket&&proof.messages.slice().reverse().every((m,i)=>m.text===displayed.messages[i].text&&m.timestamp===displayed.messages[i].timestamp&&m.direction===displayed.messages[i].direction)});
    const presenter=require('../packages/rp/phone/garage-presenter').createGaragePresenter({host:phone,player:player2,current:()=>true,now:()=>now,emit:(...event)=>events.push(event)});
    await presenter.start();const pg=events[0][1],state=()=>events.filter(q=>q[0]==='state').at(-1)[2],act=(name,...args)=>presenter.action(pg,state().seq,name,...args);
    await act('unlock');await act('messages');await act('thread',0);displayed=presenter.captureDialoguePresentation(pg,state().seq);
    assert.equal(displayed.code,'presentation');assert.deepEqual(await presenter.acknowledgeDialogue(pg,state().seq,displayed.ticket),{code:'denied'});assert.equal(writes,0);
    accepted=true;revokeProof=true;assert.deepEqual(await presenter.acknowledgeDialogue(pg,state().seq,displayed.ticket),{code:'denied'});assert.equal(writes,1);assert.equal((await r.readUnread(e,a,id(2))).unreadCount,1);
    now+=1000;await act('back');now+=1000;await act('thread',0);displayed=presenter.captureDialoguePresentation(pg,state().seq);accepted=true;revokeProof=false;loseMarker=true;
    assert.deepEqual(await presenter.acknowledgeDialogue(pg,state().seq,displayed.ticket),{code:'unknown'});assert.equal(writes,2);
    assert.deepEqual(await presenter.acknowledgeDialogue(pg,state().seq,displayed.ticket),{code:'unknown'});assert.equal(writes,2);
    accepted=false;assert.deepEqual(await presenter.recoverDialogueAcknowledgement(pg,state().seq,displayed.ticket),{code:'settled'});assert.equal((await r.readUnread(e,a,id(2))).unreadCount,0);assert.equal(writes,2);presenter.invalidate();
    // Additive durable intent migration last: legacy seeded messages remain
    // readable but all new writes now require an original reservation.
    const durable=require('../packages/rp/phone/message-intents');
    await Promise.all([durable.prepareMessageIntents(c),durable.prepareMessageIntents(e)]);
    const terms=(k,text)=>({...send(a,2,k,text),source:'thread'}),eligible=()=>true;
    let loseSend=false;const lost={query:(...args)=>c.query(...args),tx:async f=>{const out=await c.tx(f);if(loseSend)throw Error('lost durable send COMMIT');return out;}};
    const left=durable.createMessageIntents(lost),right=durable.createMessageIntents(e);
    const [l,race]=await Promise.all([left.reserve(terms(150,'Точный A'),eligible),right.reserve(terms(151,'Точный B'),eligible)]);
    assert.deepEqual([l.code,race.code].sort(),['recoveryRequired','reserved']);
    const winner=l.code==='reserved'?left:right,attempt=l.code==='reserved'?l.attempt:race.attempt,winning=l.code==='reserved'?terms(150,'Точный A'):terms(151,'Точный B');
    assert.equal((await m.sendMessage(c,winning)).code,'recoveryRequired');
    assert.deepEqual(await (winner===left?right:left).send(attempt,eligible),{code:'denied'});
    if(winner===left)loseSend=true;
    const outcome=await winner.send(attempt,eligible);
    assert.equal(outcome.code,winner===left?'unknown':'persisted');
    assert.deepEqual(await winner.send(attempt,eligible),{code:'denied'});
    const reconnect=connect(url,conf);
    try{const f=(await reconnect.store()).connection;await durable.prepareMessageIntents(f);
      const restored=durable.createMessageIntents(f),scope={...a,recipientPhoneId:id(2),source:'thread'};
      await Promise.all([durable.prepareMessageDiscovery(f),durable.prepareMessageDiscovery(e)]);
      const observed=await restored.discover(a,eligible);assert.equal(observed.code,'discovered');assert.equal(observed.pending,false);assert.equal(observed.nickname,'Борис Денисов');
      assert.deepEqual(await restored.recoverDiscovered(alt,observed.row,eligible),{code:'denied'});
      const exact=await restored.recover(scope,eligible);assert.equal(exact.code,'settled');assert.equal(exact.text,winning.text);assert.equal(exact.historical,true);
      assert.deepEqual(exact.receipt,await m.readMessageReceipt(f,winning));
      assert.equal((await m.listHistory(f,b,id(1))).messages.filter(m=>m.text===winning.text).length,1);
      assert.equal((await restored.recover({...scope,owner:'bob'},eligible)).code,'unavailable');
      const lostReservation={query:(...args)=>f.query(...args),tx:async fn=>{await f.tx(fn);throw Error('lost reservation COMMIT');}};
      assert.deepEqual(await durable.createMessageIntents(lostReservation).reserve(terms(152,'Unsent'),eligible),{code:'unknown'});
      assert.deepEqual(await restored.recover(scope,eligible),{code:'unknown',text:'Unsent'});      const pending=await restored.discover(a,eligible);assert.equal(pending.code,'discovered');assert.equal(pending.pending,true);
      assert.deepEqual(await restored.recoverDiscovered(a,pending.row,eligible),{code:'unknown',text:'Unsent'});
      const exactObserved=await restored.recoverDiscovered(a,observed.row,eligible);assert.equal(exactObserved.code,'settled');assert.equal(exactObserved.text,winning.text);assert.deepEqual(exactObserved.receipt,exact.receipt);
      assert.deepEqual(await durable.createMessageIntents(e).recoverDiscovered(a,pending.row,eligible),{code:'denied'});

      assert.equal((await restored.reserve(terms(153,'Blocked'),eligible)).code,'recoveryRequired');
      assert.equal(await m.readMessageReceipt(f,terms(152,'Unsent')),null);
      await assert.rejects(f.query("UPDATE regal_phone_message_intents SET body='changed' WHERE operation_key=$1",[key(152)]));
    }finally{await reconnect.close();}

  }finally{await Promise.all([fresh.close(),fresh2.close()]);}
});
