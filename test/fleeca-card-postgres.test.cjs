'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const url=process.env.REGAL_DISPOSABLE_FLEECACARD_PG_URL,conf={bind:'127.0.0.1',announce:false};
const policy=()=>b.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
const req=(p,key)=>({...p,operationKey:'bank:open:'+key,branchId:'fixture-branch',policyVersion:'fixture-v1',tariff:'standard',initialFee:'10'});
test('real PostgreSQL Fleeca paid opening: row and key races, insufficient rollback without number gaps, reconnect',{skip:!url,timeout:60000},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}
  finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);let alice,bob,alt,first,receipt,second,secondReceipt;
  try{
    const [a,z]=await Promise.all([x.store(),y.store()]);
    await Promise.all([b.prepareCardOpening(a.connection),b.prepareCardOpening(z.connection)]);
    alice={owner:'alice',characterId:(await a.create('alice','a','Анна','Зорина')).id};
    bob={owner:'bob',characterId:(await z.create('bob','b','Борис','Денисов')).id};
    alt={owner:'alice',characterId:(await a.create('alice','alt','Лена','Зорина')).id};
    for(const p of [alice,bob])await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'10'});
    assert.deepEqual(await b.openWithCard(a.connection,policy(),req(alt,'poor')),{code:'insufficient'});
    const sameKey=await Promise.all([b.openWithCard(a.connection,policy(),req(alice,'global')),b.openWithCard(z.connection,policy(),req(bob,'global'))]);
    assert.deepEqual(sameKey.map(v=>v.code).sort(),['conflict','opened']);
    const winner=sameKey[0].code==='opened'?alice:bob,loser=winner===alice?bob:alice;
    first=req(winner,'global');receipt=sameKey.find(v=>v.code==='opened').receipt;
    assert.equal(receipt.accountNumber,'1');assert.equal(await readCash(a.connection,winner.owner,winner.characterId),'0');
    assert.equal(await readCash(a.connection,loser.owner,loser.characterId),'10');
    second=req(loser,'duplicate');
    const duplicate=await Promise.all([b.openWithCard(a.connection,policy(),second),b.openWithCard(z.connection,policy(),second)]);
    assert.deepEqual(duplicate.map(v=>v.code).sort(),['opened','replayed']);
    secondReceipt=duplicate[0].receipt;assert.deepEqual(duplicate[1].receipt,secondReceipt);assert.equal(secondReceipt.accountNumber,'2');
    await applyCash(a.connection,{...alt,operationKey:'fixture:alt',source:'fixture:credit',delta:'10'});
    const mix=await Promise.all([b.openWithCard(a.connection,policy(),req(alt,'race')),
      applyCash(z.connection,{...alt,operationKey:'fixture:spend',source:'fixture:spend',delta:'-10'})]);
    assert.deepEqual(mix.map(v=>v.code).sort(),[mix[0].code==='opened'?'insufficient':'applied',mix[0].code==='opened'?'opened':'insufficient'].sort());
    assert.equal(await readCash(a.connection,alt.owner,alt.characterId),'0');
    if(mix[0].code==='insufficient'){
      await applyCash(a.connection,{...alt,operationKey:'fixture:alt-again',source:'fixture:credit',delta:'10'});
      assert.equal((await b.openWithCard(a.connection,policy(),req(alt,'after-race'))).receipt.accountNumber,'3');
    }else assert.equal(mix[0].receipt.accountNumber,'3');
  }finally{await Promise.all([x.close(),y.close()]);}
  const n=connect(url,conf);
  try{
    const a=await n.store();
    assert.deepEqual(await b.openWithCard(a.connection,policy(),first),{code:'replayed',receipt});
    assert.deepEqual(await b.openWithCard(a.connection,policy(),second),{code:'replayed',receipt:secondReceipt});
    for(const p of [alice,bob,alt]){
      assert.equal(await readCash(a.connection,p.owner,p.characterId),'0');
      assert.equal((await b.readAccount(a.connection,p)).balance,'0');
      assert.equal((await b.readInitialCard(a.connection,p)).initialFee,'10');
    }
    assert.equal((await a.connection.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'3');
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_card_openings')).rows[0].n,3);
    assert.deepEqual((await a.connection.query("SELECT count(*)::int AS n,sum(delta)::text AS delta FROM regal_cash_ledger WHERE source='bank:open'")).rows[0],{n:3,delta:'-30'});
    const guard={owner:'guard',characterId:(await a.create('guard','guard','Иван','Иванов')).id};
    await applyCash(a.connection,{...guard,operationKey:'fixture:guard',source:'fixture:credit',delta:'10'});
    let live=true,mode='rollback';
    const db={query:(...args)=>a.connection.query(...args),tx:async fn=>{
      const result=await a.connection.tx(t=>fn({query:async(sql,params)=>{
        const result=await t.query(sql,params);
        if(mode==='rollback'&&sql.startsWith('INSERT INTO regal_bank_card_openings'))live=false;
        return result;
      }}));
      if(mode==='commit')live=false;
      return result;
    }};
    const request=req(guard,'guarded');
    assert.deepEqual(await b.openWithCardAt(db,policy(),request,()=>live),{code:'denied'});
    assert.equal(await readCash(a.connection,guard.owner,guard.characterId),'10');
    assert.deepEqual(await b.readAccount(a.connection,guard),{kind:'unopened'});
    assert.deepEqual(await b.readCashMoveAccount(a.connection,guard),{code:'unopened'});
    assert.equal((await a.connection.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'3');
    assert.equal(await b.readCardOpeningReceipt(a.connection,request),null);
    mode='commit';live=true;
    assert.deepEqual(await b.openWithCardAt(db,policy(),request,()=>live),{code:'unknown'});
    const exact=await b.readCardOpeningReceipt(a.connection,request);
    assert.deepEqual(exact,{accountNumber:'4',tariff:'standard',policyVersion:'fixture-v1',initialFee:'10',cashAfter:'0'});
    assert.equal(await b.readCardOpeningReceipt(a.connection,{...request,...alice}),null);
    assert.equal(await readCash(a.connection,guard.owner,guard.characterId),'0');
    assert.deepEqual(await b.openWithCard(a.connection,policy(),request),{code:'replayed',receipt:exact});
    assert.deepEqual(await b.readCashMoveAccount(a.connection,guard),{code:'card_access_unverified',accountNumber:'4',tariff:'standard'});
    assert.equal(await b.readCashMoveAccount(a.connection,{...guard,owner:'alice'}),null);
    const legacy={owner:'legacy',characterId:(await a.create('legacy','legacy','Алексей','Иванов')).id};
    assert.equal((await b.openAccount(a.connection,{...legacy,operationKey:'bank:open:legacy',branchId:'fixture-branch'})).code,'opened');
    assert.deepEqual(await b.readCashMoveAccount(a.connection,legacy),{code:'unissued'});
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);


  }finally{await n.close();}
});
