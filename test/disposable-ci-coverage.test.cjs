'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
test('every opt-in real PostgreSQL regression has an explicit CI inventory entry',()=>{
 const workflow=fs.readFileSync(path.join(root,'.github/workflows/test.yml'),'utf8');
 const steps=workflow.replace(/^\s*#.*$/gm,'').split(/^      - (?:name:|uses:)/m);
 const missing=[];
 for(const name of fs.readdirSync(__dirname).filter(n=>n.endsWith('.test.cjs')&&n!=='disposable-ci-coverage.test.cjs')){
  const source=fs.readFileSync(path.join(__dirname,name),'utf8');
  for(const key of new Set(source.match(/\bREGAL_DISPOSABLE_[A-Z_]*PG_URL\b/g)||[])){
   // The exact fixture variable and its test file must be named, not merely
   // the generic npm test command (which skips without opt-in).
   if(!steps.some(step=>new RegExp('\\b'+key+'\\b').test(step)&&step.includes('test/'+name)))missing.push(name+': '+key);
  }
 }
 assert.deepEqual(missing,[]);
});
