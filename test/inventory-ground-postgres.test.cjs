'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {snapshot,moveStack}=require('../packages/rp/inventory/move');
const {prepareGround,nearby,transfer}=require('../packages/rp/inventory/ground');
const url=process.env.REGAL_DISPOSABLE_GROUND_PG_URL, conf={bind:'127.0.0.1',announce:false};
const at=()=>({x:100,y:20,z:18,dimension:0});

test('PostgreSQL: ground storage survives reconnect, with one winner across independent pools',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));
  await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const p=connect(url,conf),q=connect(url,conf),owner='ground-pg';
  let id;
  try{
    const [a,b]=await Promise.all([p.store(),q.store()]),c=a.connection,d=b.connection;
    id=(await a.create(owner,'native-ground','Иван','Снегин')).id;
    await Promise.all([prepareGround(c),prepareGround(d)]);
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2)",[id]);
    const v=(await snapshot(c,owner,id)).version;
    let live=at();const guarded={...c,tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
      const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_ground_receipts'))live=null;return r;
    }}))};
    const revoked=await transfer(guarded,owner,id,{version:v,req:'revoked',action:'drop',slot:1},()=>live);
    assert.equal(revoked.code,'unavailable');assert.equal((await snapshot(d,owner,id)).version,v);
    assert.deepEqual((await snapshot(d,owner,id)).items.map(x=>x.quantity),[2]);
    assert.deepEqual(await nearby(d,owner,id,at),[]);
    assert.equal((await d.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,0);

    const race=await Promise.all([
      transfer(c,owner,id,{version:v,req:'release',action:'drop',slot:1},at),
      moveStack(d,owner,id,'move',v,1,2)
    ]);
    assert.equal(race.filter(row=>row.code==='stale').length,1);
    if(race[0].code!=='dropped'){
      const after=await snapshot(d,owner,id);
      assert.equal((await transfer(d,owner,id,{version:after.version,req:'release',action:'drop',slot:2},at)).code,'dropped');
    }
    assert.deepEqual((await snapshot(c,owner,id)).items,[]);
  }finally{await Promise.all([p.close(),q.close()]);}
  const u=connect(url,conf),v=connect(url,conf);
  try{
    const [a,b]=await Promise.all([u.store(),v.store()]),c=a.connection,d=b.connection;
    const drops=await nearby(c,owner,id,at);
    assert.deepEqual(drops.map(x=>x.quantity),[2]);
    const s=(await snapshot(c,owner,id)).version, dropId=drops[0].dropId;
    const picks=await Promise.all([c,d].map((conn,i)=>transfer(conn,owner,id,{version:s,req:'pick'+i,action:'pick',slot:2,dropId},at)));
    assert.deepEqual(picks.map(x=>x.code).sort(),['picked','stale']);
    assert.deepEqual(await nearby(c,owner,id,at),[]);
    assert.deepEqual((await snapshot(d,owner,id)).items.map(x=>[x.slot,x.quantity]),[[2,2]]);
  }finally{await Promise.all([u.close(),v.close()]);}
});
