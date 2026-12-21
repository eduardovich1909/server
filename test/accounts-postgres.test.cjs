'use strict';
// Dedicated, empty, local test database only. Never drop or truncate data.
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {loader}=require('../packages/rp/accounts/store');
const url=process.env.REGAL_DISPOSABLE_AUTH_PG_URL;
const conf={bind:'127.0.0.1',announce:false};
test('real PostgreSQL accounts: additive migration, uniqueness under concurrency, login after restart', {skip:!url}, async()=>{
  const probe=new Client(testConfig(url,conf));
  try {
    await probe.connect();
    assert.equal((await probe.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use a separate, empty regal_test');
  } finally {await probe.end();}
  const pass='unique demo password 84';
  let saved;const a=connect(url,conf),b=connect(url,conf);
  try {
    const [x,y]=await Promise.all([loader(a.store)(),loader(b.store)()]);
    const race=await Promise.allSettled([x.register('941','alpha_04',pass),y.register('941','alpha_04',pass)]);
    assert.equal(race.filter(v=>v.status==='fulfilled').length,1);
    assert.equal(race.filter(v=>v.status==='rejected'&&v.reason.code==='INVALID').length,1);
    saved=race.find(v=>v.status==='fulfilled').value;
  } finally {await Promise.all([a.close(),b.close()]);}
  const reopened=connect(url,conf);
  try {
    const accounts=await loader(reopened.store)();
    assert.equal(await accounts.login('941','ALPHA_04',pass),saved);
    await assert.rejects(accounts.login('942','alpha_04',pass),e=>e.code==='INVALID');
  } finally {await reopened.close();}
});
