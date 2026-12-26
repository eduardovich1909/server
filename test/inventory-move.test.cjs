'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const inv=require('../packages/rp/inventory');
test('owned slot to empty slot: revision, replay, conflict, closed destinations and conservation',async t=>{
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(s,v)=>pg.query(s,v),tx:f=>pg.transaction(f)};
  await migrate(c); const store=new Store(c);
  const a=await store.create('inv-alfa','a1','Иван','Снегин'),b=await store.create('inv-beta','b1','Олег','Юркин');
  await inv.migrateInventory(c);
  const ops=require('../packages/rp/inventory/move');await ops.migrateMovement(c);await ops.migrateMovement(c);
  const read=(owner,id)=>ops.snapshot(c,owner,id), move=(owner,id,k,v,from,to)=>ops.moveStack(c,owner,id,k,v,from,to);
  assert.deepEqual(await read('inv-alfa',a.id),{version:'0',items:[]});
  const insert=(slot,item,n)=>c.query('INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,$2,$3,$4)',[a.id,slot,item,n]);
  await insert(1,'water',4);await insert(5,'bandage',2);
  const initial=await read('inv-alfa',a.id);assert.equal(initial.version,'2');
  assert.equal((await move('inv-beta',a.id,'mv1','2',1,34)).code,'denied');
  assert.equal((await move('inv-alfa',a.id,'mv1','2',1,5)).code,'occupied');
  assert.equal((await move('inv-alfa',a.id,'mv1','2',3,4)).code,'empty');
  assert.equal((await move('inv-alfa',a.id,'mv1','2',1,1)).code,'invalid');
  const results=await Promise.all([move('inv-alfa',a.id,'mv1','2',1,34),move('inv-alfa',a.id,'mv2','2',1,39)]);
  assert.deepEqual(results.map(x=>x.code).sort(),['moved','stale']);
  const win=results[0].code==='moved'?['mv1',34]:['mv2',39];
  const again=await move('inv-alfa',a.id,win[0],'2',1,win[1]);assert.equal(again.code,'replayed');
  assert.equal((await move('inv-alfa',a.id,win[0],'2',1,50)).code,'invalid');
  const result=await read('inv-alfa',a.id);assert.equal(result.version,'3');
  assert.deepEqual(result.items.map(x=>[x.slot,x.item,x.quantity]),[[5,'bandage',2],[win[1],'water',4]]);
  assert.deepEqual(await read('inv-beta',b.id),{version:'0',items:[]});
});

test('actual inventory move rolls back slot revision and receipt if selected actor changes during SQL',async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  let identity,armed=null,pooled;
  const c={query:(s,v)=>pg.query(s,v),tx:fn=>pg.transaction(tx=>fn({query:async(s,v)=>{
    const result=await tx.query(s,v);
    if(armed&&s.startsWith(armed.prefix)){const fault=armed;armed=null;fault.revoke();}
    return result;
  }}))};
  await migrate(c);const store=new Store(c),a=await store.create('move-owner','move-test','Анна','Север');
  await inv.migrateInventory(c);
  const ops=require('../packages/rp/inventory/move');await ops.migrateMovement(c);
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'water',2)",[a.id]);
  const events=new Map(),frames=[];let now=1000;
  const actor={id:1,health:100,call:(event,args)=>frames.push([event,args])};
  pooled=actor;identity=Object.freeze({owner:'move-owner',characterId:a.id});
  inv.install({players:{at:id=>id===actor.id?pooled:null,exists:p=>p===pooled},events:{add:(k,f)=>events.set(k,f)}},{
    getContext:()=>identity,getIdentity:()=>identity,getStore:async()=>store,allowMove:true,now:()=>now
  });
  const open=()=>events.get('regal:inventory:requestOpen')(actor);
  const move=key=>events.get('regal:inventory:move')(actor,key,'1',1,2);
  const before=await ops.snapshot(c,'move-owner',a.id);
  const faults=[
    {prefix:'UPDATE regal_inventory_slots SET slot=',revoke:()=>{identity=Object.freeze({...identity});}},
    {prefix:'INSERT INTO regal_inventory_moves',revoke:()=>{pooled={id:actor.id};}},
    {prefix:'DELETE FROM regal_inventory_moves',revoke:()=>{events.get('playerDeath')(actor);events.get('playerSpawn')(actor);}}
  ];
  for(const [index,fault] of faults.entries()){
    now+=1000;open();armed=fault;
    const count=frames.filter(([event])=>event==='regal:inventory:state').length;
    await move('revoked-'+index);
    assert.equal(armed,null,'fault must run after actual SQL');
    assert.deepEqual(await ops.snapshot(c,'move-owner',a.id),before);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves')).rows[0].n,0);
    assert.equal(frames.filter(([event])=>event==='regal:inventory:state').length,count);
    pooled=actor;
  }
  now+=1000;open();await move('legitimate');
  assert.equal((await ops.snapshot(c,'move-owner',a.id)).items[0].slot,2);
  now+=1000;await move('legitimate');
  assert.equal(JSON.parse(frames.at(-1)[1][0]).outcome,'replayed');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves')).rows[0].n,1);
});

test('last native callback inside final move guard cannot commit after quit or selected identity replacement',async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  let armAfterPrune=null;
  const c={query:(s,v)=>pg.query(s,v),tx:fn=>pg.transaction(tx=>fn({query:async(s,v)=>{
    const result=await tx.query(s,v);
    if(s.startsWith('DELETE FROM regal_inventory_moves')&&armAfterPrune){const arm=armAfterPrune;armAfterPrune=null;arm();}
    return result;
  }}))};
  await migrate(c);const store=new Store(c),ops=require('../packages/rp/inventory/move');
  await inv.migrateInventory(c);await ops.migrateMovement(c);
  for(const [n,loss] of ['quit','identity','close','reopen'].entries())await t.test(loss,async()=>{
    const owner='last-move-'+loss,a=await store.create(owner,'last-'+loss,['Анна','Ирина','Елена','Мария'][n],'Север');
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'water',2)",[a.id]);
    const events=new Map(),frames=[];let now=1000,checks=0,armed=false,fired=false;
    let identity=Object.freeze({owner,characterId:a.id}),actor={id:1,health:100,call:(event,args)=>frames.push([event,args])};
    inv.install({players:{at:id=>{
      const observed=actor;
      if(armed&&++checks===24){
        armed=false;fired=true;
        if(loss==='quit')events.get('playerQuit')(actor);
        else if(loss==='identity')identity=Object.freeze({...identity});
        else{
          events.get('regal:inventory:close')(actor);
          if(loss==='reopen')events.get('regal:inventory:requestOpen')(actor);
        }
      }
      return id===observed.id?observed:null;
    },exists:p=>p===actor},events:{add:(k,f)=>events.set(k,f)}},{
      getContext:p=>p===actor?identity:null,getIdentity:p=>p===actor?identity:null,getStore:async()=>store,allowMove:true,now:()=>now
    });
    const open=()=>events.get('regal:inventory:requestOpen')(actor);
    const move=key=>events.get('regal:inventory:move')(actor,key,'1',1,2);
    const before=await ops.snapshot(c,owner,a.id);
    open();armAfterPrune=()=>{armed=true;checks=0;};await move('late');
    assert.equal(fired,true,'fault must run inside final native reproof');
    assert.deepEqual(await ops.snapshot(c,owner,a.id),before);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves WHERE character_id=$1',[a.id])).rows[0].n,0);
    assert.equal(frames.filter(([event])=>event==='regal:inventory:state').length,0);
    now+=1000;actor={...actor,id:2};open();await move('valid');
    assert.equal((await ops.snapshot(c,owner,a.id)).items[0].slot,2);
    now+=1000;await move('valid');assert.equal(JSON.parse(frames.at(-1)[1][0]).outcome,'replayed');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves WHERE character_id=$1',[a.id])).rows[0].n,1);
  });
});
