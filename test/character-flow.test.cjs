'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');
const { install } = require('../packages/rp/characters/session');
const { migrate, Store } = require('../packages/rp/characters/store');

test('client bridge and server session exchange real SQL-backed character state', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const connection = { query:(s,p)=>db.query(s,p), tx:f=>db.transaction(f) };
  await migrate(connection);
  const store = new Store(connection);
  const server = new Map(), client = new Map();
  const views = [], spawns = [], sent = [], waiting = [];
  let captured = false, disposed = 0;
  let clock = 5000;
  const player = { id: 7, rgscId: '6062', call(key, args) { client.get(key)?.(...args); } };
  const mp = {
    events: {
      add(key, f) { client.set(key, f); },
      callRemote(key, ...args) {
        sent.push(key);
        const handler = server.get(key);
        assert.equal(typeof handler, 'function', key);
        waiting.push(Promise.resolve(handler(player, ...args)));
      }
    },
    browsers: { new() { return { call(key, state) { views.push([key, JSON.parse(state)]); }, destroy() { disposed++; } }; } },
    gui: { cursor: { get visible() { return captured; }, show(_, on) { captured = on; } }, chat: { push() {} } }
  };
  const session = install({events:{add:(key,f)=>server.set(key,f)}}, async()=>store,
    (_, character)=>spawns.push(character), ()=>clock);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../client_src/index.js'), 'utf8'),
    { mp, setTimeout:()=>1, clearTimeout(){}, require:key=>key==='./regal/construction-office-client.js'?()=>({suspendPresentation(){},resumePresentation(){}}):()=>{} }, { filename:'client_src/index.js' });
  async function ui(name,...args) {
    clock += 1500;
    client.get('regal:ui:'+name)(...args);
    while(waiting.length) await waiting.shift();
  }

  session.ready(player);
  await ui('ready');
  assert.equal(views.at(-1)[1].status, 'ready');
  assert.equal(views.at(-1)[1].characters.length, 0);
  assert.equal(captured, true);
  assert.deepEqual(spawns, []);
  await ui('create','regal-flow-1','Анна','Север');
  const character = views.at(-1)[1].characters[0];
  assert.deepEqual([character.firstName, character.lastName, character.slot], ['Анна','Север',1]);
  assert.equal(views.at(-1)[1].requestId, 'regal-flow-1');
  await ui('select','regal-flow-2',String(character.id));
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].id, character.id);
  assert.equal(disposed, 1);
  assert.equal(captured, false);
  assert.equal(player.dimension, 0);
  assert.ok(sent.includes('regal:characters:select'));
  assert.equal((await store.list(player.rgscId))[0].id, character.id);
});
