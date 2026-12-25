'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const url=process.env.REGAL_DISPOSABLE_FLEECA_PG_URL,conf={bind:'127.0.0.1',announce:false};
const open=(p,key)=>({...p,branchId:'fixture-branch',operationKey:'bank:open:'+key});
const move=(p,key,kind,amount)=>({...p,operationKey:'bank:cash:'+key,kind,amount});
test('real PostgreSQL Fleeca: concurrent sequential opening, exact movements, global key collisions and reconnect',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let alice,bob,alt,an,bn,first,receipt;
  try{
    const [a,z]=await Promise.all([x.store(),y.store()]);
    await Promise.all([b.prepareFleeca(a.connection),b.prepareFleeca(z.connection)]);
    alice={owner:'alice',characterId:(await a.create('alice','bank-a','Анна','Зорина')).id};
    bob={owner:'bob',characterId:(await z.create('bob','bank-b','Борис','Денисов')).id};
    alt={owner:'alice',characterId:(await a.create('alice','bank-alt','Лена','Зорина')).id};
    const openings=await Promise.all([b.openAccount(a.connection,open(alice,'shared')),b.openAccount(z.connection,open(bob,'shared'))]);
    assert.deepEqual(openings.map(r=>r.code).sort(),['conflict','opened']);
    assert.equal(openings.find(r=>r.code==='opened').accountNumber,'1');
    const missing=openings[0].code==='conflict'?alice:bob;
    const duplicate=await Promise.all([b.openAccount(a.connection,open(missing,'second')),b.openAccount(z.connection,open(missing,'second'))]);
    assert.deepEqual(duplicate.map(r=>r.code).sort(),['opened','replayed']);
    assert.equal(duplicate[0].accountNumber,'2');assert.equal(duplicate[1].accountNumber,'2');
    await assert.rejects(a.connection.tx(async tx=>{
      assert.equal((await b.openInTransaction(tx,open(alt,'rollback'))).accountNumber,'3');
      throw Error('fixture rollback');
    }),/fixture rollback/);
    assert.deepEqual(await b.openAccount(a.connection,open(alt,'third')),{code:'opened',accountNumber:'3'});
    an=(await b.readAccount(a.connection,alice)).accountNumber;bn=(await b.readAccount(z.connection,bob)).accountNumber;
    assert.deepEqual([an,bn].sort(),['1','2']);
    for(const p of [alice,bob])await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'100'});
    first=move(alice,'first','deposit','40');
    const d=await Promise.all([b.moveCash(a.connection,first),b.moveCash(z.connection,first)]);
    assert.deepEqual(d.map(r=>r.code).sort(),['applied','replayed']);
    receipt=d[0].receipt;assert.deepEqual(d[1].receipt,receipt);
    const cashRace=await Promise.all([b.moveCash(a.connection,move(alice,'d1','deposit','40')),b.moveCash(z.connection,move(alice,'d2','deposit','40'))]);
    assert.deepEqual(cashRace.map(r=>r.code).sort(),['applied','insufficient']);
    const bankRace=await Promise.all([b.moveCash(a.connection,move(alice,'w1','withdraw','60')),b.moveCash(z.connection,move(alice,'w2','withdraw','60'))]);
    assert.deepEqual(bankRace.map(r=>r.code).sort(),['applied','insufficient']);
    const global=await Promise.all([b.moveCash(a.connection,move(alice,'shared','deposit','10')),b.moveCash(z.connection,move(bob,'shared','deposit','10'))]);
    assert.deepEqual(global.map(r=>r.code).sort(),['applied','conflict']);
  }finally{await Promise.all([x.close(),y.close()]);}
  const n=connect(url,conf);
  try{
    const a=await n.store();
    assert.deepEqual(await b.moveCash(a.connection,first),{code:'replayed',receipt});
    assert.deepEqual(await b.moveCash(a.connection,{...first,...bob}),{code:'conflict'});
    assert.deepEqual(await b.moveCash(a.connection,{...first,owner:'bob'}),{code:'denied'});
    const aa=await b.readAccount(a.connection,alice),bb=await b.readAccount(a.connection,bob);
    assert.equal(aa.accountNumber,an);assert.equal(bb.accountNumber,bn);
    assert.deepEqual(await b.readAccount(a.connection,alt),{kind:'account',accountNumber:'3',balance:'0'});
    assert.equal(Number(aa.balance)+Number(bb.balance),30);
    assert.equal(Number(await readCash(a.connection,alice.owner,alice.characterId))+Number(await readCash(a.connection,bob.owner,bob.characterId)),170);
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,4);
    assert.equal((await a.connection.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source IN ('bank:deposit','bank:withdraw')")).rows[0].n,4);
  }finally{await n.close();}
});
