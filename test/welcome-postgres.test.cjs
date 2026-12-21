'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {connect}=require('../packages/rp/characters/database');
const {testConfig}=require('../packages/rp/characters/domain');
const {migrateGrants,grantFirstAvailable}=require('../packages/rp/inventory/grants');
const {snapshot,moveStack}=require('../packages/rp/inventory/move');
const url=process.env.REGAL_DISPOSABLE_WELCOME_PG_URL, conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL arrival reward: one durable item across process connections and a concurrent move',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try {
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  } finally { await probe.end(); }
  const a=connect(url,conf),b=connect(url,conf);
  let reward;
  try {
    const [x,y]=await Promise.all([a.store(),b.store()]);
    await Promise.all([migrateGrants(x.connection),migrateGrants(y.connection)]);
    const character=await x.create('100','arrival-test','Ольга','Восток');
    const id=character.id;
    reward={owner:'100',characterId:id,eventKey:'system:welcome-supply:v1',item:'water',quantity:1};
    await x.connection.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'toolkit',1)",[id]);
    const results=await Promise.all([
      grantFirstAvailable(x.connection,reward),
      grantFirstAvailable(y.connection,reward),
      moveStack(y.connection,'100',id,'arrival-race','1',1,5)
    ]);
    assert.deepEqual(results.slice(0,2).map(v=>v.code).sort(),['granted','replayed']);
    assert.ok(['moved','stale'].includes(results[2].code));
  } finally { await Promise.all([a.close(),b.close()]); }
  const reopened=connect(url,conf);
  try {
    const {connection}=await reopened.store();
    assert.equal((await grantFirstAvailable(connection,reward)).code,'replayed');
    const view=await snapshot(connection,'100',reward.characterId);
    assert.deepEqual(view.items.filter(i=>i.item==='water').map(i=>i.quantity),[1]);
    assert.deepEqual(view.items.filter(i=>i.item==='toolkit').map(i=>i.quantity),[1]);
  } finally { await reopened.close(); }
});
