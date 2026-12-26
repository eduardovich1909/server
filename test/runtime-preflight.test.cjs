'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '..');
const cli = path.join(project, 'tools', 'check-runtime.cjs');
const binary = process.platform === 'win32' ? 'ragemp-server.exe' : 'ragemp-server';
const baseEnv = { ...process.env };
delete baseEnv.REGAL_TEST_DATABASE_URL;
const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: baseEnv, timeout: 45000 });
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'regal-preflight-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, binary), 'not a real executable', { mode: 0o700 });
  fs.copyFileSync(path.join(project, 'conf.example.json'), path.join(root, 'conf.json'));
  for (const dir of ['packages', 'client_packages']) {
    if (fs.existsSync(path.join(project, dir))) {
      fs.cpSync(path.join(project, dir), path.join(root, dir), { recursive: true,
        filter: file => !/^(?:node_modules|\\.git|\\.env(?:\\..*)?|conf\\.json)$/i.test(path.basename(file)) });
    }
  }
  return root;
}

test('explicit runtime argument is required; --help works without a runtime', () => {
  assert.equal(run().status, 2);
  assert.equal(run('--help').status, 0);
});

test('matching isolated installation passes static checks without executing the binary', t => {
  const root = fixture(t);
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /127\.0\.0\.1:22005/);
});

test('template mismatch, public announce, wrong bind or port all block local readiness', t => {
  const root = fixture(t), configPath = path.join(root, 'conf.json');
  const template = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  for (const patch of [{ announce: true }, { bind: '0.0.0.0' }, { port: 22006 }, { 'enable-nodejs': false }]) {
    fs.writeFileSync(configPath, JSON.stringify({ ...template, ...patch }));
    const r = run(root);
    assert.equal(r.status, 1, JSON.stringify(patch));
    assert.match(r.stderr, /conf\.json/);
  }
  fs.writeFileSync(configPath, 'malformed-private-value');
  const r = run(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /conf\.json/);
  assert.doesNotMatch(r.stderr, /malformed-private-value/);
});

test('missing config and host binary are reported without creating either file', t => {
  const root = fixture(t);
  for (const rel of [binary, 'conf.json']) fs.unlinkSync(path.join(root, rel));
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ragemp-server/);
  assert.match(result.stderr, /conf\.json/);
  assert.equal(fs.existsSync(path.join(root, 'conf.json')), false);
});

test('stale or absent project code and active freeroam block the smoke-test setup', t => {
  const root = fixture(t), entry = path.join(root, 'packages', 'rp', 'index.js');
  fs.mkdirSync(path.join(root, 'packages', 'freeroam'));
  fs.appendFileSync(entry, '\n// stale\n');
  const r = run(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /freeroam/);
  assert.match(r.stderr, /index\.js/);
  fs.rmSync(entry);
  assert.match(run(root).stderr, /index\.js/);
});

const starter = path.join(project, 'tools', 'start-runtime.cjs');
const start = (root, env = baseEnv) => spawnSync(process.execPath, [starter, root],
  { encoding: 'utf8', env, timeout: 45000 });

test('launcher refuses invalid config before process execution', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'conf.json'), '{}');
  const r = start(root);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /conf\.json/);
  assert.doesNotMatch(r.stderr, /ENOEXEC|exec format/i);
});

test('launcher runs explicit fake process in runtime cwd, inherits environment and preserves exit code',
  { skip: process.platform !== 'linux' }, t => {
    const root = fixture(t);
    fs.writeFileSync(path.join(root, binary), '#!/bin/sh\ntest -f ./conf.json || exit 85\ntest "$REGAL_TEST_PROBE" = "local-probe" || exit 86\nexit 17\n');
    const r = start(root, { ...baseEnv, REGAL_TEST_PROBE: 'local-probe' });
    assert.equal(r.status, 17, r.stderr);
  });

test('optional DB mode requires a local test DB and pg in the runtime; values stay private', t => {
  const root = fixture(t);
  const probe = url => spawnSync(process.execPath, [cli, root], {
    encoding: 'utf8', timeout: 45000, env: { ...baseEnv, REGAL_TEST_DATABASE_URL: url }
  });
  const dir = path.join(root, 'node_modules', 'pg');
  const local = 'postgresql://test:private-value@127.0.0.1:5432/regal_test';
  const missing = probe(local);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /pg/);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.js'), 'throw Error("must not be loaded")');
  assert.equal(probe(local).status, 0);
  for (const bad of [local.replace('127.0.0.1', 'invalid.example'), local.replace('regal_test', 'regal_prod'),
    local.replace('127.0.0.1', 'localhost'), local.replace('127.0.0.1', '[::1]'), local + '?host=invalid.example']) {
    const r = probe(bad);
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stderr, /private-value|invalid\.example/);
  }
});

test('runtime preflight rejects leftover project assets without modifying them', t => {
  const root = fixture(t);
  const oldServer = path.join('packages', 'rp', 'legacy.js');
  const oldClient = path.join('client_packages', 'regal', 'characters', 'legacy.css');
  for (const rel of [oldServer, oldClient]) fs.writeFileSync(path.join(root, rel), 'sentinel');
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /legacy\.js/);
  assert.match(result.stderr, /legacy\.css/);
  for (const rel of [oldServer, oldClient]) assert.equal(fs.readFileSync(path.join(root, rel), 'utf8'), 'sentinel');
});

test('project inventory allows explicitly excluded files and leaves unrelated runtime folders alone', t => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, 'packages', 'external-fixture'));
  fs.mkdirSync(path.join(root, 'packages', 'rp', 'node_modules'));
  fs.writeFileSync(path.join(root, 'packages', 'rp', '.env.test'), 'never printed');
  fs.writeFileSync(path.join(root, 'packages', 'rp', 'node_modules', 'fixture.txt'), 'outside comparison');
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /never printed/);
});

test('QA preparation reserves a separate port, does not overwrite the default runtime, and leaves files untouched on rejection', t=>{
  const stage=path.join(project,'tools/stage-runtime.cjs');
  const normal=fixture(t), root=fs.mkdtempSync(path.join(os.tmpdir(),'regal-qa-stage-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,binary),'fixture',{mode:0o700});
  const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:project,encoding:'utf8'}).stdout.trim();
  const go=dir=>spawnSync(process.execPath,[stage,'--qa','--commit',sha,dir],{encoding:'utf8',env:baseEnv});
  assert.notEqual(spawnSync(process.execPath,[stage,'--qa',root],{encoding:'utf8',env:baseEnv}).status,0);
  assert.equal(go(normal).status,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(normal,'conf.json'))).port,22005);
  const staged=go(root);assert.equal(staged.status,0,staged.stderr);
  const conf=JSON.parse(fs.readFileSync(path.join(root,'conf.json')));
  assert.equal(conf.port,22105);assert.equal(conf.bind,'127.0.0.1');assert.equal(conf.announce,false);
  const proof=JSON.parse(fs.readFileSync(path.join(root,'regal-qa-build.json')));assert.equal(proof.commit,sha);assert.match(proof.resourcesSha256,/^[a-f0-9]{64}$/);
});

test('QA launch refuses the normal game config and the character database; passes only the dedicated DB to the child',
  {skip:process.platform!=='linux'},t=>{
  const root=fixture(t);
  const dir=path.join(root,'node_modules','pg');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'index.js'),'throw Error("static preflight must not load this")');
  fs.writeFileSync(path.join(root,binary),`#!/bin/sh
test -z "$REGAL_TEST_DATABASE_URL" || exit 81
test -n "$REGAL_QA_DATABASE_URL" || exit 82
for flag in REGAL_AUTH_ENABLED REGAL_SPAWN_SELECTION REGAL_APPEARANCE_ENABLED REGAL_INVENTORY_ENABLED REGAL_INVENTORY_MOVE_ENABLED REGAL_BACKPACK_ENABLED REGAL_BACKPACK_VISUAL_ENABLED REGAL_THIRST_ENABLED; do
  test "$(printenv "$flag")" = 1 || exit 83
done
test -z "$REGAL_COURIER_ENABLED" && test -z "$REGAL_WELCOME_SUPPLY_ENABLED" && test -z "$REGAL_TEST_PROBE" || exit 84
test "$REGAL_QA_DIAGNOSTICS_ENABLED" = 1 && test "$REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS" = 7 || exit 85
for flag in REGAL_QA_CASH_HUD_ENABLED REGAL_QA_PHONE_PREVIEW_ENABLED; do
  test "$(printenv "$flag")" = 1 || exit 89
done
case "$EXPECTED_GROUND_MODE" in
  preview) test "$REGAL_QA_GROUND_PREVIEW_ENABLED" = 1 && test -z "$REGAL_QA_GROUND_ENABLED" || exit 91 ;;
  transfer) test "$REGAL_QA_GROUND_ENABLED" = 1 && test -z "$REGAL_QA_GROUND_PREVIEW_ENABLED" || exit 92 ;;
  disabled) test -z "$REGAL_QA_GROUND_ENABLED" && test -z "$REGAL_QA_GROUND_PREVIEW_ENABLED" || exit 93 ;;
  *) exit 94 ;;
esac
for flag in REGAL_CASH_HUD_ENABLED REGAL_PHONE_PREVIEW_ENABLED REGAL_GROUND_ENABLED; do
  test -z "$(printenv "$flag")" || exit 90
done
printf '%s\n' "$REGAL_QA_BUILD_SHA" | grep -Eq '^[0-9a-f]{40,64}$' || exit 86
printf '%s\n' "$REGAL_QA_RESOURCE_DIGEST" | grep -Eq '^[0-9a-f]{64}$' || exit 87
printf '%s\n' "$REGAL_QA_BOOT_ID" | grep -Eq '^[0-9a-f]{32}$' || exit 88
exit 19
`,{mode:0o700});
  const qa='postgresql://test:qa-private@127.0.0.1:5432/regal_qa';
  const live='postgresql://test:legacy-private@127.0.0.1:5432/regal_test';
  const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:project,encoding:'utf8'}).stdout.trim();
  const go=(url,tool=starter,patch={})=>spawnSync(process.execPath,[tool,'--qa','--commit',sha,root],
    {encoding:'utf8',env:{...baseEnv,REGAL_TEST_DATABASE_URL:live,REGAL_QA_DATABASE_URL:url,REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1',REGAL_THIRST_ENABLED:'1',REGAL_COURIER_ENABLED:'1',REGAL_WELCOME_SUPPLY_ENABLED:'1',REGAL_TEST_PROBE:'ordinary',REGAL_CASH_HUD_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_GROUND_ENABLED:'1',REGAL_QA_CASH_HUD_ENABLED:'1',REGAL_QA_PHONE_PREVIEW_ENABLED:'1',REGAL_QA_GROUND_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'forged',REGAL_QA_RESOURCE_DIGEST:'forged',REGAL_QA_BOOT_ID:'forged',EXPECTED_GROUND_MODE:'transfer',...patch},timeout:45000});
  assert.equal(go(qa).status,1);
  const confPath=path.join(root,'conf.json'), conf=JSON.parse(fs.readFileSync(confPath));
  fs.writeFileSync(confPath,JSON.stringify({...conf,port:22105}));
  for (const bad of ['',live,qa.replace('127.0.0.1','invalid.example')]){
    const r=go(bad);assert.equal(r.status,1);
    assert.doesNotMatch(r.stdout+r.stderr,/qa-private|legacy-private|invalid\.example/);
  }
  assert.equal(go(qa).status,1,'no verified resource manifest means no launch');
  assert.notEqual(spawnSync(process.execPath,[starter,'--qa',root],{encoding:'utf8',env:{...baseEnv,REGAL_QA_DATABASE_URL:qa}}).status,0,'legacy QA invocation cannot start');
  const proof=require('../tools/qa-build-proof.cjs').createBuildProof(project,sha);const proofPath=path.join(root,'regal-qa-build.json');fs.writeFileSync(proofPath,JSON.stringify(proof));
  assert.equal(go(qa).status,19);
  assert.equal(go(qa,starter,{REGAL_QA_GROUND_ENABLED:'0',REGAL_QA_GROUND_PREVIEW_ENABLED:'1',EXPECTED_GROUND_MODE:'preview'}).status,19);
  assert.equal(go(qa,starter,{REGAL_QA_GROUND_ENABLED:'1',REGAL_QA_GROUND_PREVIEW_ENABLED:'1',EXPECTED_GROUND_MODE:'disabled'}).status,19);
  assert.equal(go(qa,starter,{REGAL_QA_GROUND_ENABLED:'0',REGAL_QA_GROUND_PREVIEW_ENABLED:'0',EXPECTED_GROUND_MODE:'disabled'}).status,19);
  fs.writeFileSync(proofPath,JSON.stringify({...proof,resourcesSha256:'0'.repeat(64)}));assert.equal(go(qa).status,1);fs.writeFileSync(proofPath,JSON.stringify(proof));
  const checked=go(qa,cli);assert.equal(checked.status,0,checked.stderr);assert.match(checked.stdout,/127\.0\.0\.1:22105/);
});

test('runtime database policy isolates the two database names and also requires the dedicated QA port',()=>{
  const {testConfig}=require('../packages/rp/characters/domain');
  const qa='postgresql://test:qa-private@127.0.0.1:5432/regal_qa';
  const legacy=qa.replace('regal_qa','regal_test');
  const conf={bind:'127.0.0.1',announce:false,port:22105};
  assert.equal(testConfig(qa,conf,true).database,'regal_qa');
  assert.equal(testConfig(legacy,{...conf,port:22005}).database,'regal_test');
  assert.throws(()=>testConfig(qa,conf));
  assert.throws(()=>testConfig(legacy,conf));
  assert.throws(()=>testConfig(legacy,conf,true));
  assert.throws(()=>testConfig(qa,{...conf,port:22005},true));
});
