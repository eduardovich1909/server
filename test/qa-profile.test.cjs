'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runtimeEnv}=require('../packages/rp/characters/qa-profile');
const qa='postgresql://fixture:qa-private@127.0.0.1:5432/regal_qa',ordinary='postgresql://fixture:ordinary-private@127.0.0.1:5432/regal_test';
const core={REGAL_AUTH_ENABLED:'1',REGAL_SPAWN_SELECTION:'1',REGAL_APPEARANCE_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1'};
test('QA child receives only dedicated validated REGAL profile, never inherited ordinary or unrelated feature settings',()=>{
  const source={PATH:'fixture-path',REGAL_TEST_DATABASE_URL:ordinary,REGAL_QA_DATABASE_URL:qa,REGAL_AUTH_ENABLED:'0',REGAL_APPEARANCE_ENABLED:'0',
    REGAL_COURIER_ENABLED:'1',REGAL_COURIER_ROUTE:'ordinary-fixture',REGAL_GARAGE_ENABLED:'1',REGAL_CASH_HUD_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',
    REGAL_WELCOME_SUPPLY_ENABLED:'1',REGAL_DEALER_ENABLED:'1',REGAL_UNRECOGNIZED:'fixture',regal_test_database_url:ordinary,
    REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1',REGAL_THIRST_ENABLED:'1',
    REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8'};
  const before={...source},child=runtimeEnv(source,true);
  assert.deepEqual(child,{PATH:'fixture-path',REGAL_QA_DATABASE_URL:qa,...core,REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1',REGAL_THIRST_ENABLED:'1',
    REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8'});
  assert.deepEqual(source,before);
});
test('only exact supported optional binary switches, explicit diagnostic pair, validated dedicated URL',()=>{
  const child=runtimeEnv({REGAL_QA_DATABASE_URL:ordinary,REGAL_BACKPACK_ENABLED:'0',REGAL_BACKPACK_VISUAL_ENABLED:'1',REGAL_THIRST_ENABLED:'yes',
    REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,other'},true);
  assert.deepEqual(child,{...core,REGAL_BACKPACK_ENABLED:'0',REGAL_BACKPACK_VISUAL_ENABLED:'0',REGAL_THIRST_ENABLED:'0'});
  assert.deepEqual(runtimeEnv({REGAL_QA_DATABASE_URL:qa,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7'},true),
    {REGAL_QA_DATABASE_URL:qa,...core,REGAL_BACKPACK_ENABLED:'0',REGAL_BACKPACK_VISUAL_ENABLED:'0',REGAL_THIRST_ENABLED:'0'});
  assert.equal(runtimeEnv({REGAL_QA_DATABASE_URL:qa,REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},true).REGAL_QA_DIAGNOSTICS_ENABLED,undefined);
});
test('ordinary runtime retains existing flags exactly and removes only existing isolated QA settings',()=>{
  const source={PATH:'fixture-path',REGAL_TEST_DATABASE_URL:ordinary,REGAL_GARAGE_ENABLED:'1',REGAL_TEST_PROBE:'fixture',REGAL_QA_DATABASE_URL:qa,
    REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7'};
  assert.deepEqual(runtimeEnv(source,false),{PATH:'fixture-path',REGAL_TEST_DATABASE_URL:ordinary,REGAL_GARAGE_ENABLED:'1',REGAL_TEST_PROBE:'fixture'});
  assert.equal(source.REGAL_QA_DATABASE_URL,qa);
  const mixed={PATH:'fixture-path',REGAL_TEST_DATABASE_URL:ordinary,regal_garage_enabled:'1',regal_qa_database_url:qa,Regal_Qa_Diagnostics_Enabled:'1',regal_QA_DIAGNOSTICS_account_IDS:'7',Regal_Qa_Build_Sha:'a'.repeat(40),regal_qa_resource_digest:'b'.repeat(64),REGAL_qa_BOOT_id:'c'.repeat(32)};
  assert.deepEqual(runtimeEnv(mixed,false),{PATH:'fixture-path',REGAL_TEST_DATABASE_URL:ordinary,regal_garage_enabled:'1'});
});

test('an explicitly disabled release-manifest feature cannot be enabled by QA input',()=>{
  // Isolated module evaluation: simulate a future release manifest disabling
  // these flags without mutating the actual module cache or committed manifest.
  const fs=require('node:fs'),vm=require('node:vm'),file=require.resolve('../packages/rp/characters/qa-profile');
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(file,'utf8'),{module,require:name=>{
    assert.equal(name,'../gameplay-flags.json');
    return {REGAL_BACKPACK_ENABLED:false,REGAL_BACKPACK_VISUAL_ENABLED:true,REGAL_THIRST_ENABLED:false};
  }});
  const child=module.exports.runtimeEnv({REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1',REGAL_THIRST_ENABLED:'1'},true);
  assert.equal(child.REGAL_BACKPACK_ENABLED,'0');
  assert.equal(child.REGAL_BACKPACK_VISUAL_ENABLED,'0');
  assert.equal(child.REGAL_THIRST_ENABLED,'0');
});
