'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {connect}=require('../packages/rp/characters/database');
const {testConfig}=require('../packages/rp/characters/domain');
const {migrateInventory}=require('../packages/rp/inventory');
const {migrateMovement,snapshot,moveStack}=require('../packages/rp/inventory/move');
const {migrateWater,advanceThirst,drink}=require('../packages/rp/inventory/water');
const url=process.env.REGAL_DISPOSABLE_WATER_PG_URL, conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL: drink, repeat and concurrent move serialize; hydration and inventory survive reconnect',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try {
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  } finally { await probe.end(); }
  const a=connect(url,conf),b=connect(url,conf);
  const owner='water-native'; let id;
  try {
    const [x,y]=await Promise.all([a.store(),b.store()]);
    const prep=async c=>{await migrateInventory(c);await migrateMovement(c);await migrateWater(c);};
    await Promise.all([prep(x.connection),prep(y.connection)]);
    id=(await x.create(owner,'water-native-new','Иван','Снегин')).id;
    const c=x.connection,d=y.connection;
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',3),($1,2,'bandage',1)",[id]);
    await c.query('INSERT INTO regal_character_hydration(character_id,thirst,revision) VALUES($1,38,1)',[id]);
    const v=(await snapshot(c,owner,id,true)).version;
    const race=await Promise.all([drink(c,owner,id,'d1',v,1),drink(d,owner,id,'d1',v,1)]);
    assert.deepEqual(race.map(r=>r.code).sort(),['drank','replayed']);
    const after=await snapshot(d,owner,id,true);
    assert.equal(after.thirst,63);assert.equal(after.items[0].quantity,2);
    const results=await Promise.all([moveStack(c,owner,id,'m1',after.version,2,3),drink(d,owner,id,'d2',after.version,1)]);
    assert.equal(results.filter(r=>r.code==='stale').length,1);
    assert.equal(results.filter(r=>['moved','drank'].includes(r.code)).length,1);
    if(results[1].code==='stale'){
      const updated=await snapshot(c,owner,id,true);
      assert.equal((await drink(c,owner,id,'d2',updated.version,1)).code,'drank');
    }
    assert.equal((await advanceThirst(c,owner,id)).thirst,87);
  } finally { await Promise.all([a.close(),b.close()]); }
  const reopened=connect(url,conf);
  try {
    const {connection}=await reopened.store();
    const view=await snapshot(connection,owner,id,true);
    assert.equal(view.thirst,87);
    assert.equal(view.items.find(item=>item.item==='water').quantity,1);
    assert.equal(await snapshot(connection,'someone-else',id,true),null);
  } finally { await reopened.close(); }
});
