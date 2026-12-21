'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const movement=require('../packages/rp/inventory/move');
const { migrateGrants,listGrantCatalog,grantToSlot }=require('../packages/rp/inventory/grants');

test('catalog migration preserves legacy stock; internal grants are owned, versioned and transactional',async t=>{
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(s,v)=>pg.query(s,v),tx:f=>pg.transaction(f)};
  await migrate(c);
  const store=new Store(c);
  const a=await store.create('inv-alfa','a1','Иван','Снегин'),b=await store.create('inv-beta','b1','Олег','Юркин');
  await require('../packages/rp/inventory').migrateInventory(c);
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,8,'water',500)",[a.id]);
  await migrateGrants(c);
  await migrateGrants(c);
  assert.deepEqual((await listGrantCatalog(c)).map(i=>[i.item,i.category,i.stackLimit]),[
    ['bandage','medical',10],['toolkit','equipment',1],['water','consumable',5]
  ]);
  assert.equal((await movement.snapshot(c,'inv-alfa',a.id)).items[0].quantity,500,'do not rewrite historical stacks');
  assert.deepEqual(await movement.snapshot(c,'inv-beta',b.id),{version:'0',items:[]});
  const base={owner:'inv-alfa',characterId:a.id,eventKey:'system:starter:1',expectedVersion:'1',slot:1,item:'water',quantity:2};
  for (const patch of [{slot:0},{slot:101},{quantity:0},{quantity:1.2},{expectedVersion:'9223372036854775808'}]) {
    assert.equal((await grantToSlot(c,{...base,...patch})).code,'invalid');
  }
  assert.equal((await grantToSlot(c,{...base,owner:'inv-beta'})).code,'denied');
  assert.equal((await grantToSlot(c,{...base,item:'counterfeit'})).code,'item');
  assert.equal((await grantToSlot(c,{...base,quantity:8})).code,'quantity');
  assert.equal((await grantToSlot(c,{...base,slot:8})).code,'occupied');
  const results=await Promise.all([grantToSlot(c,base),grantToSlot(c,base)]);
  assert.deepEqual(results.map(r=>r.code).sort(),['granted','replayed']);
  assert.equal((await grantToSlot(c,{...base,slot:3})).code,'conflict');
  assert.equal((await grantToSlot(c,{...base,eventKey:'system:starter:2'})).code,'stale');
  const second=await grantToSlot(c,{...base,eventKey:'system:starter:2',expectedVersion:'2',slot:3,item:'toolkit',quantity:1});
  assert.equal(second.code,'granted');
  const moved=await movement.moveStack(c,'inv-alfa',a.id,'mv','3',1,27); assert.equal(moved.code,'moved');
  assert.equal((await grantToSlot(c,base)).code,'replayed');
  const snapshot=await movement.snapshot(c,'inv-alfa',a.id);
  assert.equal(snapshot.version,'4');
  assert.deepEqual(snapshot.items.map(v=>[v.slot,v.item,v.quantity]),[[3,'toolkit',1],[8,'water',500],[27,'water',2]]);
});
