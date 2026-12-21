'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {migrateGrants,grantToSlot}=require('../packages/rp/inventory/grants');
const {snapshot,moveStack}=require('../packages/rp/inventory/move');
const url=process.env.REGAL_DISPOSABLE_GRANTS_PG_URL, conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL internal grants: cross-pool replay, move race and durable stock',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}finally{await probe.end();}
  const a=connect(url,conf),b=connect(url,conf);let req;
  try {
    const [x,y]=await Promise.all([a.store(),b.store()]);
    await Promise.all([migrateGrants(x.connection),migrateGrants(y.connection)]);
    const char=await x.create('100','grant-case','Ирина','Восток');
    req={owner:'100',characterId:char.id,eventKey:'system:pg-case',expectedVersion:'0',slot:1,item:'water',quantity:2};
    const same=await Promise.all([grantToSlot(x.connection,req),grantToSlot(y.connection,req)]);
    assert.deepEqual(same.map(x=>x.code).sort(),['granted','replayed']);
    const second={...req,eventKey:'system:pg-race',expectedVersion:'1',slot:2,item:'toolkit',quantity:1};
    const race=await Promise.all([grantToSlot(x.connection,second),moveStack(y.connection,'100',char.id,'move-pg-case','1',1,21)]);
    assert.equal(race.filter(x=>x.code==='stale').length,1);
    assert.equal(race.filter(x=>['moved','granted'].includes(x.code)).length,1);
    assert.equal((await snapshot(x.connection,'100',char.id)).version,'2');
  } finally {await Promise.all([a.close(),b.close()]);}
  const restarted=connect(url,conf);
  try{
    const x=await restarted.store();
    assert.equal((await grantToSlot(x.connection,req)).code,'replayed');
    const s=await snapshot(x.connection,'100',req.characterId);
    assert.equal(s.items.filter(x=>x.item==='water').reduce((n,x)=>n+x.quantity,0),2);
    assert.equal(s.version,'2');
    assert.equal(await snapshot(x.connection,'101',req.characterId),null);
  } finally {await restarted.close();}
});
