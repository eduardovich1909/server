'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { stageRuntime } = require('../tools/stage-runtime.cjs');

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'regal-stage-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const project = path.join(temp, 'project');
  const runtime = path.join(temp, 'runtime');
  fs.mkdirSync(path.join(project, 'packages', 'rp'), { recursive: true });
  fs.mkdirSync(path.join(project, 'client_packages'), { recursive: true });
  fs.mkdirSync(runtime);
  fs.writeFileSync(path.join(runtime, 'ragemp-server.exe'), 'synthetic fixture');
  fs.writeFileSync(path.join(project, 'conf.example.json'), '{"bind":"127.0.0.1","announce":false}\n');
  fs.writeFileSync(path.join(project, 'packages', 'rp', 'index.js'), 'server source');
  fs.writeFileSync(path.join(project, 'client_packages', 'index.js'), 'client source');
  fs.writeFileSync(path.join(project, '.env'), 'not eligible for copying');
  return { project, runtime };
}

test('stages only the local sample and eligible game resources', t => {
  const { project, runtime } = fixture(t);
  stageRuntime(project, runtime);
  assert.equal(fs.readFileSync(path.join(runtime, 'packages/rp/index.js'), 'utf8'), 'server source');
  assert.equal(fs.readFileSync(path.join(runtime, 'client_packages/index.js'), 'utf8'), 'client source');
  assert.equal(JSON.parse(fs.readFileSync(path.join(runtime, 'conf.json'))).bind, '127.0.0.1');
  assert.equal(fs.existsSync(path.join(runtime, '.env')), false);
});

test('rejects existing config without changing it or copying resources', t => {
  const { project, runtime } = fixture(t);
  fs.writeFileSync(path.join(runtime, 'conf.json'), 'existing config');
  assert.throws(() => stageRuntime(project, runtime), /уже существует/);
  assert.equal(fs.readFileSync(path.join(runtime, 'conf.json'), 'utf8'), 'existing config');
  assert.equal(fs.existsSync(path.join(runtime, 'packages')), false);
});

test('rejects a workspace without the runtime binary and unsafe local templates', t => {
  const { project, runtime } = fixture(t);
  fs.unlinkSync(path.join(runtime, 'ragemp-server.exe'));
  assert.throws(() => stageRuntime(project, runtime), /бинарник/);
  fs.writeFileSync(path.join(runtime, 'ragemp-server.exe'), 'synthetic fixture');
  fs.writeFileSync(path.join(project, 'conf.example.json'), '{"bind":"0.0.0.0","announce":true}');
  assert.throws(() => stageRuntime(project, runtime), /127.0.0.1/);
  assert.equal(fs.existsSync(path.join(runtime, 'conf.json')), false);
});

test('refuses symlink inputs before any copying', t => {
  if (process.platform === 'win32') return t.skip('Windows may require developer mode to create a test symlink');
  const { project, runtime } = fixture(t);
  fs.symlinkSync(path.join(project, '.env'), path.join(project, 'client_packages', 'link'));
  assert.throws(() => stageRuntime(project, runtime), /Ссылки/);
  assert.equal(fs.existsSync(path.join(runtime, 'conf.json')), false);
});
