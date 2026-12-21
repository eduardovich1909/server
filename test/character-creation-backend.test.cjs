'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {migrate,Store}=require('../packages/rp/characters/store');
const {wardrobe}=require('../packages/rp/appearance/store');
const {install}=require('../packages/rp/characters/session');
const look={face:'02',hair:'03',tone:'02',kit:'02'};
const prefix='regal:characters:';
const owner='session-owner';

function eventHarness(getStore,options={creationEnabled:true}) {
  const events={}, calls=[], spawned=[];
  let tick=0;
  const player={id:3,call:(name,args)=>calls.push([name,...args])};
  const flow=install({events:{add:(name,fn)=>events[name]=fn}},getStore,
    (_player,character)=>spawned.push(character),()=>tick,()=>owner,options);
  const event=(name,...args)=>{tick+=2000; return events[prefix+name](player,...args);};
  const payload=()=>JSON.parse(calls.at(-1)[1]);
  flow.ready(player);
  return {events,calls,spawned,flow,player,event,payload};
}

test('character creation stages a session draft and only an explicit save writes; spawn still requires selection',async()=>{
  let reads=0;
  const writes=[];
  const id='19';
  const character={id};
  const store={list:async()=>[],createWithAppearance:async(...args)=>{
    const stillCurrent=args.pop(); assert.equal(stillCurrent(),true);
    writes.push(args);
    return character;
  },select:async()=>character};
  const {event,payload,calls,spawned}=eventHarness(async()=>{reads++;return store;});
  await event('list'); assert.equal(payload().creationEnabled,true);
  await event('create','draft-a','Remy','Stone');
  assert.equal(payload().status,'draft'); assert.equal(payload().draftId,'draft-a');
  assert.equal(payload().rev,0); assert.ok(payload().render && payload().options);
  assert.equal(reads,1);
  const callCount=calls.length;
  await event('hello'); assert.equal(calls.length,callCount);
  await event('select','select-a',id); assert.equal(spawned.length,0);
  await event('finish','wrong-draft',JSON.stringify(look)); assert.equal(payload().code,'INPUT');
  await event('finish','draft-a',JSON.stringify({...look,hair:'invalid'})); assert.equal(payload().code,'INPUT');
  assert.equal(writes.length,0);
  await event('cancelDraft','draft-a'); assert.deepEqual(calls.slice(-2),[['regal:creation:close'],[prefix+'open']]);
  assert.equal(writes.length,0);
  await event('create','draft-b','Remy','Stone');
  await event('finish','draft-b',JSON.stringify(look));
  assert.deepEqual(writes,[[owner,'draft-b','Remy','Stone',look]]);
  assert.deepEqual(calls.slice(-2),[['regal:creation:close'],[prefix+'open',id]]);
  assert.equal(spawned.length,0);
  await event('cancelDraft','draft-b');
  assert.deepEqual(calls.slice(-2),[['regal:creation:close'],[prefix+'open',id]]);
  await event('select','select-b',id); assert.deepEqual(spawned,[character]);
});

test('cancellation while waiting for the store clears the editor without creating a character',async()=>{
  let resolve,writes=0;
  const db=new Promise(r=>{resolve=r;});
  const {event,calls}=eventHarness(()=>db);
  await event('create','draft','Remy','Stone');
  const pending=event('finish','draft',JSON.stringify(look));
  await event('cancelDraft','draft');
  resolve({createWithAppearance:()=>writes++});
  await pending;
  assert.equal(writes,0);
  assert.deepEqual(calls.slice(-2),[['regal:creation:close'],[prefix+'open']]);
});

test('an explicit registry refresh discards a draft with a lost acknowledgement',async()=>{
  const {event,payload,spawned}=eventHarness(async()=>({
    list:async()=>[],select:async()=>({id:'19'})
  }));
  await event('create','lost','Remy','Stone');
  assert.equal(payload().status,'draft');
  await event('list');
  assert.equal(payload().status,'ready');
  await event('create','new','Remy','Stone');
  assert.equal(payload().draftId,'new');
  await event('list');
  await event('select','select-a','19');
  assert.deepEqual(spawned,[{id:'19'}]);
});

test('appearance off preserves legacy creation',async()=>{
  let created;
  const {event,payload}=eventHarness(async()=>({create:async(...a)=>{created=a;},list:async()=>[]}),{});
  await event('create','legacy','Remy','Stone');
  assert.equal(payload().status,'ready');
  assert.equal(payload().creationEnabled,undefined);
  assert.deepEqual(created,[owner,'legacy','Remy','Stone']);
});

test('PGlite atomically creates the character and profile, rolls back failures, and never overwrites a successful replay',async t=>{
  const db=new PGlite(); t.after(()=>db.close());
  let breakProfile=true;
  const c={query:(s,p)=>db.query(s,p),tx:f=>db.transaction(tx=>f({
    query:(s,p)=>{if(breakProfile && /INSERT INTO regal_appearance_v1/.test(s)) throw Error('profile unavailable');return tx.query(s,p);}
  }))};
  await migrate(c);
  const store=new Store(c);
  const create=(key,first='Remy',selection=look)=>store.createWithAppearance(owner,key,first,'Stone',selection,()=>true);
  await assert.rejects(create('one'),/profile unavailable/);
  assert.deepEqual(await store.list(owner),[]);
  breakProfile=false;
  const created=await create('one');
  const profiles=await wardrobe(c);
  assert.deepEqual(await profiles.read(owner,created.id),{rev:1,look});
  assert.equal((await create('one','Remy',{...look,face:'01'})).id,created.id);
  assert.deepEqual(await profiles.read(owner,created.id),{rev:1,look});
  await assert.rejects(create('one','Noah'));
  await create('two','Noah');
  await assert.rejects(create('three','Ilya'));
  assert.equal((await store.list(owner)).length,2);
});
