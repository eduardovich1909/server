'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {preparePurchase,purchase,purchaseAt}=require('../packages/rp/vehicles/purchase');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const {listOwned}=require('../packages/rp/vehicles/ownership');
const url=process.env.REGAL_DISPOSABLE_PURCHASE_PG_URL,config={bind:'127.0.0.1',announce:false};
const order=(id,key,owner='alice')=>({owner,characterId:id,orderKey:'purchase:'+key,model:'blista',expectedPrice:'60'});
const grant=(c,id,owner)=>applyCash(c,{owner,characterId:id,operationKey:'fixture:grant:'+owner,source:'fixture:grant',delta:'100'});
test('real PostgreSQL: competing purchases commit at most one debit per funded order; replay after reconnect',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,config));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,config),y=connect(url,config);
  let id,other,first;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);
    const c=a.connection,d=b.connection;
    await Promise.all([preparePurchase(c),preparePurchase(d)]);
    id=(await a.create('alice','purchase-a','Ирина','Пряхина')).id;
    other=(await b.create('bob','purchase-b','Игорь','Савинов')).id;
    await c.query("INSERT INTO regal_vehicle_offers(model_key,price) VALUES('blista',60)");
    await grant(c,id,'alice');await grant(d,other,'bob');
    const identical=await Promise.all([purchase(c,order(id,'same')),purchase(d,order(id,'same'))]);
    assert.deepEqual(identical.map(r=>r.code).sort(),['purchased','replayed']);
    first=identical[0].receipt;
    assert.deepEqual(identical[1].receipt,first);
    assert.deepEqual(await purchase(d,order(other,'same','bob')),{code:'conflict'});
    const different=await Promise.all([purchase(c,order(other,'left','bob')),purchase(d,order(other,'right','bob'))]);
    assert.deepEqual(different.map(r=>r.code).sort(),['insufficient','purchased']);
    assert.equal(await readCash(c,'alice',id),'40');
    assert.equal(await readCash(d,'bob',other),'40');
    // Both characters are again funded. A globally reused order key may
    // succeed for one character only, even when both pass the balance check.
    for(const [owner,characterId] of [['alice',id],['bob',other]])await applyCash(c,{owner,characterId,operationKey:'fixture:extra:'+owner,source:'fixture:grant',delta:'60'});
    const shared=await Promise.all([purchase(c,order(id,'shared')),purchase(d,order(other,'shared','bob'))]);
    assert.deepEqual(shared.map(r=>r.code).sort(),['conflict','purchased']);
    assert.equal(Number(await readCash(c,'alice',id))+Number(await readCash(d,'bob',other)),140);
    assert.equal((await listOwned(c,'alice',id)).vehicles.length+(await listOwned(d,'bob',other)).vehicles.length,3);
    // Same disposable PostgreSQL fixture, distinct character and order.
    const carol=(await a.create('carol','dealer-guard-c','Мария','Иванова')).id;
    await grant(c,carol,'carol');
    const target={x:1,y:2,z:3,dimension:0};let player={position:{...target},dimension:0,health:100};
    const input=order(carol,'guard-rollback','carol');
    const guarded={tx:fn=>c.tx(t=>fn({query:async(sql,params)=>{
      const answer=await t.query(sql,params);
      if(sql.startsWith('INSERT INTO regal_vehicle_purchases'))player=null;
      return answer;
    }}))};
    assert.deepEqual(await purchaseAt(guarded,input,target,()=>player),{code:'position'});
    // Independent connection observes neither the debit, car nor receipt.
    assert.equal(await readCash(d,'carol',carol),'100');
    assert.equal((await listOwned(d,'carol',carol)).vehicles.length,0);
    assert.equal((await d.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases WHERE order_key=$1',[input.orderKey])).rows[0].n,0);
    assert.equal((await d.query('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE operation_key=$1',[input.orderKey])).rows[0].n,0);
    player={position:{...target},dimension:0,health:100};
    const committed=await purchaseAt(d,input,target,()=>player);
    assert.equal(committed.code,'purchased');assert.equal(await readCash(c,'carol',carol),'40');
    assert.deepEqual(await purchaseAt(c,input,target,()=>player),{code:'replayed',receipt:committed.receipt});

    // Closed dealer quote over actual PostgreSQL; simulate transport loss
    // after a durable commit, then recover with a separate SELECT-only pool.
    const {createDealerSession}=require('../packages/rp/vehicles/dealer-session');
    const david=(await a.create('david','dealer-session-d','Давид','Север')).id;
    await grant(c,david,'david');const native={position:{...target},dimension:0,health:100};
    const opts={locations:[{id:'fixture',point:target,models:['blista','futo']}],getContext:p=>p===native?{owner:'david',characterId:david}:null};
    let lose=false;const unreliable={query:(...args)=>c.query(...args),tx:async fn=>{const result=await c.tx(fn);if(lose){lose=false;throw Error('fixture lost acknowledgement');}return result;}};
    const dealer=createDealerSession({...opts,getStore:async()=>({connection:unreliable})}),offer=await dealer.open(native,'fixture');
    assert.deepEqual(offer.offers.map(o=>[o.model,o.price]),[['blista','60']]);const quote=offer.offers[0].quoteId;lose=true;
    assert.equal((await dealer.buy(native,offer.sessionId,quote)).code,'unknown');assert.equal(await readCash(d,'david',david),'40');
    const separate=createDealerSession({...opts,getStore:async()=>({connection:{query:(sql,...args)=>{assert.match(sql,/^SELECT /);return d.query(sql,...args);},tx:()=>{throw Error('unexpected settlement write');}}})});
    assert.equal((await separate.settle(native,quote)).code,'settled');
    assert.equal((await d.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases WHERE order_key=$1',['purchase:dealer:'+quote])).rows[0].n,1);
    assert.equal((await d.query('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE operation_key=$1',['purchase:dealer:'+quote])).rows[0].n,1);
    assert.equal((await listOwned(d,'david',david)).vehicles.length,1);

  }finally{await Promise.all([x.close(),y.close()]);}
  const restart=connect(url,config);
  try{
    const a=await restart.store();
    assert.deepEqual(await purchase(a.connection,order(id,'same')),{code:'replayed',receipt:first});
  }finally{await restart.close();}
});
