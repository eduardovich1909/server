'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {prepareGround,nearby,transfer}=require('../packages/rp/inventory/ground');
const point={x:100,y:20,z:18,dimension:0};
test('ground transfers conserve whole stacks under revision races, range and ownership checks',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {Store,migrate}=require('../packages/rp/characters/store');
  const {snapshot}=require('../packages/rp/inventory/move');
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(sql,p)=>pg.query(sql,p),tx:f=>pg.transaction(f)};
  await migrate(c);await prepareGround(c);await prepareGround(c);
  const store=new Store(c), a=await store.create('test-owner','a','Ivan','North'), other=await store.create('other-owner','b','Pavel','South');
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',3),($1,2,'water',1)",[a.id]);
  let location=point;
  const at=()=>location, initial=(await snapshot(c,'test-owner',a.id)).version;
  const change=(version,req,action,slot,dropId)=>transfer(c,'test-owner',a.id,{version,req,action,slot,dropId},at);
  const r=await Promise.all([change(initial,'one','drop',1),change(initial,'two','drop',1)]);
  assert.deepEqual(r.map(x=>x.code).sort(),['dropped','stale']);
  const one=r.find(x=>x.code==='dropped');assert.match(one.dropId,/^[1-9][0-9]*$/);
  assert.equal((await change(initial,r[0]===one?'one':'two','drop',1)).code,'replayed');
  assert.equal((await change(initial,r[0]===one?'one':'two','drop',2)).code,'invalid');
  assert.deepEqual((await nearby(c,'test-owner',a.id,at)).map(x=>[x.dropId,x.quantity]),[[one.dropId,3]]);
  assert.deepEqual(await nearby(c,'other-owner',other.id,at),[]);
  assert.deepEqual(await nearby(c,'other-owner',a.id,at),[]);
  const latest=(await snapshot(c,'test-owner',a.id)).version;
  assert.equal((await change(latest,'occupied','pick',2,one.dropId)).code,'occupied');
  for(const p of [{...point,dimension:1},{...point,z:22},null]){
    location=p;assert.deepEqual(await nearby(c,'test-owner',a.id,at),[]);
    assert.match((await change(latest,'far','pick',1,one.dropId)).code,/unavailable|out_of_range/);
  }
  location=point;
  assert.equal((await transfer(c,'other-owner',other.id,{version:'0',req:'foreign',action:'pick',slot:1,dropId:one.dropId},at)).code,'missing');
  const picks=await Promise.all([change(latest,'pick1','pick',1,one.dropId),change(latest,'pick2','pick',1,one.dropId)]);
  assert.deepEqual(picks.map(x=>x.code).sort(),['picked','stale']);
  assert.deepEqual(await nearby(c,'test-owner',a.id,at),[]);
  assert.deepEqual((await snapshot(c,'test-owner',a.id)).items.map(x=>x.quantity),[3,1]);
});

test('full ground storage and a lost live actor leave personal items untouched',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {Store,migrate}=require('../packages/rp/characters/store');
  const {snapshot}=require('../packages/rp/inventory/move');
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(sql,p)=>pg.query(sql,p),tx:f=>pg.transaction(f)};
  await migrate(c);await prepareGround(c);
  const a=await new Store(c).create('test-owner','one','Ivan','North');
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',1)",[a.id]);
  const v=(await snapshot(c,'test-owner',a.id)).version, spec={version:v,action:'drop',slot:1,req:'new-drop'};
  let reads=0;
  assert.equal((await transfer(c,'test-owner',a.id,spec,()=>++reads===1?point:null)).code,'unavailable');
  assert.deepEqual(await nearby(c,'test-owner',a.id,()=>point),[]);
  assert.equal((await snapshot(c,'test-owner',a.id)).version,v);
  await c.query("INSERT INTO regal_ground_items(character_id,item_key,quantity,dimension,x,y,z) SELECT $1,'water',1,0,100,20,18 FROM generate_series(1,30)",[a.id]);
  const view=await nearby(c,'test-owner',a.id,()=>point);
  assert.equal(view.length,30);
  assert.equal((await transfer(c,'test-owner',a.id,spec,()=>point)).code,'full');
  assert.deepEqual(await nearby(c,'test-owner',a.id,()=>point),view);
  assert.deepEqual((await snapshot(c,'test-owner',a.id)).items.map(x=>x.quantity),[1]);
  assert.equal((await transfer(c,'test-owner',a.id,{...spec,version:'9223372036854775808'},()=>point)).code,'invalid');
  assert.equal((await transfer(c,'test-owner',a.id,{...spec,action:'pick',dropId:'9223372036854775808'},()=>point)).code,'invalid');
});

test('ground mutation revocation during SQL writes rolls back both stores, version and receipts; post-COMMIT loss is unknown',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store'),{snapshot}=require('../packages/rp/inventory/move');
  const pg=new PGlite();t.after(()=>pg.close());const c={query:(sql,p)=>pg.query(sql,p),tx:f=>pg.transaction(f)};
  await migrate(c);await prepareGround(c);const owner='ground-guard',a=await new Store(c).create(owner,'guard','Ivan','North');
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2)",[a.id]);
  const initial=(await snapshot(c,owner,a.id)).version;
  let live=point;const sample=()=>live,drop={version:initial,req:'guard-drop',action:'drop',slot:1};
  for(const needle of ['INSERT INTO regal_ground_items','DELETE FROM regal_inventory_slots','INSERT INTO regal_ground_receipts','DELETE FROM regal_ground_receipts']){
    live=point;const wrapped={...c,tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes(needle))live=null;return r;}}))};
    assert.equal((await transfer(wrapped,owner,a.id,drop,sample)).code,'unavailable');
    assert.equal((await snapshot(c,owner,a.id)).version,initial);
    assert.deepEqual((await snapshot(c,owner,a.id)).items.map(x=>x.quantity),[2]);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items')).rows[0].n,0);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,0);
  }
  live=point;const committed={...c,tx:async fn=>{const r=await c.tx(fn);live=null;return r;}};
  assert.equal((await transfer(committed,owner,a.id,drop,sample)).code,'unknown');
  assert.deepEqual((await snapshot(c,owner,a.id)).items,[]);
  live=point;const replay=await transfer(c,owner,a.id,drop,sample);assert.equal(replay.code,'replayed');
  const v=(await snapshot(c,owner,a.id)).version,pick={version:v,req:'guard-pick',action:'pick',slot:2,dropId:replay.dropId};
  for(const needle of ['INSERT INTO regal_inventory_slots','DELETE FROM regal_ground_items','INSERT INTO regal_ground_receipts']){
    live=point;const wrapped={...c,tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes(needle))live={...point,dimension:1};return r;}}))};
    assert.equal((await transfer(wrapped,owner,a.id,pick,sample)).code,'out_of_range');
    assert.equal((await snapshot(c,owner,a.id)).version,v);assert.deepEqual((await snapshot(c,owner,a.id)).items,[]);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items')).rows[0].n,1);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,1);
  }
  live=point;assert.equal((await transfer(c,owner,a.id,pick,sample)).code,'picked');assert.equal((await snapshot(c,owner,a.id)).items[0].quantity,2);
});

test('ground delegates a synchronous final scope check to the transaction adapter immediately before COMMIT',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store'),{snapshot}=require('../packages/rp/inventory/move');
  const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:f=>db.transaction(f)};
  await migrate(c);await prepareGround(c);const owner='ground-precommit',id=(await new Store(c).create(owner,'guard','Ivan','Precommit')).id;
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2)",[id]);
  const version=(await snapshot(c,owner,id)).version;let live=point;
  const wrapped={...c,tx:(f,beforeCommit)=>db.transaction(async tx=>{
    const result=await f(tx);
    live=null; // revocation after the domain callback finished, before COMMIT
    beforeCommit?.();
    return result;
  })};
  const result=await transfer(wrapped,owner,id,{version,req:'precommit-drop',action:'drop',slot:1},()=>live);
  assert.equal(result.code,'unavailable');
  assert.equal((await snapshot(c,owner,id)).version,version);
  assert.equal((await snapshot(c,owner,id)).items[0].quantity,2);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items')).rows[0].n,0);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,0);
});
