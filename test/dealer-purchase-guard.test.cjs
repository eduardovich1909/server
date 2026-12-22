'use strict';
// The SQL adapter is deliberately a double; these are authorization/order tests,
// not a substitute for the real PostgreSQL purchase integration.
const test=require('node:test');
const assert=require('node:assert/strict');
const {purchaseAt}=require('../packages/rp/vehicles/purchase');
const point={x:1,y:2,z:3,dimension:0};
const input={owner:'fixture',characterId:'1',orderKey:'purchase:fixture',model:'blista',expectedPrice:'65'};
const player=()=>({position:{...point},dimension:0,health:100});
test('dealer purchase refuses invalid trusted location or lost native access before opening a transaction',async()=>{
  let txs=0; const c={tx(){txs++;throw new Error('must not open transaction');}};
  for(const p of [null,{...player(),dimension:1},{...player(),health:0},{...player(),vehicle:{}},{...player(),position:{x:1,y:2,z:8}}]){
    assert.deepEqual(await purchaseAt(c,input,point,()=>p),{code:'position'});
  }
  assert.deepEqual(await purchaseAt(c,input,{...point,z:Infinity},player),{code:'invalid'});
  assert.deepEqual(await purchaseAt(c,input,point,()=>{throw Error('native gone');}),{code:'position'});
  assert.equal(txs,0);
});
test('dealer purchase rechecks native access after owner lock and after price lookup',async()=>{
  for(const lostAt of ['lock','offer']){
    const p=player(),queries=[];
    const c={tx:fn=>fn({query:async(sql)=>{
      queries.push(sql);
      if(sql.startsWith('SELECT id FROM regal_characters')){if(lostAt==='lock')p.dimension=1;return {rows:[{id:1}]};}
      if(sql.includes('FROM regal_vehicle_purchases'))return {rows:[]};
      if(sql.includes('FROM regal_vehicle_offers')){p.position.x=30;return {rows:[{price:'65'}]};}
      throw new Error('unexpected write '+sql);
    }})};
    assert.deepEqual(await purchaseAt(c,input,point,()=>p),{code:'position'});
    assert.equal(queries.length,lostAt==='lock'?1:3);
  }
});
test('authorized dealer replay does not write or read a changed offer',async()=>{
  let count=0;const c={tx:fn=>fn({query:async(sql)=>{
    count++;
    if(sql.startsWith('SELECT id FROM regal_characters'))return {rows:[{id:1}]};
    if(sql.includes('FROM regal_vehicle_purchases'))return {rows:[{characterId:'1',vehicleId:'2',model:'blista',label:'Blista',price:'65',balanceAfter:'35'}]};
    throw new Error('unexpected write '+sql);
  }})};
  assert.deepEqual(await purchaseAt(c,input,point,player),{code:'replayed',receipt:{vehicle:{id:'2',model:'blista',label:'Blista'},price:'65',balanceAfter:'35'}});
  assert.equal(count,2);
});
test('dealer purchase aborts its transaction if native session disappears while debit is in flight',async()=>{
  let p=player(),rolledBack=false,writes=0;
  const c={tx:async fn=>{try{return await fn({query:async(sql)=>{
      if(sql.startsWith('SELECT id FROM regal_characters'))return {rows:[{id:1}]};
      if(sql.includes('FROM regal_vehicle_purchases'))return {rows:[]};
      if(sql.includes('FROM regal_vehicle_offers'))return {rows:[{price:'65'}]};
      if(sql.includes('FROM regal_cash_ledger'))return {rows:[]};
      if(sql.includes('FROM regal_cash_balances'))return {rows:[{amount:'100'}]};
      if(sql.startsWith('INSERT INTO regal_cash_ledger')){writes++;return {rows:[{operation_key:input.orderKey}]};}
      if(sql.startsWith('INSERT INTO regal_cash_balances')){writes++;p=null;return {rows:[]};}
      throw new Error('unexpected ownership write '+sql);
    }});}catch(e){rolledBack=true;throw e;}}};
  assert.deepEqual(await purchaseAt(c,input,point,()=>p),{code:'position'});
  assert.equal(writes,2);assert.equal(rolledBack,true);
});
