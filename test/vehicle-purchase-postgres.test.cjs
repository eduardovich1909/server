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
    // New process can discover the receipt without its exact local token.
    const recovered=await separate.recover(native);assert.equal(recovered.code,'pendingReceipt');assert.equal(recovered.quoteId,quote);
    const ack=createDealerSession({...opts,getStore:async()=>({connection:d})});assert.equal((await ack.ack(native,quote)).code,'acknowledged');assert.equal((await ack.ack(native,quote)).code,'acknowledged');assert.deepEqual(await separate.recover(native),{code:'none'});
    // Two separately opened offers on different PostgreSQL pools, both
    // affordable: the row lock and durable pending receipt allow only one.
    const erin=(await a.create('erin','dealer-receipt-e','Елена','Волкова')).id;
    await applyCash(c,{owner:'erin',characterId:erin,operationKey:'fixture:credit:erin',source:'fixture:grant',delta:'200'});
    const e1={...native},e2={...native},eopts={locations:opts.locations,getContext:p=>p===e1||p===e2?{owner:'erin',characterId:erin}:null};
    const left=createDealerSession({...eopts,getStore:async()=>({connection:c})}),right=createDealerSession({...eopts,getStore:async()=>({connection:d})});
    const [l,r]=await Promise.all([left.open(e1,'fixture'),right.open(e2,'fixture')]);assert.equal(l.code,'offers');assert.equal(r.code,'offers');
    const results=await Promise.all([left.buy(e1,l.sessionId,l.offers[0].quoteId),right.buy(e2,r.sessionId,r.offers[0].quoteId)]);
    assert.deepEqual(results.map(x=>x.code).sort(),['purchased','recoveryRequired']);assert.equal(await readCash(c,'erin',erin),'140');assert.equal((await listOwned(d,'erin',erin)).vehicles.length,1);
    const full=await right.recover(e2);assert.equal(full.code,'pendingReceipt');assert.equal(full.receipt.balanceAfter,'140');
    // Lose the acknowledgement after its commit. Only visibility changes;
    // another session observes none and a repeated exact ack is harmless.
    let loseAck=true;const uncertain=createDealerSession({...eopts,getStore:async()=>({connection:{query:(...args)=>c.query(...args),tx:async fn=>{const out=await c.tx(fn);if(loseAck){loseAck=false;throw Error('ack lost');}return out;}}})});
    assert.equal((await uncertain.ack(e1,full.quoteId)).code,'unknown');assert.deepEqual(await right.recover(e2),{code:'none'});assert.equal((await right.ack(e2,full.quoteId)).code,'acknowledged');assert.equal((await left.settle(e1,full.quoteId)).code,'settled');
    assert.equal(await readCash(c,'erin',erin),'140');assert.equal((await listOwned(d,'erin',erin)).vehicles.length,1);

  }finally{await Promise.all([x.close(),y.close()]);}
  const restart=connect(url,config);
  try{
    const a=await restart.store();
    assert.deepEqual(await purchase(a.connection,order(id,'same')),{code:'replayed',receipt:first});
  }finally{await restart.close();}
});
