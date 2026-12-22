'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {prepareCash,readCash,applyCash,applyInTransaction}=require('../packages/rp/economy/cash');
const url=process.env.REGAL_DISPOSABLE_CASH_PG_URL,config={bind:'127.0.0.1',announce:false};
const op=(id,delta,key,owner='alice')=>({owner,characterId:id,delta,operationKey:key,source:'fixture:cash'});
test('real PostgreSQL: concurrent cash operations, scoped receipts, rollback and persisted balance',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,config));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,config),y=connect(url,config);
  let id,other,result;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);
    await Promise.all([prepareCash(a.connection),prepareCash(b.connection)]);
    id=(await a.create('alice','cash-a','Ирина','Пряхина')).id;
    other=(await b.create('bob','cash-b','Игорь','Савинов')).id;
    const c=a.connection,d=b.connection;
    const grant=op(id,'100','fixture:grant');
    const awards=await Promise.all([applyCash(c,grant),applyCash(d,grant)]);
    assert.deepEqual(awards.map(r=>r.code).sort(),['applied','replayed']);
    assert.equal(await readCash(c,'alice',id),'100');
    const debit=await Promise.all([applyCash(c,op(id,'-70','fixture:buy1')),applyCash(d,op(id,'-70','fixture:buy2'))]);
    assert.deepEqual(debit.map(r=>r.code).sort(),['applied','insufficient']);
    assert.equal(await readCash(d,'alice',id),'30');
    const collision=await Promise.all([applyCash(c,op(id,'10','fixture:shared')),applyCash(d,op(other,'10','fixture:shared','bob'))]);
    assert.deepEqual(collision.map(r=>r.code).sort(),['applied','conflict']);
    assert.deepEqual(collision.find(r=>r.code==='conflict'),{code:'conflict'});
    result=await readCash(c,'alice',id);
    const balanceBob=await readCash(c,'bob',other);
    assert.equal(Number(result)+Number(balanceBob),40);
    assert.equal(await readCash(d,'bob',id),null);
    await assert.rejects(c.tx(async t=>{assert.equal((await applyInTransaction(t,op(id,'1','fixture:rollback'))).code,'applied');throw Error('rollback');}),/rollback/);
    assert.equal(await readCash(d,'alice',id),result);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE operation_key=$1',['fixture:rollback'])).rows[0].n,0);
    const ledger=await c.query('SELECT COALESCE(sum(delta),0)::text AS total FROM regal_cash_ledger WHERE character_id=$1',[id]);
    assert.equal(ledger.rows[0].total,result);
  }finally{await Promise.all([x.close(),y.close()]);}
  const restart=connect(url,config);
  try{
    const a=await restart.store();assert.equal(await readCash(a.connection,'alice',id),result);
    assert.equal((await applyCash(a.connection,op(id,'100','fixture:grant'))).code,'replayed');
    assert.equal(await readCash(a.connection,'alice',id),result);
  }finally{await restart.close();}
});
