'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const test=require('node:test');
const python=process.platform==='win32'?'python':'python3';
const root=path.resolve(__dirname,'../tools/regal-qa');
function verify(args,cwd){
  const r=spawnSync(python,['-m','unittest',...args],{cwd,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,
    env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.ifError(r.error);
  const output=(r.stdout||'')+(r.stderr||'');
  assert.equal(r.status,0,output);
  assert.match(output,/Ran [1-9][0-9]* tests?/, 'QA Python suite did not execute any test');
  assert.match(output,/\bOK\b/,output);
}
test('Pulse 3.2 exact report and queue offline Python contracts run in ordinary CI',()=>{
  verify(['-v','test_pulse_summary','test_pulse_queue','test_pulse_local_report','test_pulse_cloud_receipt'],root);
});
test('historical isolated QA Python evidence and scenarios remain compatible',()=>{
  verify(['discover','-v','-s','windows'],root);
});
