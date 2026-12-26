'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install}=require('../packages/rp/inventory');
const ns='regal:inventory:',owner='fixture-owner',id='12';
const unavailable={mode:'preview',status:'unavailable'};
const view={mode:'preview',status:'ready',items:[{viewSlot:1,item:'water',label:'Вода',quantity:2}]};
const row={characterId:id,dropId:'17',dimension:'0',x:1,y:2,z:3,item:'water',label:'Вода',quantity:2};
const empty={characterId:id,dropId:null,dimension:null,x:null,y:null,z:null,item:null,label:null,quantity:null};
function fixture(extra={}){
 const handlers=new Map(),out=[],commands=[],calls=[];let now=1000,allowed=true,identity={owner,characterId:id},rows=[row],queryHold=null,storeHold=null,present=true;
 const player={id:1,health:100,dimension:0,vehicle:null,position:{x:1,y:2,z:3},call:(name,args)=>out.push([name,...args])};
 const service={list:async()=>{calls.push('list');return [];},snapshot:async()=>{calls.push('snapshot');return {version:'3',items:[]};},
  move:async()=>{calls.push('move');return {code:'moved'};}};
 const connection={query:async(sql,args)=>{
   calls.push('preview');
   assert.match(sql,/^SELECT /);assert.deepEqual(args,[id,owner,player.dimension]);
   if(queryHold)await queryHold;return {rows};
 },tx(){assert.fail('no read-only migration, transaction or writes');}};
 const mp={events:{add:(n,f)=>handlers.set(n,f),addCommand:n=>commands.push(n)},players:{exists:p=>present&&(p===player||p===player.id),at:i=>present&&i===player.id?player:null}};
 install(mp,{getContext:()=>identity,getIdentity:()=>identity,getInventory:async()=>service,
   getStore:async()=>{calls.push('store');if(storeHold)await storeHold;return {connection};},
   getGround:()=>assert.fail('no ground write adapter'),allowGroundPreview:true,canGroundPreview:()=>allowed,now:()=>now,...extra});
 const open=()=>handlers.get(ns+'requestOpen')(player);
 const read=async(key='r1')=>handlers.get(ns+'read')(player,key);
 const state=()=>JSON.parse(out.filter(x=>x[0]===ns+'state').at(-1)[1]);
 return {player,handlers,out,commands,calls,open,read,state,tick:()=>now+=1000,allow:v=>allowed=v,rows:v=>rows=v,
  change:()=>identity={...identity},holdQuery:v=>queryHold=v,holdStore:v=>storeHold=v,lose:()=>present=false};
}
test('explicit trusted preview uses I open/read/close, actual SELECT projection, no write remotes or lazy ground migration',async()=>{
 const f=fixture();f.open();assert.deepEqual(f.out,[[ns+'open','preview']]);
 assert.equal(f.handlers.has(ns+'groundDrop'),false);assert.equal(f.handlers.has(ns+'groundPick'),false);
 assert.equal(f.handlers.has(ns+'close'),true);assert.deepEqual(f.commands,[]);
 assert.deepEqual(f.calls,[]);
 await f.read();assert.deepEqual(f.state(),{requestId:'r1',status:'ready',items:[],ground:view});
 assert.deepEqual(f.calls,['list','store','preview']);
 f.handlers.get(ns+'close')(f.player);f.tick();await f.read('late');
 assert.equal(f.out.length,2);assert.equal(f.calls.length,3);
});
test('preview opt-in is separately gated and requires exact selected reference; no mixed transfer profile',async()=>{
 const f=fixture({canGroundPreview:()=>false});f.open();assert.deepEqual(f.out,[[ns+'open']]);
 await f.read();assert.deepEqual(f.state(),{requestId:'r1',status:'ready',items:[]});assert.deepEqual(f.calls,['list']);
 assert.throws(()=>fixture({allowGround:true}),/ground preview/i);
 assert.throws(()=>fixture({getIdentity:undefined}),/ground preview/i);
 const g=fixture({allowGroundPreview:false});g.open();await g.read();assert.equal(g.handlers.has(ns+'close'),false);assert.equal(g.state().ground,undefined);
});
test('lost gate, native dimension, health or failed SQL gives unavailable without losing personal inventory',async()=>{
 for(const lose of [f=>f.allow(false),f=>f.player.health=0,f=>f.player.vehicle={}]){
  const f=fixture();f.open();lose(f);await f.read();assert.deepEqual(f.state(),{requestId:'r1',status:'ready',items:[],ground:unavailable});
 }
 const f=fixture();f.open();f.rows([]);await f.read();assert.deepEqual(f.state().ground,unavailable);
 f.rows([empty]);f.tick();await f.read('empty');assert.deepEqual(f.state().ground,{mode:'preview',status:'ready',items:[]});
 const failed=fixture({getStore:()=>Promise.reject(Error('private secret'))});failed.open();await failed.read();
 assert.deepEqual(failed.state().ground,unavailable);
});
test('revoked entitlement cannot revive same preview session until explicit reopen',async()=>{
 const f=fixture();f.open();await f.read();f.allow(false);f.tick();await f.read('revoked');assert.deepEqual(f.state().ground,unavailable);
 f.allow(true);f.tick();await f.read('still');assert.deepEqual(f.state().ground,unavailable);
 assert.equal(f.calls.filter(c=>c==='preview').length,1);
 f.handlers.get(ns+'close')(f.player);f.open();await f.read('new');assert.deepEqual(f.state().ground,view);
});
test('close, selected identity replacement, and death suppress late preview delivery; ordinary mutation stays separate',async()=>{
 for(const revoke of [
  f=>f.handlers.get(ns+'close')(f.player),
  f=>f.change(), f=>f.handlers.get('playerDeath')(f.player),f=>f.handlers.get('playerSpawn')(f.player)
 ]){
  const f=fixture();let release;f.holdQuery(new Promise(r=>release=r));f.open();
  const pending=f.read();while(!f.calls.includes('preview'))await Promise.resolve();
  revoke(f);release();await pending;assert.deepEqual(f.out,[[ns+'open','preview']]);
 }
 const f=fixture({allowMove:true});f.open();await f.read();f.tick();
 await f.handlers.get(ns+'move')(f.player,'move','3',1,2);
 assert.deepEqual(f.state(),{requestId:'move',status:'ready',items:[],version:'3',canMove:true,ground:view,outcome:'moved'});
 assert.equal(f.handlers.has(ns+'groundPick'),false);
});
test('native or eligibility changes during store/SQL waits cannot leak a stale nearby snapshot',async()=>{
 const f=fixture();let release;f.holdStore(new Promise(r=>release=r));f.open();const p=f.read();
 while(!f.calls.includes('store'))await Promise.resolve();f.allow(false);release();await p;
 assert.deepEqual(f.state().ground,unavailable);assert.equal(f.calls.includes('preview'),false);
 const g=fixture();let resolve;g.holdQuery(new Promise(r=>resolve=r));g.open();const pending=g.read();
 while(!g.calls.includes('preview'))await Promise.resolve();g.player.dimension=1;resolve();await pending;
 assert.deepEqual(g.state().ground,unavailable);
});

test('recycled native pool member or mutated selected identity cannot open or receive old preview reply',async()=>{
 const f=fixture({canGroundPreview:(_p,c)=>{c.characterId='13';return true;}});
 f.open();assert.deepEqual(f.out,[]);
 const g=fixture();g.lose();g.open();assert.deepEqual(g.out,[]);
 const h=fixture();let release;h.holdQuery(new Promise(r=>release=r));h.open();const pending=h.read();
 while(!h.calls.includes('preview'))await Promise.resolve();
 h.lose();release();await pending;assert.deepEqual(h.out,[[ns+'open','preview']]);
});
test('permission denial with changed identity and movement at final response boundary fail closed',async()=>{
 const denied=fixture({canGroundPreview:(_p,c)=>{c.characterId='13';return false;}});
 denied.open();assert.deepEqual(denied.out,[]);
 const f=fixture();let reads=0,position={x:1,y:2,z:3};
 Object.defineProperty(f.player,'position',{get(){
   if(++reads===5)queueMicrotask(()=>{position={x:100,y:2,z:3};});
   return position;
 }});
 f.open();await f.read();assert.deepEqual(f.state().ground,unavailable);
});
test('same native wrapper with a new numeric ID cannot inherit in-flight preview session',async()=>{
 const f=fixture();let release;f.holdQuery(new Promise(r=>release=r));f.open();const pending=f.read();
 while(!f.calls.includes('preview'))await Promise.resolve();
 f.player.id++;release();await pending;assert.deepEqual(f.out,[[ns+'open','preview']]);
});
