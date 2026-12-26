'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const m=require('../packages/rp/phone/messages');
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const key=n=>'message:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t){
 const d=new PGlite();t.after(()=>d.close());const c={query:(...a)=>d.query(...a),tx:f=>d.transaction(f)};
 await migrate(c);await m.prepareMessages(c);const s=new Store(c);const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id},b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id},alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
 for(const [p,n] of [[a,1],[b,2],[alt,3]])await issueIdentity(c,{...p,phoneId:id(n)});
 await m.sendMessage(c,{...b,recipientPhoneId:id(1),operationKey:key(1),text:'Existing'});
 const domain=require('../packages/rp/phone/message-intents');await domain.prepareMessageIntents(c);return {c,a,b,alt,domain};
}
const input=(a,k,text='Привет\nточный текст')=>({...a,recipientPhoneId:id(2),operationKey:key(k),text,source:'thread'});
test('durable exact reservation, fresh-only attempt, no raw write, positive receipt on fresh domain and absent stays unknown',async t=>{
 const {c,a,b,alt,domain}=await fixture(t),one=domain.createMessageIntents(c),p=input(a,2),live=()=>true;
 const reserved=await one.reserve(p,live);assert.equal(reserved.code,'reserved');assert.ok(reserved.attempt);
 assert.equal(await m.sendMessage(c,p).then(r=>r.code),'recoveryRequired');
 assert.equal((await one.reserve(input(a,3),live)).code,'recoveryRequired');
 assert.equal((await one.reserve(input(alt,4),live)).code,'unavailable');
 const fresh=domain.createMessageIntents(c);assert.deepEqual(await fresh.send(reserved.attempt,live),{code:'denied'});
 assert.equal((await fresh.recover({...a,recipientPhoneId:id(2),source:'thread'},live)).code,'unknown');
 assert.equal((await fresh.recover({...alt,recipientPhoneId:id(2),source:'thread'},live)).code,'unavailable');
 const sent=await one.send(reserved.attempt,live);assert.equal(sent.code,'persisted');assert.equal((await one.send(reserved.attempt,live)).code,'denied');
 const recovered=await fresh.recover({...a,recipientPhoneId:id(2),source:'thread'},live);assert.equal(recovered.code,'settled');assert.equal(recovered.text,p.text);assert.deepEqual(recovered.receipt,sent.receipt);
 assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===p.text).length,1);
});

test('lost reservation COMMIT never issues an attempt; fresh owner scoped discovery stays unknown',async t=>{
 const {c,a,domain}=await fixture(t),p=input(a,7),live=()=>true;
 const lost={query:c.query,tx:async f=>{await c.tx(f);throw Error('lost reservation');}};
 assert.deepEqual(await domain.createMessageIntents(lost).reserve(p,live),{code:'unknown'});
 const fresh=domain.createMessageIntents(c);
 assert.deepEqual(await fresh.recover({...a,recipientPhoneId:id(2),source:'thread'},live),{code:'unknown',text:p.text});
 assert.deepEqual(await fresh.reserve(input(a,8),live),{code:'recoveryRequired'});
 assert.equal(await m.readMessageReceipt(c,p),null);
 await assert.rejects(c.query("UPDATE regal_phone_message_intents SET body='tampered' WHERE operation_key=$1",[p.operationKey]));
 await assert.rejects(c.query("DELETE FROM regal_phone_message_intents WHERE operation_key=$1",[p.operationKey]));
});
test('lost message COMMIT settles atomically; fresh exact host recovery, no false ACK or raw replay',async t=>{
 const {c,a,b,domain}=await fixture(t),p=input(a,9),live=()=>true;
 let lose=false;const db={query:c.query,tx:async f=>{const out=await c.tx(f);if(lose)throw Error('lost result');return out;}};
 const one=domain.createMessageIntents(db),res=await one.reserve(p,live);lose=true;
 assert.deepEqual(await one.send(res.attempt,live),{code:'unknown'});assert.deepEqual(await one.send(res.attempt,live),{code:'denied'});
 const two=domain.createMessageIntents(c),recovered=await two.recover({...a,recipientPhoneId:id(2),source:'thread'},live);
 assert.equal(recovered.code,'settled');assert.equal(recovered.historical,true);assert.equal(recovered.text,p.text);assert.ok(recovered.receipt.id);
 assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===p.text).length,1);
 assert.equal((await require('../packages/rp/phone/message-read').readUnread(c,a,id(2))).unreadCount,1);
 assert.equal((await m.sendMessage(c,input(a,10))).code,'recoveryRequired');
});
test('original definite refusal after saved target removal releases only exact unsent row',async t=>{
 const {c,a,domain}=await fixture(t),contacts=require('../packages/rp/phone/contacts'),live=()=>true;
 const added=await contacts.addContact(c,{...a,targetPhoneId:id(2),revision:'0'});assert.equal(added.code,'added');
 const p={...input(a,12),source:'contact'},one=domain.createMessageIntents(c),res=await one.reserve(p,live);assert.equal(res.code,'reserved');
 const removed=await contacts.removeContact(c,{...a,targetPhoneId:id(2),revision:'1'});assert.equal(removed.code,'removed');
 assert.equal((await one.send(res.attempt,live)).code,'unavailable');
 assert.equal(await m.readMessageReceipt(c,p),null);
 assert.deepEqual(await one.recover({...a,recipientPhoneId:id(2),source:'thread'},live),{code:'released'});
 const newRes=await one.reserve(input(a,13),live);assert.equal(newRes.code,'reserved');
});
test('actual private selected-lifecycle loses process response, fresh selected own thread recovers exact durable receipt',async t=>{
 const {c,a,b,domain}=await fixture(t),{createPhoneLifecycle}=require('../packages/rp/phone/lifecycle');
 let lose=false,now=100;const db={query:c.query,tx:async f=>{const out=await c.tx(f);if(lose&&++lose===3)throw Error('lost send COMMIT');return out;}};
 const player={},gen={},base={db,durableMessages:true,getSelectedIdentity:()=>a,getPlayerGeneration:()=>gen,isPhoneAllowed:()=>true,hasPresented:()=>false,now:()=>now};
 async function select(l){const phone=await l.open(player);assert.equal(phone.code,'opened');const list=await l.openThreads(player,phone.handle);const target=l.targetFromThread(player,list.list,list.snapshot,list.conversations[0].row);return (await l.select(player,phone.handle,target.target)).conversation;}
 const l=createPhoneLifecycle(base),h=await select(l),text='Точный исходящий\nтекст';const draft=l.issueMessage(player,h,text);assert.equal(draft.code,'issued');lose=1;
 assert.equal((await l.sendMessage(player,h,draft.operationKey)).code,'unknown');
 const fresh=createPhoneLifecycle({...base,db:c});now+=1000;const newHandle=await select(fresh);
 assert.deepEqual(await fresh.recoverPendingMessage(player,h),{code:'denied'});
 assert.deepEqual(await fresh.recoverPendingMessage(player,newHandle,draft.operationKey),{code:'invalid'});
 const receipt=await fresh.recoverPendingMessage(player,newHandle);assert.equal(receipt.code,'settled');assert.equal(receipt.text,text);
 assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===text).length,1);
});

test('revocation during reservation or atomic send rolls back each transaction, never auto releases',async t=>{
 const {c,a,domain}=await fixture(t);let ok=true,revoke='INSERT INTO regal_phone_message_intents';
 const db={query:c.query,tx:f=>c.tx(t=>f({query:async(...args)=>{const out=await t.query(...args);if(args[0].startsWith(revoke))ok=false;return out;}}))};
 const live=()=>ok,one=domain.createMessageIntents(db),p=input(a,20);
 assert.deepEqual(await one.reserve(p,live),{code:'denied'});
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_message_intents')).rows[0].n,0);
 ok=true;revoke='INSERT INTO regal_phone_messages';
 const res=await one.reserve(p,live);assert.equal(res.code,'reserved');
 assert.deepEqual(await one.send(res.attempt,live),{code:'unknown'});
 assert.equal(await m.readMessageReceipt(c,p),null);
 assert.equal((await c.query('SELECT state FROM regal_phone_message_intents WHERE operation_key=$1',[p.operationKey])).rows[0].state,'pending');
 const fresh=domain.createMessageIntents(c);ok=true;
 assert.deepEqual(await fresh.recover({...a,recipientPhoneId:id(2),source:'thread'},live),{code:'unknown',text:p.text});
 assert.equal((await fresh.reserve(input(a,21),live)).code,'recoveryRequired');
});

test('fresh owner discovery binds exact original durable row, no caller peer or key, rechecks relation and scope',async t=>{
 const {c,a,b,alt,domain}=await fixture(t);await domain.prepareMessageDiscovery(c);
 const one=domain.createMessageIntents(c),p=input(a,30),live=()=>true,res=await one.reserve(p,live);
 const fresh=domain.createMessageIntents(c),found=await fresh.discover(a,live);
 assert.equal(found.code,'discovered');assert.equal(found.nickname,'Борис Денисов');assert.equal(found.pending,true);assert.ok(found.row);
 assert.deepEqual(await fresh.discover(alt,live),{code:'none'});
 assert.deepEqual(await fresh.recoverDiscovered(alt,found.row,live),{code:'denied'});
 assert.deepEqual(await fresh.recoverDiscovered(a,{},live),{code:'denied'});
 assert.deepEqual(await fresh.recoverDiscovered(a,found.row,live),{code:'unknown',text:p.text});
 const sent=await one.send(res.attempt,live);assert.equal(sent.code,'persisted');
 const newer=await one.reserve(input(a,31,'Newer pending'),live);assert.equal(newer.code,'reserved');
 const old=await fresh.recoverDiscovered(a,found.row,live);assert.equal(old.code,'settled');assert.equal(old.text,p.text);assert.deepEqual(old.receipt,sent.receipt);
 assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===p.text).length,1);
});

test('fresh selected phone discovery and exact row recovery into actual related history, stale rows and owner switch denied',async t=>{
 const {c,a,b,alt,domain}=await fixture(t);await domain.prepareMessageDiscovery(c);
 const live=()=>true,one=domain.createMessageIntents(c),p=input(a,40),res=await one.reserve(p,live);
 let now=100,identity=a,generation={};const player={},base={db:c,durableMessages:true,messageRecoveryDiscovery:true,getSelectedIdentity:()=>identity,getPlayerGeneration:()=>generation,isPhoneAllowed:()=>true,hasPresented:()=>false,now:()=>now};
 const life=require('../packages/rp/phone/lifecycle').createPhoneLifecycle(base),opened=await life.open(player),found=await life.openMessageRecovery(player,opened.handle);
 assert.equal(found.code,'discovered');assert.equal(found.nickname,'Борис Денисов');assert.equal(found.pending,true);assert.doesNotMatch(JSON.stringify(found),/phone:|message:|Привет/);
 assert.deepEqual(await life.recoverMessageRow(player,found.discovery,{}),{code:'denied'});
 assert.deepEqual(await life.resumeMessageRecovery(player,found.discovery,found.row),{code:'denied'});
 assert.deepEqual(await life.recoverMessageRow(player,found.discovery,found.row),{code:'unknown',text:p.text});
 await one.send(res.attempt,live);now+=1000;
 const proved=await life.recoverMessageRow(player,found.discovery,found.row);assert.equal(proved.code,'settled');assert.equal(proved.text,p.text);assert.equal('peer' in proved,false);
 const selected=await life.resumeMessageRecovery(player,found.discovery,found.row);assert.equal(selected.code,'selected');
 const page=await life.read(player,selected.conversation);assert.equal(page.code,'view');assert.equal(page.messages[0].text,p.text);
 assert.deepEqual(await life.recoverMessageRow(player,found.discovery,found.row),{code:'denied'});
 now+=1000;const newFound=await life.openMessageRecovery(player,opened.handle);assert.equal(newFound.pending,false);
 identity=alt;generation={};assert.deepEqual(await life.recoverMessageRow(player,newFound.discovery,newFound.row),{code:'denied'});
});

test('fresh presenter discovers actual pending peer without a caller key, locks original draft and resumes real history after positive receipt',async t=>{
 const {c,a,b,domain}=await fixture(t);await domain.prepareMessageDiscovery(c);
 const old=domain.createMessageIntents(c),p=input(a,50,'Original pending text'),res=await old.reserve(p,()=>true);
 const player={},gen={},events=[];let now=100,active=true;
 const host=require('../packages/rp/phone/lifecycle').createPhoneLifecycle({db:c,durableMessages:true,messageRecoveryDiscovery:true,getSelectedIdentity:()=>a,getPlayerGeneration:()=>gen,isPhoneAllowed:()=>active,hasPresented:()=>false,now:()=>now});
 const v=require('../packages/rp/phone/garage-presenter').createGaragePresenter({host,player,current:()=>active,now:()=>now,emit:(...e)=>events.push(e)});
 await v.start();const g=events[0][1],state=()=>events.filter(e=>e[0]==='state').at(-1)[2],act=(n,...args)=>v.action(g,state().seq,n,...args);
 await act('unlock');await act('messages');assert.equal(state().kind,'dialogueUnknown');assert.equal(state().nickname,'Борис Денисов');assert.equal(state().draft,p.text);assert.doesNotMatch(JSON.stringify(state()),/phone:|message:/);
 assert.equal(await act('sendMessage','different'),false);assert.equal(await act('recoverMessage',p.operationKey),false);
 now+=1000;await act('recoverMessage');assert.equal(state().kind,'dialogueUnknown');assert.equal(state().draft,p.text);
 await old.send(res.attempt,()=>true);now+=1000;await act('recoverMessage');assert.equal(state().kind,'dialogue');assert.equal(state().messages[0].text,p.text);assert.equal((await m.listHistory(c,b,id(1))).messages.filter(x=>x.text===p.text).length,1);
 assert.equal((await require('../packages/rp/phone/message-read').readUnread(c,a,id(2))).unreadCount,1);
 active=false;assert.equal(v.pulse(),false);assert.equal(events.at(-1)[0],'hide');
});

test('fresh presenter historical receipt requires explicit trusted host request, actual latest history after lost COMMIT',async t=>{
 const {c,a,domain}=await fixture(t);await domain.prepareMessageDiscovery(c);let lose=false;
 const db={query:c.query,tx:async fn=>{const result=await c.tx(fn);if(lose)throw Error('lost commit');return result;}};
 const old=domain.createMessageIntents(db),p=input(a,51,'Previously persisted'),res=await old.reserve(p,()=>true);lose=true;assert.equal((await old.send(res.attempt,()=>true)).code,'unknown');
 const player={},gen={},events=[];let now=100;
 const host=require('../packages/rp/phone/lifecycle').createPhoneLifecycle({db:c,durableMessages:true,messageRecoveryDiscovery:true,getSelectedIdentity:()=>a,getPlayerGeneration:()=>gen,isPhoneAllowed:()=>true,hasPresented:()=>false,now:()=>now});
 const v=require('../packages/rp/phone/garage-presenter').createGaragePresenter({host,player,current:()=>true,now:()=>now,emit:(...e)=>events.push(e)});
 await v.start();const g=events[0][1],state=()=>events.filter(e=>e[0]==='state').at(-1)[2],act=(n,...args)=>v.action(g,state().seq,n,...args);
 await act('unlock');await act('messages');assert.equal(state().kind,'threads');
 assert.equal(await act('showMessageRecovery'),false);now+=1000;
 assert.equal(await v.showMessageRecovery(g,state().seq),true);assert.equal(state().kind,'dialogue');assert.equal(state().messages[0].text,p.text);
});
