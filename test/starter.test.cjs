'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const root = path.join(__dirname, '..');

function loadServer() {
  const events = new Map(), commands = new Map();
  class Vector3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
  const mp = { Vector3, joaat: (name) => {
    assert.equal(name, 'mp_m_freemode_01');
    return 17;
  }, events: { add: (name, fn) => events.set(name, fn), addCommand: (name, fn) => commands.set(name, fn) } };
  const entry = path.join(root, 'packages/rp/index.js');
  vm.runInNewContext(fs.readFileSync(entry, 'utf8'), { mp, require:()=>require('../packages/rp/characters/spawns') }, { filename: entry });
  return { events, commands };
}

test('ready spawns a freemode character once and shows the native welcome', () => {
  const { events } = loadServer();
  const positions = [], messages = [];
  const player = { spawn: (p) => positions.push({ ...p }), outputChatBox: (m) => messages.push(m) };
  events.get('playerReady')(player);
  assert.equal(player.model, 17);
  assert.deepEqual(positions, [{ x: -1037.9, y: -2737.7, z: 20.2 }]);
  assert.match(messages.join(' '), /Добро пожаловать/);assert.doesNotMatch(messages.join(' '), /\/help/);
});
test('help responds to the requesting player', () => {
  const { commands } = loadServer();
  const messages = [];
  commands.get('help')({ outputChatBox: (m) => messages.push(m) });
  assert.equal(messages.length, 4);
  assert.match(messages[0], /Место входа: аэропорт/);
  assert.match(messages[1], /Инвентарь:.*нужен режим персонажей/);
  assert.match(messages[2], /Пункт прибытия: выключен/);
  assert.match(messages[3], /Курьер: выключен/);assert.equal(commands.has('style'),false);assert.equal(commands.has('inv'),false);
});
test('sample config binds to local machine and disables public listing', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'conf.example.json'), 'utf8'));
  assert.equal(config.bind, '127.0.0.1');
  assert.equal(config.announce, false);
  assert.equal(config.port, 22005);
});
