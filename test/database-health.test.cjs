'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../packages/rp/characters');
function fixture(){const queries=[];let result={rows:[{ok:1}]},migration=0;class Pool{on(){}query(q){queries.push(q);if(result instanceof Error)return Promise.reject(result);return Promise.resolve(result)}end(){return Promise.resolve()}}const mod={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'database.js'),'utf8'),{module:mod,exports:mod.exports,require:k=>k==='pg'?{Pool}:k==='./store'?{Store:class{},migrate:()=>{migration++;throw Error('unexpected migration')}}:k==='./domain'?require(path.join(root,'domain')):require(k),console:{error(){}}});
 return {db:mod.exports.connect('postgres://fixture@127.0.0.1/regal_test',{bind:'127.0.0.1',announce:false,port:22005}),queries,set:v=>result=v,migrations:()=>migration};}
test('monitor DB probe is read-only, strict and does not initialize schema',async()=>{const f=fixture();assert.equal(await f.db.health(),true);assert.equal(f.queries.length,1);assert.equal(f.queries[0].text,'SELECT 1 AS ok');assert.equal(f.queries[0].query_timeout,1000);assert.equal(f.migrations(),0);f.set({rows:[{ok:'1'}]});assert.equal(await f.db.health(),false);f.set(Error('private fixture'));assert.equal(await f.db.health(),false);assert.equal(f.migrations(),0)});

test('optional synchronous transaction guard runs after callback and before actual COMMIT, revocation rolls back',async()=>{
  const queries=[],released=[],marker=Error('scope revoked');let guardCalls=0;
  const client={query:async q=>{queries.push(q);return {rows:[]};},release:discard=>released.push(discard)};
  class Pool{on(){}async connect(){return client;}}
  class Store{constructor(connection){this.connection=connection;}}
  const mod={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'database.js'),'utf8'),{module:mod,exports:mod.exports,require:k=>k==='pg'?{Pool}:k==='./store'?{Store,migrate:async()=>{}}:k==='./domain'?require(path.join(root,'domain')):require(k),console:{error(){}}});
  const db=mod.exports.connect('postgres://fixture@127.0.0.1/regal_test',{bind:'127.0.0.1',announce:false,port:22005}),c=(await db.store()).connection;
  await assert.rejects(c.tx(async tx=>{await tx.query('mutation');return 1;},()=>{guardCalls++;throw marker;}),e=>e===marker);
  assert.equal(guardCalls,1);assert.deepEqual(queries,['BEGIN','mutation','ROLLBACK']);assert.deepEqual(released,[false]);
  assert.equal(await c.tx(async tx=>{await tx.query('normal');return 2;}),2);
  assert.deepEqual(queries.slice(3),['BEGIN','normal','COMMIT']);
});
