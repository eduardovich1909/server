'use strict';
// Dedicated, empty database only, never the existing game test database.
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {migrateInventory,listSlots}=require('../packages/rp/inventory');
const {migrateMovement,snapshot,moveStack}=require('../packages/rp/inventory/move');
const url=process.env.REGAL_DISPOSABLE_INVENTORY_PG_URL, conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL via pg: two concurrent inventory migrations and scoped reads after reconnect',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}finally{await probe.end();}
  const a=connect(url,conf), b=connect(url,conf);let char;
  try {
    const [x,y]=await Promise.all([a.store(),b.store()]);
    await Promise.all([migrateInventory(x.connection),migrateInventory(y.connection)]);
    await Promise.all([migrateMovement(x.connection),migrateMovement(y.connection)]);
    char=await x.create('100','inventory-pg','Аркадий','Голубев');
    assert.deepEqual(await listSlots(x.connection,'100',char.id),[]);
    await x.connection.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,$2,3)',[char.id,'water']);
    const v=(await snapshot(x.connection,'100',char.id)).version;
    const methods=[[x,'a',81],[y,'b',82]];
    const raced=await Promise.all(methods.map(([s,k,d])=>moveStack(s.connection,'100',char.id,k,v,1,d)));
    assert.deepEqual(raced.map(r=>r.code).sort(),['moved','stale']);
    const [s,k,d]=methods[raced.findIndex(r=>r.code==='moved')];
    assert.equal((await moveStack(s.connection,'100',char.id,k,v,1,d)).code,'replayed');
    char.destination=d;
  } finally {await Promise.all([a.close(),b.close()]);}
  const restarted=connect(url,conf);
  try{
    const x=await restarted.store();
    assert.equal(await listSlots(x.connection,'101',char.id),null);
    assert.deepEqual(await listSlots(x.connection,'100',char.id),[{slot:char.destination,item:'water',label:'Вода',quantity:3}]);
  } finally {await restarted.close();}
});
