'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const inventory=require('../packages/rp/inventory');
const movement=require('../packages/rp/inventory/move');
const water=require('../packages/rp/inventory/water');
const backpack=require('../packages/rp/inventory/backpack');

const url=process.env.REGAL_DISPOSABLE_BACKPACK_PG_URL;
const conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL: backpack migration preserves old stock; backpack and water serialize; state survives reconnect',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try {
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  } finally { await probe.end(); }
  const p=connect(url,conf),q=connect(url,conf), owner='bag-native';
  let id;
  try {
    const [a,b]=await Promise.all([p.store(),q.store()]);
    const c=a.connection,d=b.connection;
    id=(await a.create(owner,'native-new','Иван','Снегин')).id;
    await inventory.migrateInventory(c);await movement.migrateMovement(c);await water.migrateWater(c);
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2),($1,2,'bandage',4)",[id]);
    const old=await movement.snapshot(c,owner,id);
    await Promise.all([backpack.prepareBackpacks(c),backpack.prepareBackpacks(d)]);
    assert.deepEqual(await movement.snapshot(c,owner,id),old);
    const full=(await a.create('full-native','native-full','Олег','Носов')).id;
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) SELECT $1,n,'water',1 FROM generate_series(1,100) AS g(n)",[full]);
    assert.equal((await backpack.claim(d,'full-native',full)).code,'full');
    assert.equal((await movement.snapshot(c,'full-native',full,false,true)).backpack.claimAvailable,true);
    await c.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND slot=100',[full]);
    assert.equal((await backpack.claim(d,'full-native',full)).code,'granted');
    assert.equal((await movement.snapshot(c,'full-native',full,false,true)).items.find(x=>x.item==='field_backpack').slot,100);
    const claims=await Promise.all([backpack.claim(c,owner,id),backpack.claim(d,owner,id)]);
    assert.deepEqual(claims.map(x=>x.code).sort(),['granted','replayed']);
    const snap=()=>movement.snapshot(c,owner,id,true,true);
    const ready=await snap(), n=ready.items.find(x=>x.item==='field_backpack').slot;
    assert.equal((await backpack.mutate(c,owner,id,'wear','wear-1',ready.version,[n])).code,'equipped');
    await water.advanceThirst(c,owner,id);
    const v=(await snap()).version;
    const race=await Promise.all([
      backpack.mutate(c,owner,id,'bagMove','move-1',v,['personal',2,'backpack',1]),
      water.drink(d,owner,id,'drink-1',v,1)
    ]);
    assert.equal(race.filter(x=>x.code==='stale').length,1);
    assert.equal(race.filter(x=>['moved','drank'].includes(x.code)).length,1);
    const current=(await snap()).version;
    if(race[0].code!=='moved'){
      assert.equal((await backpack.mutate(c,owner,id,'bagMove','move-1',current,['personal',2,'backpack',1])).code,'moved');
    }else{
      assert.equal((await water.drink(d,owner,id,'drink-1',current,1)).code,'drank');
      assert.equal((await backpack.mutate(d,owner,id,'bagMove','move-1',v,['personal',2,'backpack',1])).code,'replayed');
    }
  } finally {await Promise.all([p.close(),q.close()]);}
  const reconnect=connect(url,conf);
  try{
    const {connection}=await reconnect.store();
    const s=await movement.snapshot(connection,owner,id,true,true);
    assert.equal(s.thirst,100);
    assert.deepEqual(s.items.map(x=>[x.slot,x.item,x.quantity]),[[1,'water',1]]);
    assert.equal(s.backpack.equipped,true);
    assert.equal(s.backpack.claimAvailable,false);
    assert.deepEqual(s.backpack.items.map(x=>[x.slot,x.item,x.quantity]),[[1,'bandage',4]]);
    assert.equal(await movement.snapshot(connection,'another-owner',id,true,true),null);
    // Deleting an isolated test character also exercises the deferred FK cascade.
    await connection.query('DELETE FROM regal_characters WHERE id=$1',[id]);
    assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_backpack_slots WHERE character_id=$1',[id])).rows[0].n,0);
  }finally{await reconnect.close();}
});
