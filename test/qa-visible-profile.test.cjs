'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {options}=require('../packages/rp/qa/features');
const {runtimeEnv}=require('../packages/rp/characters/qa-profile');
const qa='postgres://fixture@127.0.0.1/regal_qa',config={bind:'127.0.0.1',announce:false,port:22105};
const valid={REGAL_AUTH_ENABLED:'1',REGAL_QA_DATABASE_URL:qa,REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)};
const flags={cash:'REGAL_QA_CASH_HUD_ENABLED',phone:'REGAL_QA_PHONE_PREVIEW_ENABLED',ground:'REGAL_QA_GROUND_ENABLED',groundPreview:'REGAL_QA_GROUND_PREVIEW_ENABLED'};
test('only explicit QA feature + dedicated DB, diagnostic owner list and wrapper build identity permit exact authenticated test owners',()=>{
 for(const [feature,flag] of Object.entries(flags)){
  const env={...valid,[flag]:'1'};const p=options(env,config,feature);assert.ok(p);assert.equal(p.allows('account:7'),true);assert.equal(p.allows('account:8'),true);for(const wrong of ['account:07','account:9','7',null,{}])assert.equal(p.allows(wrong),false);
  for(const patch of [{[flag]:'0'},{REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},{REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},{REGAL_QA_DIAGNOSTICS_ENABLED:'0'},{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8\n'},{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'9999999999'},{REGAL_QA_BOOT_ID:'forged'},{REGAL_QA_BUILD_SHA:undefined},{REGAL_AUTH_ENABLED:'0'}])assert.equal(options({...env,...patch},config,feature),null);
  for(const bad of [{...config,port:22005},{...config,announce:true},{...config,bind:'0.0.0.0'}])assert.equal(options(env,bad,feature),null);
 }
 assert.equal(options(valid,config,'unexpected'),null);
});
test('QA wrapper strips ordinary feature requests and forged proof, forwards only explicit dedicated options for validated QA diagnostics; ordinary strips new QA keys in any casing',()=>{
 const inputs={...valid,REGAL_CASH_HUD_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_GROUND_ENABLED:'1',...Object.fromEntries(Object.values(flags).map(k=>[k,'1']))};
 const child=runtimeEnv({...inputs,[flags.ground]:'0'},true);for(const k of [flags.cash,flags.phone,flags.groundPreview])assert.equal(child[k],'1');assert.equal(child[flags.ground],undefined);for(const k of ['REGAL_CASH_HUD_ENABLED','REGAL_PHONE_PREVIEW_ENABLED','REGAL_GROUND_ENABLED','REGAL_QA_BUILD_SHA','REGAL_QA_RESOURCE_DIGEST','REGAL_QA_BOOT_ID'])assert.equal(child[k],undefined);
 for(const patch of [{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},{REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'9999999999'},{REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},{REGAL_QA_DIAGNOSTICS_ENABLED:'0'}])for(const k of Object.values(flags))assert.equal(runtimeEnv({...inputs,...patch},true)[k],undefined);
 const ordinary=runtimeEnv({...inputs,regal_qa_cash_hud_enabled:'1',regal_qa_ground_preview_enabled:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},false);for(const k of [...Object.values(flags),'regal_qa_cash_hud_enabled','regal_qa_ground_preview_enabled'])assert.equal(ordinary[k],undefined);assert.equal(ordinary.REGAL_GROUND_ENABLED,'1');
});

test('conflicting QA transfer and preview are both denied in raw boot and wrapper, not downgraded to transfers',()=>{
 const env={...valid,[flags.ground]:'1',[flags.groundPreview]:'1',[flags.phone]:'1'};
 for(const name of ['ground','groundPreview']){
  assert.equal(options(env,config,name),null);
  assert.equal(runtimeEnv(env,true)[flags[name]],undefined);
 }
 assert.equal(runtimeEnv(env,true)[flags.phone],'1');
 assert.equal(runtimeEnv({...env,[flags.groundPreview]:'0'},true)[flags.ground],'1');
 assert.equal(runtimeEnv(valid,true)[flags.groundPreview],undefined);
});
