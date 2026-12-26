'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {prepareGround}=require('../packages/rp/inventory/ground');
const {install}=require('../packages/rp/inventory');
const NS='regal:inventory:';
test('actual Inventory preview never creates ground schema on I/read; explicit disposable setup then proves empty without write handlers',async t=>{
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
 await migrate(c);const store=new Store(c);
 const owner='fixture-preview-owner',characterId=(await store.create(owner,'preview','Иван','Север')).id;
 const selected=Object.freeze({owner,characterId});
 const events=new Map(),out=[];let now=1000;
 const p={id:1,health:100,dimension:0,vehicle:null,position:{x:1,y:2,z:3},call:(name,args)=>out.push([name,...args])};
 const mp={events:{add:(name,fn)=>events.set(name,fn)},players:{at:id=>id===1?p:null,exists:x=>x===p||x===1}};
 install(mp,{getContext:()=>selected,getIdentity:()=>selected,getStore:async()=>store,allowGroundPreview:true,canGroundPreview:()=>true,now:()=>now});
 assert.equal(events.has(NS+'groundDrop'),false);assert.equal(events.has(NS+'groundPick'),false);
 const migration=async()=> (await c.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length;
 const state=()=>JSON.parse(out.filter(x=>x[0]===NS+'state').at(-1)[1]);
 events.get(NS+'requestOpen')(p);assert.deepEqual(out[0],[NS+'open','preview']);
 await events.get(NS+'read')(p,'missing');assert.equal(await migration(),0);
 assert.deepEqual(state(),{requestId:'missing',status:'ready',items:[],ground:{mode:'preview',status:'unavailable'}});
 // Preparing the existing schema on a disposable fixture is external to the
 // preview and is never triggered by a read. No test item or transfer needed.
 await prepareGround(c);now+=1000;
 await events.get(NS+'read')(p,'empty');
 assert.deepEqual(state(),{requestId:'empty',status:'ready',items:[],ground:{mode:'preview',status:'ready',items:[]}});
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items')).rows[0].n,0);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts')).rows[0].n,0);
 events.get(NS+'close')(p);now+=1000;const count=out.length;
 await events.get(NS+'read')(p,'closed');assert.equal(out.length,count);
});
