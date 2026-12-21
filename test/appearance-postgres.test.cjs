'use strict';
// Dedicated opt-in disposable test. Refuse non-empty schemas; never truncate or drop data.
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {connect}=require('../packages/rp/characters/database');
const {testConfig}=require('../packages/rp/characters/domain');
const {wardrobe}=require('../packages/rp/appearance/store');
const url=process.env.REGAL_DISPOSABLE_STYLE_PG_URL, conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL style profile: parallel updates, reopen, ownership isolation', {skip:!url}, async ()=>{
 const inspect=new Client(testConfig(url,conf));await inspect.connect();
 try{assert.equal((await inspect.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use a new empty local regal_test, not an existing dev database');}finally{await inspect.end();}
 const a=connect(url,conf),b=connect(url,conf);let id,final;
 try{
  const [sa,sb]=await Promise.all([a.store(),b.store()]);const [x,y]=await Promise.all([wardrobe(sa.connection),wardrobe(sb.connection)]);
  id=(await sa.create('101','sty-a','Ilya','Snow')).id;
  const initial=await x.read('101',id);
  const advanced={father:13,mother:34,shape:76,skin:12,features:Array.from({length:20},(_,i)=>i*5-50)};
  const runs=await Promise.allSettled([x.save('101',id,0,{...initial.look,kit:'02',advanced}),y.save('101',id,0,{...initial.look,face:'02',advanced})]);
  assert.equal(runs.filter(r=>r.status==='fulfilled').length,1);assert.equal(runs.filter(r=>r.status==='rejected'&&r.reason.message==='STALE').length,1);
  final=await y.read('101',id);assert.deepEqual(final.look.advanced,advanced);assert.deepEqual(await x.save('101',id,0,final.look),final);
  await assert.rejects(y.save('102',id,1,initial.look));assert.equal(final.rev,1);
 }finally{await Promise.all([a.close(),b.close()]);}
 const reopened=connect(url,conf);
 try{assert.deepEqual(await (await wardrobe((await reopened.store()).connection)).read('101',id),final);}
 finally{await reopened.close();}
});
