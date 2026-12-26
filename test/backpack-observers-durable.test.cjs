'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const bag=require('../packages/rp/inventory/backpack');
const {createBackpackObservers,KEY}=require('../packages/rp/inventory/backpack-observers');
test('observer publication reads actual owned durable equip/stow state without changing receipts, items or revision',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:f=>db.transaction(f)};
  await migrate(c);await bag.prepareBackpacks(c);
  const owner='fixture-owner',id=(await new Store(c).create(owner,'observer-bag','Иван','Север')).id;
  const selected=Object.freeze({owner,characterId:id});
  let value='',clock=1000;
  const p={id:1,health:100,model:123,dimension:0,position:{x:0,y:0,z:30},getVariable:k=>{assert.equal(k,KEY);return value;},
    setVariable:(k,v)=>{assert.equal(k,KEY);value=v;}};
  const mp={players:{exists:a=>a===p,at:i=>i===p.id?p:undefined}};
  const publisher=createBackpackObservers(mp,{getIdentity:()=>selected,read:(o,i)=>bag.readEquipped(c,o,i),modelHash:123,now:()=>clock});
  const read=()=>bag.readEquipped(c,owner,id);
  assert.equal(await publisher.refresh(p,selected),'inactive');assert.equal(value,'');
  assert.equal((await bag.claim(c,owner,id)).code,'granted');
  assert.equal((await bag.mutate(c,owner,id,'wear','wear', (await read()).version,[1])).code,'equipped');
  const snapshot=async()=>({
    state:await read(),
    receipts:(await c.query('SELECT request_key FROM regal_backpack_receipts WHERE character_id=$1 ORDER BY request_key',[id])).rows,
    items:(await c.query('SELECT slot,item_key,quantity FROM regal_inventory_slots WHERE character_id=$1 ORDER BY slot',[id])).rows
  });
  const before=await snapshot();
  assert.equal(await publisher.refresh(p,selected),'published');const first=JSON.parse(value);
  clock+=5000;await publisher.pulse();assert.equal(JSON.parse(value).generation,first.generation);
  assert.deepEqual(await snapshot(),before);
  assert.equal((await bag.mutate(c,owner,id,'stow','stow',(await read()).version,[1])).code,'stowed');
  const after=await snapshot();
  clock+=5000;await publisher.pulse();assert.equal(value,'');
  assert.deepEqual(await snapshot(),after);
});
