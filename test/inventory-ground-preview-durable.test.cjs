'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {prepareGround,transfer}=require('../packages/rp/inventory/ground');
const {snapshot}=require('../packages/rp/inventory/move');
const {readNearbyPreview}=require('../packages/rp/inventory/ground-preview');
const point={x:100,y:20,z:18,dimension:0};
test('SELECT-only own-nearby projection distinguishes absent migration, actual empty and exact own situated stacks without mutation',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 await migrate(c);
 const store=new Store(c),owner='owner-preview',id=(await store.create(owner,'preview-a','Иван','Север')).id;
 const alt=(await store.create(owner,'preview-alt','Иван','Юг')).id;
 const foreignOwner='other-preview',foreignId=(await store.create(foreignOwner,'preview-b','Павел','Север')).id;
 let origin=point;
 const read=()=>readNearbyPreview({query:c.query,tx(){assert.fail('preview writes forbidden');}},owner,id,()=>origin);
 assert.deepEqual(await read(),{mode:'preview',status:'unavailable'});
 const migration=async()=> (await c.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length;
 assert.equal(await migration(),0);
 // Explicit setup only in disposable fixture, never via preview read.
 await prepareGround(c);
 assert.deepEqual(await read(),{mode:'preview',status:'ready',items:[]});
 await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2),($1,2,'bandage',1),($1,3,'toolkit',1),($2,1,'water',3)",[id,foreignId]);
 const drop=async(o,a,slot,p)=>{
  const version=(await snapshot(c,o,a)).version;
  const result=await transfer(c,o,a,{action:'drop',req:'fixture-'+slot,version,slot},()=>p);
  assert.equal(result.code,'dropped');
 };
 await drop(owner,id,1,point);
 await drop(owner,id,2,{...point,x:200});
 await drop(owner,id,3,{...point,dimension:1});
 await drop(foreignOwner,foreignId,1,point);
 const before=async()=>({
  inventory:await snapshot(c,owner,id),
  ground:(await c.query('SELECT id::text AS id,character_id,item_key,quantity,dimension,x,y,z FROM regal_ground_items ORDER BY id')).rows,
  receipts:(await c.query('SELECT character_id,request_key FROM regal_ground_receipts ORDER BY op_id')).rows
 });
 const prior=await before();
 assert.deepEqual(await read(),{mode:'preview',status:'ready',items:[{viewSlot:1,item:'water',label:'Вода',quantity:2}]});
 assert.deepEqual(await readNearbyPreview(c,owner,alt,()=>point),{mode:'preview',status:'ready',items:[]});
 assert.deepEqual(await readNearbyPreview(c,foreignOwner,id,()=>point),{mode:'preview',status:'unavailable'});
 origin={...point,x:200};
 assert.deepEqual(await read(),{mode:'preview',status:'ready',items:[{viewSlot:1,item:'bandage',label:'Бинт',quantity:1}]});
 origin={...point,dimension:1};
 assert.deepEqual(await read(),{mode:'preview',status:'ready',items:[{viewSlot:1,item:'toolkit',label:'Набор инструментов',quantity:1}]});
 origin=null;assert.deepEqual(await read(),{mode:'preview',status:'unavailable'});
 assert.deepEqual(await before(),prior);
});
