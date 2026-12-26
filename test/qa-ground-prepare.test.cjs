'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepareNearby}=require('../tools/qa-ground-prepare.cjs');
const sha='a'.repeat(40),digest='b'.repeat(64);
const env={REGAL_QA_DATABASE_URL:'postgres://qa_fixture@127.0.0.1/regal_qa',REGAL_QA_EXPECTED_ROLE:'qa_fixture',REGAL_QA_GROUND_PREPARE:'1'};
const identity={database:'regal_qa',role:'qa_fixture',sessionRole:'qa_fixture',restricted:true,isolated:true,loopback:true,writable:true};
const schema={base:true,marked:false,items:false,receipts:false};
function fixture(){
 const calls=[];let installed=false;
 const f={args:['--qa','--commit',sha,'--prepare-ground-45'],env:{...env},verifyTarget:async()=>({config:{bind:'127.0.0.1',announce:false,port:22105},proof:{commit:sha,resourcesSha256:digest,version:1,fileCount:50}}),
  expectedDigest:digest,confirmOffline:async()=>true,
  connect:async config=>{calls.push('connect');assert.equal(config.database,'regal_qa');assert.equal(config.user,'qa_fixture');return {async query(sql,params){
   calls.push(sql);
   if(sql.includes('current_database()'))return {rows:[{...f.identity}]};
   if(sql.includes('AS marked'))return {rows:[{...f.schema,...(installed?{marked:true,items:true,receipts:true}:{})}]};
   if(sql==='SELECT version FROM regal_migrations WHERE version=40'||sql==='SELECT version FROM regal_migrations WHERE version=41')return {rows:[{version:40}]};
   if(sql==='SELECT version FROM regal_migrations WHERE version=45')return {rows:[]};
   if(sql==='INSERT INTO regal_migrations(version) VALUES(45)')installed=true;
   return {rows:[]};
  },async end(){calls.push('end');}};},identity:{...identity},schema:{...schema},calls};
 return f;
}
test('explicit isolated proof and existing prerequisites run the actual one-shot migration45 inside one transaction',async()=>{
 const f=fixture();assert.deepEqual(await prepareNearby(f),{status:'prepared'});
 assert.equal(f.calls.filter(x=>x==='BEGIN').length,1);assert.equal(f.calls.filter(x=>x==='COMMIT').length,1);
 assert.ok(f.calls.some(x=>x.startsWith('CREATE TABLE regal_ground_items')));
 assert.ok(f.calls.some(x=>x.startsWith('CREATE TABLE regal_ground_receipts')));
 assert.equal(f.calls.some(x=>x.includes('INSERT INTO regal_inventory_slots')),false);
 assert.equal(f.calls.at(-1),'end');
});
test('default, mixed profile, target mismatch or no offline consent never connects',async()=>{
 for(const patch of [{args:['--qa']},{env:{...env,REGAL_QA_GROUND_PREPARE:'0'}},{env:{...env,regal_test_database_url:'anything'}},{env:{...env,REGAL_QA_DATABASE_URL:env.REGAL_QA_DATABASE_URL.replace('regal_qa','regal_test')}},{env:{...env,REGAL_QA_EXPECTED_ROLE:'other'}},{env:{...env,REGAL_QA_GROUND_ENABLED:'1'}},{expectedDigest:'c'.repeat(64)},{verifyTarget:async()=>null},{confirmOffline:async()=>false}]){
  const f=fixture();Object.assign(f,patch);assert.equal((await prepareNearby(f)).status,'blocked');assert.deepEqual(f.calls,[]);
 }
});
test('actual role/database mismatch, non-isolated privileges or missing/partial schema roll back without DDL',async()=>{
 for(const patch of [{identity:{...identity,database:'regal_test'}},{identity:{...identity,role:'other'}},{identity:{...identity,sessionRole:'other'}},{identity:{...identity,restricted:false}},{identity:{...identity,isolated:false}},{identity:{...identity,loopback:false}},{schema:{...schema,base:false}},{schema:{...schema,items:true}},{schema:{...schema,marked:true}}]){
  const f=fixture();Object.assign(f,patch);assert.equal((await prepareNearby(f)).status,'blocked');assert.ok(f.calls.includes('ROLLBACK'));assert.equal(f.calls.some(x=>x.startsWith('CREATE')),false);
 }
});
test('already complete schema is read-only; revoked offline proof before commit rolls back',async()=>{
 const f=fixture();f.schema={...schema,marked:true,items:true,receipts:true};assert.deepEqual(await prepareNearby(f),{status:'already-prepared'});assert.equal(f.calls.some(x=>x.startsWith('CREATE')),false);
 const g=fixture();let n=0;g.confirmOffline=async()=>++n===1;assert.deepEqual(await prepareNearby(g),{status:'blocked'});assert.ok(g.calls.includes('ROLLBACK'));assert.equal(g.calls.includes('COMMIT'),false);
});
test('lost COMMIT response is unknown, never retried; cleanup failure cannot falsely report blocked',async()=>{
 const f=fixture(),connect=f.connect;f.connect=async config=>{
  const c=await connect(config),q=c.query;
  c.query=async(sql,...a)=>{const out=await q(sql,...a);if(sql==='COMMIT')throw Error('connection lost');return out;};return c;
 };
 assert.deepEqual(await prepareNearby(f),{status:'unknown'});assert.equal(f.calls.filter(x=>x==='COMMIT').length,1);
 const g=fixture(),other=g.connect;g.identity.role='unexpected';g.connect=async config=>{
  const c=await other(config);c.end=async()=>{throw Error('close failed');};return c;
 };
 assert.deepEqual(await prepareNearby(g),{status:'unknown'});
});
