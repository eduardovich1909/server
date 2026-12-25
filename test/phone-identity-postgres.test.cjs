'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const url=process.env.REGAL_DISPOSABLE_PHONE_PG_URL,conf={bind:'127.0.0.1',announce:false};
const ids=['phone:12345678-9abc-4def-8abc-123456789abc','phone:12345678-9abc-4def-9abc-123456789abc','phone:12345678-9abc-4def-aabc-123456789abc'];
test('real PostgreSQL: explicit migration, competing issuance and exact contact lookup across reconnect',{skip:!url},async()=>{
  const p=require('../packages/rp/phone/identity');
  const probe=new Client(testConfig(url,conf)); await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf); let a,b,alt,winner;
  try{
    const [s,t]=await Promise.all([x.store(),y.store()]);
    const c=s.connection,d=t.connection;
    await Promise.all([p.preparePhone(c),p.preparePhone(d)]);
    a={owner:'alice',characterId:(await s.create('alice','phone-a','Анна','Зорина')).id};
    alt={owner:'alice',characterId:(await s.create('alice','phone-alt','Лена','Зорина')).id};
    b={owner:'bob',characterId:(await t.create('bob','phone-b','Борис','Денисов')).id};
    assert.deepEqual(await p.readIdentity(c,a),{kind:'unissued'});
    const results=await Promise.all([p.issueIdentity(c,{...a,phoneId:ids[0]}),p.issueIdentity(d,{...a,phoneId:ids[0]})]);
    assert.deepEqual(results.map(r=>r.code).sort(),['issued','replayed']);
    const cross=await Promise.all([p.issueIdentity(c,{...alt,phoneId:ids[1]}),p.issueIdentity(d,{...b,phoneId:ids[1]})]);
    assert.deepEqual(cross.map(r=>r.code).sort(),['conflict','issued']);
    assert.deepEqual(cross.find(r=>r.code==='conflict'),{code:'conflict'});
    winner=cross[0].code==='issued'?alt:b;
    const loser=winner===alt?b:alt;
    assert.deepEqual(await p.readIdentity(c,loser),{kind:'unissued'});
    await assert.rejects(c.tx(async tx=>{
      assert.deepEqual(await p.issueInTransaction(tx,{...loser,phoneId:ids[2]}),{code:'issued',phoneId:ids[2]});
      throw Error('fixture rollback');
    }),/fixture rollback/);
    assert.deepEqual(await p.readIdentity(d,loser),{kind:'unissued'});
    assert.deepEqual(await p.issueIdentity(d,{...loser,phoneId:ids[2]}),{code:'issued',phoneId:ids[2]});
  }finally{await Promise.all([x.close(),y.close()]);}
  const fresh=connect(url,conf);
  try{
    const s=await fresh.store(),c=s.connection;
    await p.preparePhone(c);
    assert.deepEqual(await p.readIdentity(c,a),{kind:'identity',phoneId:ids[0]});
    assert.deepEqual(await p.lookupContact(c,a,ids[1]),{code:'ready',contact:{phoneId:ids[1],nickname:winner===alt?'Лена Зорина':'Борис Денисов'}});
    assert.deepEqual(await p.lookupContact(c,{...a,owner:'bob'},ids[1]),{code:'unavailable'});
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_identities')).rows[0].n,3);
  }finally{await fresh.close();}
});
