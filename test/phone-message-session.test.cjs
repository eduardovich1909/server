'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const m=require('../packages/rp/phone/messages');
const factory=()=>require('../packages/rp/phone/message-session').createMessageSession;
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const key=n=>'message:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
  await migrate(c);await m.prepareMessages(c);const s=new Store(c);
  const a=Object.freeze({owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id});
  const b=Object.freeze({owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id});
  await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
  const pa={},pb={},contexts=new Map([[pa,{identity:a,scenario:{}}],[pb,{identity:b,scenario:{}}]]);
  let now=100;
  const config={db:c,getSelectedIdentity:p=>contexts.get(p)?.identity,getScenario:p=>contexts.get(p)?.scenario,now:()=>now};
  return {c,a,b,pa,pb,contexts,config,tick:ms=>now+=ms};
}
const count=async c=>(await c.query('SELECT count(*)::int n FROM regal_phone_messages')).rows[0].n;
test('one-shot issue, exact scoped recovery and no spoofing',async t=>{
  const {c,a,pa,pb,contexts,config,tick}=await fixture(t),s=factory()(config);
  assert.deepEqual(s.issue(pa,id(2),'hello',{owner:'bob'}),{code:'invalid'});
  const q=s.issue(pa,id(2),'hello');assert.equal(q.code,'issued');assert.match(q.operationKey,/^message:/);
  assert.deepEqual(s.issue(pa,id(2),'again'),{code:'rate'});
  assert.deepEqual(await s.send(pb,q.operationKey),{code:'denied'});
  assert.deepEqual(await s.send(pa,q.operationKey,'replacement'),{code:'invalid'});
  const sent=await s.send(pa,q.operationKey);assert.equal(sent.code,'persisted');
  assert.deepEqual(await s.send(pa,q.operationKey),{code:'unknown'});
  assert.equal(await count(c),1);
  assert.deepEqual(await s.recover(pb,q.operationKey,id(2),'hello'),{code:'unknown'});
  assert.deepEqual(await s.recover(pa,q.operationKey,id(2),'changed'),{code:'unknown'});
  tick(1000);contexts.set(pa,{identity:Object.freeze({...a}),scenario:{}});
  assert.deepEqual(await s.recover(pa,q.operationKey,id(2),'hello'),{code:'settled',receipt:sent.receipt});
  assert.equal(await count(c),1);
});
test('session replacement, scenario revoke and expiry invalidate outstanding intents',async t=>{
  const {c,a,pa,contexts,config,tick}=await fixture(t),s=factory()(config);
  const q=s.issue(pa,id(2),'hello');contexts.get(pa).identity=Object.freeze({...a});
  assert.deepEqual(await s.send(pa,q.operationKey),{code:'denied'});
  tick(1000);const r=s.issue(pa,id(2),'hello');contexts.get(pa).scenario={};
  assert.deepEqual(await s.send(pa,r.operationKey),{code:'denied'});
  tick(1000);const e=s.issue(pa,id(2),'hello');tick(30000);
  assert.deepEqual(await s.send(pa,e.operationKey),{code:'denied'});
  tick(1000);const f=s.issue(pa,id(2),'hello');s.invalidate(pa);
  assert.deepEqual(await s.send(pa,f.operationKey),{code:'denied'});
  assert.equal(await count(c),0);
});
test('revoke at every SQL boundary rolls back message and both pointers; lost COMMIT returns unknown',async t=>{
  const {c,pa,contexts,config,tick}=await fixture(t);
  let n=0,revokeAt=0,loseCommit=false;
  const db={query:c.query,tx:async fn=>{
    const result=await c.tx(tx=>fn({query:async(...args)=>{
      const out=await tx.query(...args);if(++n===revokeAt)contexts.get(pa).scenario={};return out;
    }}));
    if(loseCommit)contexts.get(pa).scenario={};return result;
  }};
  const s=factory()({...config,db});
  for(let i=1;i<=6;i++){
    n=0;revokeAt=i;const q=s.issue(pa,id(2),'hello');
    assert.deepEqual(await s.send(pa,q.operationKey),{code:'denied'});
    assert.equal(await count(c),0);
    assert.equal((await c.query('SELECT count(*)::int n FROM regal_phone_message_threads')).rows[0].n,0);
    tick(1000);
  }
  n=0;revokeAt=0;loseCommit=true;const q=s.issue(pa,id(2),'hello');
  assert.deepEqual(await s.send(pa,q.operationKey),{code:'unknown'});assert.equal(await count(c),1);
  tick(1000);assert.equal((await s.recover(pa,q.operationKey,id(2),'hello')).code,'settled');
});
test('pending bound, same actor reconnect cannot bypass rate, read recovery guards after await',async t=>{
  const {c,a,pa,contexts,config,tick}=await fixture(t);
  let release,entered;const gate=new Promise(r=>release=r),start=new Promise(r=>entered=r);
  const db={query:async(...args)=>{const out=await c.query(...args);contexts.get(pa).scenario={};return out;},tx:async fn=>{entered();await gate;return c.tx(fn);}};
  const s=factory()({...config,db});const q=s.issue(pa,id(2),'hello');const pending=s.send(pa,q.operationKey);await start;
  const dup={};contexts.set(dup,{identity:a,scenario:{}});
  assert.deepEqual(s.issue(dup,id(2),'new'),{code:'busy'});
  assert.deepEqual(await s.send(pa,q.operationKey),{code:'busy'});
  release();assert.equal((await pending).code,'persisted');
  assert.deepEqual(s.issue(dup,id(2),'new'),{code:'rate'});
  tick(1000);assert.deepEqual(await s.recover(pa,q.operationKey,id(2),'hello'),{code:'unknown'});
  assert.equal(await count(c),1);
});

test('global pending and bounded rate table fail closed; clock rollback does not revive intent',async()=>{
  let now=100,release;const gate=new Promise(r=>release=r);
  const actors=Array.from({length:260},(_,i)=>({identity:{owner:'fixture'+i,characterId:String(i+1)},scenario:{}}));
  const db={query:async()=>({rows:[]}),tx:async fn=>{await gate;return fn(db);}};
  const s=factory()({db,getSelectedIdentity:p=>p.identity,getScenario:p=>p.scenario,now:()=>now});
  const pending=[];
  for(let i=0;i<4;i++){const p=actors[i],q=s.issue(p,id(2),'test');pending.push(s.send(p,q.operationKey));}
  assert.deepEqual(s.issue(actors[4],id(2),'test'),{code:'busy'});
  release();assert.deepEqual((await Promise.all(pending)).map(r=>r.code),Array(4).fill('unavailable'));
  for(let i=4;i<256;i++)assert.equal(s.issue(actors[i],id(2),'test').code,'issued');
  assert.deepEqual(s.issue(actors[256],id(2),'test'),{code:'rate'});
  now+=1000;const q=s.issue(actors[256],id(2),'test');assert.equal(q.code,'issued');
  now--;assert.deepEqual(await s.send(actors[256],q.operationKey),{code:'denied'});
  now++;assert.deepEqual(await s.send(actors[256],q.operationKey),{code:'denied'});
});
