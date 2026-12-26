'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../packages/rp');
const flags=require('../packages/rp/gameplay-flags.json');
const fixed=new Set(['REGAL_AUTH_ENABLED','REGAL_APPEARANCE_ENABLED','REGAL_INVENTORY_ENABLED',
  'REGAL_INVENTORY_MOVE_ENABLED']);
const reserved=/_(?:ADMIN|AUTH|DATABASE|DB|DEBUG|ROOT|SECRET|TOKEN|PASSWORD|ACCESS|PUBLIC|NETWORK|SSH|BYPASS|DEV|CHEAT|MIGRATION|RESET|QA|MONITOR|PULSE)_/;
function validate(values,used){
  assert.ok(values && typeof values==='object' && !Array.isArray(values));
  for(const [key,value] of Object.entries(values)){
    assert.ok(/^REGAL_[A-Z][A-Z0-9_]*_ENABLED$/.test(key) && !reserved.test(key) && !fixed.has(key),key);
    assert.equal(typeof value,'boolean',key);
  }
  assert.deepEqual(Object.keys(values).sort(),[...used].filter(k=>!reserved.test(k)&&!fixed.has(k)).sort(),
    'Update packages/rp/gameplay-flags.json for each new or retired gameplay switch');
}
test('cloud gameplay options match the released server switches',()=>{
  const keys=new Set();
  for(const name of fs.readdirSync(root,{recursive:true})){
    if(!name.endsWith('.js'))continue;
    const source=fs.readFileSync(path.join(root,name),'utf8');
    for(const key of source.match(/\bREGAL_[A-Z][A-Z0-9_]*_ENABLED\b/g)||[])keys.add(key);
  }
  validate(flags,keys);
});
test('new switches need an explicit choice and cannot carry credentials or change auth',()=>{
  const key='REGAL_EXAMPLE_ENABLED';
  for(const value of [true,false])validate({[key]:value},[key]);
  for(const invalid of [{},{[key]:'1'},{[key]:true,REGAL_AUTH_ENABLED:false},{[key]:true,REGAL_ADMIN_ENABLED:true},{[key]:true,REGAL_MONITOR_ENABLED:true},{[key]:true,REGAL_MONITOR_STOP_ENABLED:true},{[key]:true,REGAL_PULSE_ENABLED:true},{REGAL_TEST_DATABASE_URL:'secret'}]){
    assert.throws(()=>validate(invalid,[key]));
  }
});
