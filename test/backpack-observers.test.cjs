'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBackpackObservers,KEY}=require('../packages/rp/inventory/backpack-observers');
function fixture(read){
  let clock=1000,answer={version:'1',equipped:true},calls=0;
  const players=new Map(),writes=[];
  const mp={players:{exists:p=>players.get(p.id)===p,at:id=>players.get(id)}};
  function player(id=1){
    const p={id,identity:Object.freeze({owner:'private-owner',characterId:'1'}),model:123,health:100,dimension:0,position:{x:1,y:2,z:3}};
    p.value='';p.getVariable=k=>{assert.equal(k,KEY);return p.value;};
    p.setVariable=(k,v)=>{assert.equal(k,KEY);writes.push(v);p.value=v;};
    players.set(id,p);return p;
  }
  const api=createBackpackObservers(mp,{getIdentity:p=>p.identity,read:(...args)=>{calls++;return read?read(...args):Promise.resolve(answer);},modelHash:123,now:()=>clock,limit:2});
  return {api,player,players,writes,answer:v=>{answer=v;},calls:()=>calls,advance:n=>{clock+=n;},frame:p=>JSON.parse(p.value)};
}
test('one authoritative read publishes only an independent cosmetic generation; fresh reads renew without changing generation',async()=>{
  const f=fixture(),p=f.player();
  assert.equal(await f.api.refresh(p,p.identity),'published');
  const frame=f.frame(p);
  assert.deepEqual(Object.keys(frame).sort(),['generation','heartbeat','ttlMs','version']);
  assert.equal(frame.version,1);assert.match(frame.generation,/^[0-9a-f]{32}$/);
  assert.equal(frame.heartbeat,1);assert.equal(frame.ttlMs,10000);
  assert.equal(p.value.includes('private-owner'),false);
  f.advance(4999);await f.api.pulse();assert.equal(f.calls(),1);
  f.advance(1);await f.api.pulse();assert.equal(f.calls(),2);
  assert.deepEqual(f.frame(p),{...frame,heartbeat:2});
  f.answer({version:'2',equipped:false});f.advance(5000);await f.api.pulse();assert.equal(p.value,'');
  f.advance(5000);await f.api.pulse();assert.equal(f.calls(),3);
  f.answer({version:'3',equipped:true});assert.equal(await f.api.refresh(p,p.identity),'published');
  assert.notEqual(f.frame(p).generation,frame.generation);
});
test('identity reference, live model and exact native pool are required; revoked or recycled pending read cannot publish',async()=>{
  let resolve;
  const f=fixture(()=>new Promise(r=>{resolve=r;})),p=f.player();
  assert.equal(await f.api.refresh(p,{...p.identity}),'denied');assert.equal(f.calls(),0);
  p.model=321;assert.equal(await f.api.refresh(p,p.identity),'denied');p.model=123;
  const pending=f.api.refresh(p,p.identity);f.api.revoke(p);
  resolve({version:'1',equipped:true});assert.equal(await pending,'denied');assert.equal(p.value,'');
  const pending2=f.api.refresh(p,p.identity);
  const replacement=f.player();resolve({version:'2',equipped:true});
  assert.equal(await pending2,'denied');assert.equal(replacement.value,'');
  assert.equal(f.writes.filter(Boolean).length,0);
});
test('lost or hung durable read never extends a visual lease; revoked generation cannot be restored by late completion',async()=>{
  let waiter,reads=0;
  const f=fixture(()=>++reads===1?Promise.resolve({version:'1',equipped:true}):new Promise(r=>waiter=r)),p=f.player();
  await f.api.refresh(p,p.identity);
  f.advance(5000);const renewal=f.api.pulse();
  f.advance(5000);await f.api.pulse();assert.equal(p.value,'');
  waiter({version:'1',equipped:true});await renewal;assert.equal(p.value,'');
  assert.equal(f.writes.filter(Boolean).length,1);
});
test('failed native clear quarantines exact entity and never republishes until cleared; replacement untouched',async()=>{
  const f=fixture(),p=f.player();
  await f.api.refresh(p,p.identity);
  const original=p.setVariable;p.setVariable=()=>{};
  assert.equal(f.api.revoke(p),'unavailable');
  assert.equal(await f.api.refresh(p,p.identity),'unavailable');
  assert.equal(f.calls(),1);assert.equal(f.frame(p).heartbeat,1);
  p.setVariable=original;await f.api.pulse();assert.equal(p.value,'');
  assert.equal(await f.api.refresh(p,p.identity),'published');
  const replacement=f.player();replacement.value='unrelated';
  f.api.quit(p);assert.equal(replacement.value,'unrelated');
});
test('malformed, stale and failed durable reads fail closed without inventory or private data publication',async()=>{
  const f=fixture(),p=f.player();
  f.answer({version:'9223372036854775808',equipped:true});assert.equal(await f.api.refresh(p,p.identity),'unavailable');
  f.answer({version:'5',equipped:true});assert.equal(await f.api.refresh(p,p.identity),'published');
  f.answer({version:'4',equipped:true});assert.equal(await f.api.refresh(p,p.identity),'unavailable');assert.equal(p.value,'');
  const g=fixture(()=>Promise.reject(Error('private secret'))),q=g.player();
  assert.equal(await g.api.refresh(q,q.identity),'unavailable');assert.equal(q.value,'');
});
test('old identity callback cannot revoke a replacement selected scope on same exact entity',async()=>{
  const f=fixture(),p=f.player(),old=p.identity;
  await f.api.refresh(p,old);f.api.revoke(p,old);
  p.identity=Object.freeze({...old});
  await f.api.refresh(p,p.identity);const active=p.value;
  assert.equal(await f.api.refresh(p,old),'denied');assert.equal(p.value,active);
  assert.equal(f.api.revoke(p,old),'denied');assert.equal(p.value,active);
  assert.equal(f.api.revoke(p,p.identity),'inactive');assert.equal(p.value,'');
});
test('one bounded read per actor; superseded pending observation cannot publish old equipped state',async()=>{
  let resolve,reads=0;
  const f=fixture(()=>new Promise(r=>{resolve=r;reads++;})),p=f.player(),a=f.api.refresh(p,p.identity);
  assert.equal(await f.api.refresh(p,p.identity),'busy');assert.equal(reads,1);
  resolve({version:'1',equipped:true});assert.equal(await a,'busy');assert.equal(p.value,'');
  const pulse=f.api.pulse();assert.equal(reads,2);
  resolve({version:'2',equipped:false});await pulse;assert.equal(p.value,'');
  assert.equal(f.writes.filter(Boolean).length,0);
});
test('clock rollback, dimension loss and missing health never renew metadata',async()=>{
  for(const lose of [f=>f.advance(-1),(_f,p)=>p.dimension=1,(_f,p)=>delete p.health]){
    const f=fixture(),p=f.player();await f.api.refresh(p,p.identity);lose(f,p);await f.api.pulse();
    assert.equal(p.value,'');assert.equal(f.calls(),1);
  }
});
test('another entity for same durable character cannot duplicate active observer metadata',async()=>{
  const f=fixture(),p=f.player(1),q=f.player(2);
  assert.equal(await f.api.refresh(p,p.identity),'published');
  assert.equal(await f.api.refresh(q,q.identity),'busy');
  assert.equal(q.value,'');assert.equal(f.calls(),1);
  f.players.delete(p.id);await f.api.pulse();
  assert.equal(await f.api.refresh(q,q.identity),'published');
});
test('mutable identity fields cannot transfer an in-flight read to another selected character',async()=>{
  let resolve;
  const f=fixture(()=>new Promise(r=>{resolve=r;})),p=f.player();
  p.identity={...p.identity};const before=p.identity,read=f.api.refresh(p,before);
  before.characterId='2';resolve({version:'1',equipped:true});
  assert.equal(await read,'denied');assert.equal(p.value,'');
  assert.equal(f.writes.filter(Boolean).length,0);
});
test('reused wrapper with a changed native ID is not a cleanup target for the retired record',async()=>{
  const f=fixture(),p=f.player();
  await f.api.refresh(p,p.identity);const generation=f.frame(p).generation;
  f.players.delete(p.id);p.id=2;f.players.set(p.id,p);p.value='replacement-key';
  await f.api.pulse();assert.equal(p.value,'replacement-key');
  assert.equal(await f.api.refresh(p,p.identity),'published');assert.notEqual(f.frame(p).generation,generation);
});
