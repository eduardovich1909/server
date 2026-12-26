'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBrightnessPreference,brightnessCss}=require('../client_packages/regal/phone/settings-contract');
const KEY='regalPhoneAppearanceV1';

test('local display preference reads only one fixed key, default never writes',()=>{
 const storage={data:{unrelated:{private:true}},flush(){assert.fail('read must not flush');}};
 const prefs=createBrightnessPreference(storage,()=>true);
 assert.deepEqual(prefs.read(),{status:'default',brightness:100});
 assert.deepEqual(storage.data,{unrelated:{private:true}});
 assert.equal(brightnessCss(100),'brightness(1)');
 assert.equal(brightnessCss(50),'brightness(0.5)');
 for(const bad of [0,49,101,NaN,Infinity,50.5,'50',true,null,{}])assert.equal(brightnessCss(bad),null);
});

test('explicit valid save requests documented flush, no invented durable receipt',()=>{
 let flushes=0;const storage={data:{unrelated:1},flush(){flushes++;}};
 const prefs=createBrightnessPreference(storage,()=>true);
 assert.deepEqual(prefs.save(75),{status:'requested',brightness:75});
 assert.deepEqual(storage.data,{unrelated:1,[KEY]:{version:1,brightness:75}});
 assert.equal(flushes,1);
 assert.deepEqual(createBrightnessPreference(storage,()=>true).read(),{status:'known',brightness:75});
 assert.deepEqual(prefs.save(75),{status:'unchanged',brightness:75});assert.equal(flushes,1);
});

test('malformed or revoked scope never overwrites unknown values',()=>{
 for(const bad of [null,{},[],{version:2,brightness:70},{version:1,brightness:49},{version:1,brightness:70,dnd:true}]){
  const storage={data:{[KEY]:bad},flush(){assert.fail('unknown must not be overwritten');}};
  const prefs=createBrightnessPreference(storage,()=>true);
  assert.deepEqual(prefs.read(),{status:'unavailable'});assert.deepEqual(prefs.save(75),{status:'unavailable'});assert.equal(storage.data[KEY],bad);
 }
 const storage={data:{},flush(){assert.fail('revoked scope must not write');}},prefs=createBrightnessPreference(storage,()=>false);
 assert.deepEqual(prefs.read(),{status:'unavailable'});assert.deepEqual(prefs.save(70),{status:'unavailable'});assert.deepEqual(storage.data,{});
 assert.deepEqual(createBrightnessPreference({},()=>true).read(),{status:'unavailable'});
});

test('flush exception is unknown, neither rollback nor automatic repeat',()=>{
 let calls=0;const storage={data:{},flush(){calls++;throw Error('private storage error');}};
 const prefs=createBrightnessPreference(storage,()=>true);
 assert.deepEqual(prefs.save(75),{status:'unknown'});assert.equal(calls,1);
 assert.deepEqual(prefs.save(75),{status:'unknown'});assert.equal(calls,1);
 assert.deepEqual(prefs.read(),{status:'unknown'});
});

test('invalid requests and scope change during native write/flush remain fail-closed',()=>{
 let current=true,calls=0;const storage={data:{},flush(){calls++;current=false;}},prefs=createBrightnessPreference(storage,()=>current);
 assert.deepEqual(prefs.save('75'),{status:'unavailable'});assert.equal(calls,0);
 assert.deepEqual(prefs.save(75),{status:'unknown'});assert.equal(calls,1);
 assert.deepEqual(prefs.read(),{status:'unavailable'});
});
