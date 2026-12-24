'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {inspect}=require('../tools/check-dealer-profile.cjs');
// Synthetic fixture: configuration coverage only, not a GTA location.
const point={x:2500,y:1000,z:30,dimension:0};
const scene={id:'premium',preview:{...point,x:2510,heading:90},camera:{...point,x:2510,y:1012,z:33,fov:45},target:{...point,x:2510,z:31}};
const env={REGAL_AUTH_ENABLED:'1',REGAL_DEALER_ENABLED:'1',REGAL_COURIER_ENABLED:'0',REGAL_WELCOME_SUPPLY_ENABLED:'0',REGAL_TEST_DATABASE_URL:'postgres://test:private-fixture@127.0.0.1/regal_test',REGAL_DEALER_LOCATIONS:JSON.stringify([{id:'premium',point,models:['blista','futo']}])};
const config={bind:'127.0.0.1',announce:false,port:22005,'enable-nodejs':true};
test('dealer preflight distinguishes optional cash-only from complete scene configuration, never native acceptance',()=>{
 assert.deepEqual(inspect(env,config),{configReady:true,sceneProfileReady:false,nativeAccepted:false,mode:'cash-only',issues:[]});
 assert.deepEqual(inspect({...env,REGAL_DEALER_SCENES:JSON.stringify([scene])},config),{configReady:true,sceneProfileReady:true,nativeAccepted:false,mode:'scene',issues:[]});
});
test('dealer preflight rejects invalid explicit scene, unsafe profile, incomplete dependencies and no flags; sanitized diagnostics',()=>{
 for(const [e,c,expected] of [
  [{...env,REGAL_DEALER_SCENES:'[]'},config,'dealer-profile'],
  [env,{...config,announce:true},'closed-config'],
  [env,{...config,'enable-nodejs':false},'closed-config'],
  [{...env,REGAL_TEST_DATABASE_URL:'postgres://a:x@127.0.0.1/regal'},config,'closed-config'],
  [{...env,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'private-id'},config,'qa-disabled'],
  [{...env,REGAL_WELCOME_SUPPLY_ENABLED:'1'},config,'welcome-disabled'],
  [{...env,REGAL_COURIER_ENABLED:'1'},config,'trial-disabled'],
  [{...env,REGAL_DEALER_ENABLED:'0'},config,'flag:REGAL_DEALER_ENABLED'],
  [{...env,REGAL_GARAGE_ENABLED:'yes'},config,'flag-value:REGAL_GARAGE_ENABLED'],
  [{...env,REGAL_DELIVERY_ORDERS_ENABLED:'1'},config,'inventory-required'],
  [{...env,REGAL_DEALER_LOCATIONS:'malformed private-fixture'},config,'dealer-locations']
 ]){
  const r=inspect(e,c);assert.equal(r.configReady,false,expected);assert.equal(r.sceneProfileReady,false);assert.equal(r.nativeAccepted,false);assert.ok(r.issues.includes(expected),JSON.stringify(r));assert.ok(!JSON.stringify(r).includes('private'));
 }
});
test('CLI reads only explicit configuration and never prints credentials or accepts malformed input',()=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'regal-dealer-profile-'));
 try{
  const file=path.join(dir,'conf.json');fs.writeFileSync(file,JSON.stringify(config));
  const run=(args,e=env)=>spawnSync(process.execPath,[path.join(__dirname,'../tools/check-dealer-profile.cjs'),...args],{env:e,encoding:'utf8'});
  const valid=run([file]);assert.equal(valid.status,0);assert.equal(JSON.parse(valid.stdout).nativeAccepted,false);assert.ok(!valid.stdout.includes('private-fixture'));
  const invalid=run([file],{...env,REGAL_DEALER_SCENES:'private-secret'});assert.equal(invalid.status,1);assert.ok(!invalid.stdout.includes('private-secret'));
  const missing=run([]);assert.equal(missing.status,1);assert.deepEqual(JSON.parse(missing.stdout).issues,['config-file']);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
