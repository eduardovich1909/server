'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const registry=()=>require('../packages/rp/vehicles/ownership');

async function fixtures(t){
  const db=new PGlite();
  t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:async fn=>db.transaction(fn)};
  await migrate(c);
  const a=new Store(c);
  const alice=await a.create('alice','first','Анна','Зорина');
  const alt=await a.create('alice','second','Лена','Зорина');
  const bob=await a.create('bob','first','Борис','Денисов');
  return {c,alice,alt,bob};
}

test('migration is explicit, repeatable and has a small real model set',async t=>{
  const {c}=await fixtures(t);
  const version=async()=>(await c.query('SELECT version FROM regal_migrations WHERE version=46')).rows.length;
  assert.equal(await version(),0);
  const o=registry();
  await o.prepareOwnership(c);
  await o.prepareOwnership(c);
  assert.equal(await version(),1);
  assert.deepEqual((await o.catalog(c)).map(x=>x.model),['blista','futo','sultan']);
});

test('server receipt is exactly-once and ownership is scoped to account and selected character',async t=>{
  const {c,alice,alt,bob}=await fixtures(t),o=registry();
  await o.prepareOwnership(c);
  const input={owner:'alice',characterId:alice.id,acquisitionKey:'dealer:70',model:'sultan'};
  assert.deepEqual(await o.listOwned(c,'alice',alice.id),{vehicles:[],nextCursor:null});
  const first=await o.recordAcquisition(c,input);
  assert.equal(first.code,'recorded');
  assert.match(first.vehicle.id,/^[1-9][0-9]*$/);
  assert.deepEqual(Object.keys(first.vehicle).sort(),['id','label','model']);
  assert.deepEqual(await o.recordAcquisition(c,input),{code:'replayed',vehicle:first.vehicle});
  assert.deepEqual(await o.recordAcquisition(c,{...input,model:'futo'}),{code:'conflict'});
  assert.deepEqual(await o.recordAcquisition(c,{...input,owner:'bob'}),{code:'denied'});
  assert.deepEqual(await o.recordAcquisition(c,{...input,owner:'bob',characterId:bob.id}),{code:'conflict'});
  assert.deepEqual(await o.recordAcquisition(c,{...input,acquisitionKey:'dealer:71',model:'not_in_catalog'}),{code:'model'});
  assert.equal(await o.listOwned(c,'bob',alice.id),null);
  assert.equal(await o.readOwned(c,'alice',alt.id,first.vehicle.id),null);
  assert.equal(await o.readOwned(c,'bob',bob.id,first.vehicle.id),null);
  assert.deepEqual(await o.readOwned(c,'alice',alice.id,first.vehicle.id),first.vehicle);
  assert.deepEqual(await o.listOwned(c,'alice',alice.id),{vehicles:[first.vehicle],nextCursor:null});
});

test('recordInTransaction rolls back alongside its caller and lists bounded stable pages',async t=>{
  const {c,alice}=await fixtures(t),o=registry();
  await o.prepareOwnership(c);
  const input={owner:'alice',characterId:alice.id,acquisitionKey:'deal:rollback',model:'blista'};
  await assert.rejects(c.tx(async tx=>{
    assert.equal((await o.recordInTransaction(tx,input)).code,'recorded');
    throw new Error('transaction rollback requested by caller');
  }),/transaction rollback/);
  assert.deepEqual(await o.listOwned(c,'alice',alice.id),{vehicles:[],nextCursor:null});
  assert.equal((await o.recordAcquisition(c,input)).code,'recorded');
  for(let i=1;i<=26;i++)assert.equal((await o.recordAcquisition(c,{...input,acquisitionKey:'deal:page:'+i})).code,'recorded');
  const first=await o.listOwned(c,'alice',alice.id);
  const second=await o.listOwned(c,'alice',alice.id,first.nextCursor);
  assert.equal(first.vehicles.length,25);
  assert.equal(second.vehicles.length,2);
  assert.equal(second.nextCursor,null);
  assert.equal(new Set([...first.vehicles,...second.vehicles].map(x=>x.id)).size,27);
  assert.equal(await o.listOwned(c,'alice',alice.id,'9223372036854775808'),null);
});
