'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const inv=require('../packages/rp/inventory');
const movement=require('../packages/rp/inventory/move');

test('water and hydration commit together, protect stock and survive reopening',async t=>{
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(s,v)=>pg.query(s,v),tx:f=>pg.transaction(f)};
  await migrate(c);
  const a=await new Store(c).create('water-owner','test-water','Иван','Снегин');
  const id=a.id, owner='water-owner';
  // Base inventory runs before the optional hydration migration.
  await inv.migrateInventory(c); await movement.migrateMovement(c);
  const water=require('../packages/rp/inventory/water');
  await water.migrateWater(c); await water.migrateWater(c);
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2),($1,2,'bandage',1)",[id]);
  const view=()=>movement.snapshot(c,owner,id,true);
  await t.test('revoke during actual hydration and inventory writes rolls back exact original terms',async()=>{
    let live=true;
    const revokeAfter=prefix=>({query:c.query,tx:fn=>c.tx(tx=>fn({query:async(sql,args)=>{
      const result=await tx.query(sql,args);
      if(sql.startsWith(prefix))live=false;
      return result;
    }}))});
    await water.advanceThirst(c,owner,id);
    const before=await view();
    for(const prefix of ['UPDATE regal_inventory_slots SET quantity','INSERT INTO regal_character_hydration','INSERT INTO regal_inventory_drinks','DELETE FROM regal_inventory_drinks']){
      live=true;
      assert.deepEqual(await water.drink(revokeAfter(prefix),owner,id,'revoked',before.version,1,()=>live),{code:'unavailable'});
      assert.deepEqual(await view(),before);
    }
    assert.equal((await c.query("SELECT COUNT(*)::int AS n FROM regal_inventory_drinks WHERE character_id=$1",[id])).rows[0].n,0);
    // Restore the fixture's initial hydration under actual trusted operation.
    await c.query('DELETE FROM regal_character_hydration WHERE character_id=$1',[id]);
    live=true;
    assert.equal(await water.advanceThirst(revokeAfter('INSERT INTO regal_character_hydration'),owner,id,()=>live),null);
    assert.equal((await view()).thirst,100);
  });
  assert.equal((await view()).thirst,100);
  assert.equal((await water.drink(c,'other',id,'a','2',1)).code,'denied');
  assert.equal((await water.drink(c,owner,id,'a','2',1)).code,'full');
  assert.equal((await view()).items[0].quantity,2);
  assert.equal((await water.advanceThirst(c,owner,id)).thirst,99);
  assert.equal((await water.drink(c,owner,id,'bandage','2',2)).code,'not_water');
  assert.equal((await water.drink(c,owner,id,'empty','2',3)).code,'empty');
  const change=await water.drink(c,owner,id,'a','2',1);
  assert.equal(change.code,'drank');
  assert.equal(change.thirst,100);
  assert.equal((await water.drink(c,owner,id,'a','2',1)).code,'replayed');
  assert.equal((await water.drink(c,owner,id,'a','2',2)).code,'invalid');
  assert.equal((await water.drink(c,owner,id,'b','2',1)).code,'stale');
  assert.equal((await view()).items[0].quantity,1);
  assert.equal((await new Store(c).list(owner))[0].id,id);
  assert.equal((await water.readThirst(c,owner,id)).thirst,100);
  await water.advanceThirst(c,owner,id);
  const version=(await view()).version;
  await c.query('ALTER TABLE regal_inventory_drinks ADD CONSTRAINT force_rollback CHECK (drink_key <> \'fail\')');
  await assert.rejects(water.drink(c,owner,id,'fail',version,1),/force_rollback/);
  assert.equal((await view()).thirst,99);
  assert.equal((await view()).version,version);
  assert.equal((await view()).items[0].quantity,1);
  assert.equal((await water.drink(c,owner,id,'last',version,1)).code,'drank');
  assert.deepEqual((await view()).items.map(x=>x.item),['bandage']);
});
