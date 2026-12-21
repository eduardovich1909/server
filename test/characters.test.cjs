'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { Store, migrate } = require('../packages/rp/characters/store');
const { ownerId, personName, testConfig } = require('../packages/rp/characters/domain');
const { install } = require('../packages/rp/characters/session');
const local = { bind: '127.0.0.1', announce: false };
function wasm(db) {
  return { query: (s, p) => db.query(s, p), tx: f => db.transaction(t => f(t)) };
}
test('domain: trusted identity only, finite name grammar, test-only URL', () => {
  assert.equal(ownerId({rgscId:'1234'}), '1234');
  for (const p of [{id:1,name:'123'}, {rgscId:'0'}, {rgscId:'1e2'}]) assert.throws(() => ownerId(p));
  assert.equal(personName('  Анна-Мария  '), 'Анна-Мария');
  assert.equal(personName('Alex'), 'Alex');
  for (const n of ['A','Aа','Alice123','Анна--Мария', 'a'.repeat(25)]) assert.throws(() => personName(n));
  const ok='postgresql://test:test@127.0.0.1:5432/regal_test';
  assert.equal(testConfig(ok,local).database, 'regal_test');
  for(const u of [ok.replace('127.0.0.1','elsewhere'),ok.replace('regal_test','live'),ok+'?host=not-local']) assert.throws(()=>testConfig(u,local));
  assert.throws(()=>testConfig(ok,{bind:'0.0.0.0',announce:false}));
});
test('migration, replay, ownership, two slots and actual restart on file-backed PostgreSQL engine', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'regal-pg-'));
  let db = new PGlite(dir);
  try {
    let c = wasm(db); await migrate(c); await migrate(c); let store=new Store(c);
    assert.deepEqual(await store.list('123'), []);
    const a=await store.create('123','r1','Иван','Север');
    const again=await store.create('123','r1','Иван','Север');
    assert.equal(a.id,again.id); assert.equal(a.slot,1);
    await assert.rejects(store.create('123','r1','Денис','Иной'));
    await assert.rejects(store.create('123','r2','иван','север'));
    const b=await store.create('123','r3','Лев','Белый'); assert.equal(b.slot,2);
    await assert.rejects(store.create('123','r4','Тимур','Лис'));
    assert.equal((await store.select('123',a.id)).id,a.id);
    await assert.rejects(store.select('456',a.id));
    await db.close(); db = new PGlite(dir); c=wasm(db); store=new Store(c);
    assert.deepEqual((await store.list('123')).map(x=>x.id), [a.id,b.id]);
    assert.deepEqual(await store.list('456'), []);
  } finally { await db.close(); await fs.rm(dir,{recursive:true,force:true}); }
});
test('session requests own identity; stage -> list -> create -> select -> single spawn; disconnect cancels late replies', async () => {
  const events=new Map(), spawns=[], calls=[], writes=[];
  const char={id:'8',firstName:'Марк',lastName:'Север',slot:1};
  let delayed;
  const store={list:async owner=>{assert.equal(owner,'123');return [char]},create:async (...args)=>{writes.push(args);return char},
    select:async (owner,id)=>{assert.equal(owner,'123');assert.equal(id,'8');return char}};
  const api={events:{add:(k,v)=>events.set(k,v)}};
  let clock=5000;
  const p={id:1,rgscId:'123',call:(key,args)=>calls.push([key,args])};
  const svc=install(api,()=>store,pl=>spawns.push(pl),()=>clock);
  const event=(key,...args)=>events.get('regal:characters:'+key)(p,...args);
  svc.ready(p); assert.deepEqual(spawns,[]); assert.deepEqual(calls.at(-1),['regal:characters:open',[]]);
  await event('list'); assert.equal(JSON.parse(calls.at(-1)[1][0]).status,'ready');
  clock+=1000; await event('create','r1','Марк','Север'); assert.deepEqual(writes,[['123','r1','Марк','Север']]);
  clock+=1000; await event('select','r2','8'); assert.deepEqual(spawns,[p]); assert.equal(JSON.parse(calls.at(-1)[1][0]).status,'selected');
  clock+=1000; await event('select','r2','8'); assert.equal(spawns.length,1);
  events.get('playerQuit')(p);
  svc.ready(p); clock+=1000; store.list=()=>new Promise(resolve=>{delayed=resolve});
  const pending=event('list'); while(!delayed) await Promise.resolve();
  events.get('playerQuit')(p); const count=calls.length; delayed([]); await pending; assert.equal(calls.length,count);
});
