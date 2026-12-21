'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const { migrateGrants,grantFirstAvailable }=require('../packages/rp/inventory/grants');
const { snapshot,moveStack }=require('../packages/rp/inventory/move');

test('one welcome reward chooses a free slot, survives movement and does not consume an event on full inventory',async t=>{
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(s,v)=>pg.query(s,v),tx:f=>pg.transaction(f)};
  await migrate(c);
  await migrateGrants(c);
  const store=new Store(c);
  const character=await store.create('welcome-qa','test-reward','Мария','Север');
  const spec={owner:'welcome-qa',characterId:character.id,eventKey:'system:welcome-supply:v1',item:'water',quantity:1};
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) SELECT $1,s,'toolkit',1 FROM generate_series(1,100) s",[character.id]);
  assert.equal((await grantFirstAvailable(c,{...spec,owner:'foreign'})).code,'denied');
  assert.equal((await grantFirstAvailable(c,spec)).code,'full');
  await c.query('DELETE FROM regal_inventory_slots WHERE character_id=$1 AND slot IN (9,12)',[character.id]);
  const result=await Promise.all([grantFirstAvailable(c,spec),grantFirstAvailable(c,spec)]);
  assert.deepEqual(result.map(x=>x.code).sort(),['granted','replayed']);
  const before=await snapshot(c,spec.owner,character.id);
  assert.deepEqual(before.items.filter(x=>x.item==='water').map(x=>[x.slot,x.quantity]),[[9,1]]);
  assert.equal((await moveStack(c,spec.owner,character.id,'welcome-move',before.version,9,12)).code,'moved');
  assert.equal((await grantFirstAvailable(c,spec)).code,'replayed');
  assert.equal((await grantFirstAvailable(c,{...spec,quantity:2})).code,'conflict');
  const after=await snapshot(c,spec.owner,character.id);
  assert.deepEqual(after.items.filter(x=>x.item==='water').map(x=>[x.slot,x.quantity]),[[12,1]]);
});

test('welcome endpoint only accepts a spawned live character on foot at the pickup, with no supplied item or slot',async()=>{
  const { install,POINT }=require('../packages/rp/inventory/welcome');
  const events={},writes=[],messages=[];
  const player={position:{...POINT},vehicle:null,dimension:0,health:100,
    outputChatBox:s=>messages.push(s),call:(k,v)=>messages.push([k,...v])};
  let context=null, time=1000;
  const adapter=install({events:{add:(k,f)=>events[k]=f}},{
    getContext:()=>context,now:()=>time,getStore:async()=>({}),
    prepare:async()=>({}),grant:async(c,x)=>{writes.push(x);return {code:'granted'};}
  });
  const click=(...args)=>events['regal:welcome:claim'](player,...args);
  await click(); context={owner:'own',characterId:'7'};
  player.position.x+=10;await click();player.position.x=POINT.x;
  player.dimension=1;await click();player.dimension=0;
  player.health=0;await click();player.health=100;
  player.vehicle={};await click();player.vehicle=null;
  await click('water',50);
  assert.deepEqual(writes,[]);
  adapter.showPoint(player);
  await Promise.all([click(),click()]);
  assert.deepEqual(writes,[{owner:'own',characterId:'7',eventKey:'system:welcome-supply:v1',item:'water',quantity:1}]);
  assert.ok(messages.some(s=>typeof s==='string' && /добавлено в инвентарь/i.test(s)));
  time+=1000;
  let ready;const gate=new Promise(r=>{ready=r;});
  const ev={};install({events:{add:(k,f)=>ev[k]=f}},{getContext:()=>context,now:()=>time,getStore:()=>gate,
    prepare:async()=>({}),grant:async(c,x)=>writes.push(x)});
  const pending=ev['regal:welcome:claim'](player);
  context={owner:'own',characterId:'8'};
  ready({});await pending;
  assert.equal(writes.length,1);
});

test('welcome checks current position and dimension after the database becomes ready',async()=>{
  const { install,POINT }=require('../packages/rp/inventory/welcome');
  for(const leave of [
    p=>{p.position.z+=4;},p=>{p.dimension=8;},p=>{p.vehicle={};}
  ]) {
    const events={},writes=[];
    let entered, release;
    const prepareEntered=new Promise(r=>{entered=r;});
    const prepareGate=new Promise(r=>{release=r;});
    const player={position:{...POINT},vehicle:null,dimension:0,health:100,
      outputChatBox:()=>{},call:()=>{}};
    install({events:{add:(k,f)=>events[k]=f}},{
      getContext:()=>({owner:'owner',characterId:'7'}),
      getStore:async()=>({}),prepare:()=>{entered();return prepareGate;},
      grant:async(c,x)=>{writes.push(x);return {code:'granted'};}
    });
    const run=events['regal:welcome:claim'](player);
    await prepareEntered;
    leave(player);
    release();
    await run;
    assert.deepEqual(writes,[]);
  }
});
