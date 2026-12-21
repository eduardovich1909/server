'use strict';
// Opt in only with a disposable EMPTY regal_test on loopback. No DROP/TRUNCATE.
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const url=process.env.REGAL_DISPOSABLE_PG_URL;
const conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL via pg: concurrent migration/replay/two slots, reconnect and ownership', {skip:!url}, async ()=>{
  const inspect=new Client(testConfig(url,conf));
  await inspect.connect();
  try {
    assert.equal((await inspect.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use a new empty local regal_test, not an existing dev database');
  } finally { await inspect.end(); }
  const a=connect(url,conf), b=connect(url,conf);
  let first;
  try {
    const [x,y]=await Promise.all([a.store(),b.store()]);
    const replay=await Promise.all([x.create('100','same','Никита','Север'),y.create('100','same','Никита','Север')]);
    assert.deepEqual(replay[0],replay[1]); first=replay[0];
    const race=await Promise.allSettled([x.create('100','two','Роман','Южный'),y.create('100','three','Игорь','Западный')]);
    assert.equal(race.filter(v=>v.status==='fulfilled').length,1);
    assert.equal(race.filter(v=>v.status==='rejected'&&v.reason.message.includes('слота')).length,1);
    assert.deepEqual((await x.list('100')).map(r=>r.slot),[1,2]);
    assert.deepEqual(await y.list('101'),[]);
    await assert.rejects(y.select('101',first.id), /ваших слотах/);
    await assert.rejects(y.create('101','name','никита','север'), /занято/);
  } finally { await Promise.all([a.close(),b.close()]); }
  const restarted=connect(url,conf);
  try { const store=await restarted.store(); assert.deepEqual(await store.select('100',first.id),first); }
  finally {await restarted.close();}
});
