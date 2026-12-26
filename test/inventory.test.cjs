'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const backend=()=>require('../packages/rp/inventory');
function conn(pg){return {query:(s,v)=>pg.query(s,v),tx:f=>pg.transaction(f)};}
test('personal slots: persisted, constrained, owned, no default item grants',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'regal-inv-'));let pg=new PGlite(dir);
  t.after(async()=>{await pg.close();await fs.rm(dir,{recursive:true,force:true});});
  let c=conn(pg);await migrate(c);const store=new Store(c);
  const a=await store.create('test-owner-a','a1','Иван','Снегин'),b=await store.create('test-owner-b','b1','Олег','Юркин');
  await backend().migrateInventory(c);await backend().migrateInventory(c);
  assert.deepEqual(await backend().listSlots(c,'test-owner-a',a.id),[]);
  assert.equal(await backend().listSlots(c,'test-owner-a',b.id),null);
  const sql='INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,$2,$3,$4)';
  await c.query(sql,[a.id,100,'water',2]);
  for(const args of [[a.id,0,'water',1],[a.id,101,'water',1],[a.id,100,'bandage',1],[a.id,4,'water',0],[a.id,4,'unknown',1]])await assert.rejects(c.query(sql,args));
  await pg.close(); pg=new PGlite(dir);c=conn(pg);
  assert.deepEqual(await backend().listSlots(c,'test-owner-a',a.id),[{slot:100,item:'water',label:'Вода',quantity:2}]);
  assert.deepEqual(await backend().listSlots(c,'test-owner-b',b.id),[]);
});
test('native open and read events use a selected server identity; stale replies do not leave the server',async()=>{
  let t=1000,ctx=null,release,queries=0;const ev={},cmd={},out=[];
  const player={call:(name,args)=>out.push([name,...args])};
  const svc={list:async(owner,id)=>{queries++;assert.deepEqual([owner,id],['trusted','7']);return new Promise(r=>{release=r;});}};
  backend().install({events:{add:(k,f)=>ev[k]=f,addCommand:(k,f)=>cmd[k]=f}},{getContext:()=>ctx,getInventory:async()=>svc,now:()=>t});
  ev['regal:inventory:requestOpen'](player);await ev['regal:inventory:read'](player,'r1');assert.equal(out.length,0);
  ctx={owner:'trusted',characterId:'7'};ev['regal:inventory:requestOpen'](player);assert.equal(out[0][0],'regal:inventory:open');
  await ev['regal:inventory:read'](player,'r1','malicious');assert.equal(queries,0);
  const pull=ev['regal:inventory:read'](player,'r1');await Promise.resolve();ctx=null;
  release([]);await pull;assert.equal(out.length,1);
  ctx={owner:'trusted',characterId:'7'};t+=2000;ev['regal:inventory:requestOpen'](player);
  const ok=ev['regal:inventory:read'](player,'r2');await Promise.resolve();release([]);await ok;
  assert.deepEqual(JSON.parse(out.at(-1)[1]),{requestId:'r2',status:'ready',items:[]});
  t+=2000;const late=ev['regal:inventory:read'](player,'r3');await Promise.resolve();ev.playerQuit(player);release([]);await late;
  assert.equal(out.filter(r=>r[0]==='regal:inventory:state').length,1);
});
test('read-only clients never acquire cursor over another modal; stale snapshots cannot reopen',()=>{
  const adapter=require('../client_packages/regal/inventory-client'); const ev={},calls=[],remote=[],cursors=[];
  let b;const mp={events:{add:(k,f)=>ev[k]=f,callRemote:(...args)=>remote.push(args)},gui:{cursor:{visible:true,show(v){this.visible=v;cursors.push(v);}}},browsers:{new:()=>{b={call:(...a)=>calls.push(a),destroy:()=>calls.push(['destroy'])};return b;}}};
  adapter(mp);ev['regal:inventory:open']();assert.equal(b,undefined);
  mp.gui.cursor.visible=false;ev['regal:inventory:open']();ev['regal:inventoryUI:ready']();const req=remote[0][1];assert.equal(remote[0][0],'regal:inventory:read');
  ev['regal:inventory:state'](JSON.stringify({requestId:'other',status:'ready',items:[]}));assert.equal(calls.length,0);
  ev['regal:inventory:state'](JSON.stringify({requestId:req,status:'ready',items:[]}));assert.equal(calls.length,1);
  ev['regal:inventoryUI:close']();assert.deepEqual(cursors,[true,false]);ev['regal:inventory:state'](JSON.stringify({requestId:req,status:'ready',items:[]}));assert.equal(calls.length,2);
});
test('movement is feature gated and uses only the authenticated selected character',async()=>{
  for(const enabled of [false,true]){
    const ev={},cmd={},calls=[],out=[];let time=1000;
    const player={id:1,health:100,call:(...a)=>out.push(a)},identity=Object.freeze({owner:'real',characterId:'12'});
    const service={move:async(...a)=>{const current=a.pop();assert.equal(current(),true);calls.push(a);return{code:'moved'};},snapshot:async()=>({version:'4',items:[]})};
    backend().install({players:{at:id=>id===player.id?player:null,exists:p=>p===player},events:{add:(k,f)=>ev[k]=f,addCommand:(k,f)=>cmd[k]=f}},{getContext:()=>identity,getIdentity:()=>identity,getInventory:async()=>service,allowMove:enabled,now:()=>time});
    const apply=ev['regal:inventory:move'];if(!enabled){assert.equal(apply,undefined);continue;}
    await apply(player,'r','3',1,4);assert.deepEqual(calls,[]);ev['regal:inventory:requestOpen'](player);
    await apply(player,'r','3',1,4,'another-char');assert.deepEqual(calls,[]);
    await apply(player,'r','3',1,4);assert.deepEqual(calls,[['real','12','r','3',1,4]]);
    const reply=JSON.parse(out.at(-1)[1][0]);assert.deepEqual(reply,{requestId:'r',status:'ready',items:[],version:'4',canMove:true,outcome:'moved'});
  }
});

test('inventory read starts while CEF loads, buffers only its correlated response, and drops it on close',()=>{
  const install=require('../client_packages/regal/inventory-client');
  const handlers={},sent=[],seen=[];
  const mp={events:{add:(key,fn)=>handlers[key]=fn,callRemote:(...args)=>sent.push(args)},gui:{cursor:{visible:false,show(){}}},
    browsers:{new:()=>({call:(...args)=>seen.push(args),destroy(){}})}};
  install(mp);
  const event=(name,...args)=>handlers['regal:inventory:'+name](...args);
  const ui=(name,...args)=>handlers['regal:inventoryUI:'+name](...args);
  const readyState=id=>JSON.stringify({requestId:id,status:'ready',items:[]});
  event('open');
  assert.equal(sent[0]?.[0],'regal:inventory:read');
  ui('wear','2',1);ui('retry');assert.equal(sent.length,1);
  event('state',readyState('wrong'));event('state',readyState(sent[0][1]));assert.equal(seen.length,0);
  ui('ready');ui('ready');
  assert.equal(sent.length,1);assert.deepEqual(seen,[['regal:inventoryUI:state',readyState(sent[0][1])]]);
  ui('close');event('open');event('state',readyState(sent[1][1]));ui('close');
  event('open');ui('ready');assert.equal(seen.length,1);
  event('state',readyState(sent[2][1]));assert.equal(seen.length,2);
  ui('close');
});

test('new selected identity opens its own inventory while an old read is still pending',async()=>{
 const ev={},out=[],release=[];let ctx={owner:'owner',characterId:'1'},now=1000;
 const player={call:(...args)=>out.push(args)};
 backend().install({events:{add:(name,fn)=>ev[name]=fn,addCommand(){}}},{getContext:()=>ctx,getInventory:async()=>({list:(_owner,id)=>new Promise(resolve=>release.push({id,resolve}))}),now:()=>now});
 ev['regal:inventory:requestOpen'](player);const old=ev['regal:inventory:read'](player,'old');await Promise.resolve();
 ctx={owner:'owner',characterId:'2'};now+=100;ev['regal:inventory:requestOpen'](player);
 assert.equal(out.filter(a=>a[0]==='regal:inventory:open').length,2);
 const newer=ev['regal:inventory:read'](player,'new');await Promise.resolve();assert.deepEqual(release.map(x=>x.id),['1','2']);
 release[1].resolve([{slot:2,item:'water',label:'Вода',quantity:2}]);await newer;release[0].resolve([]);await old;
 assert.equal(out.filter(a=>a[0]==='regal:inventory:state').length,1);assert.equal(JSON.parse(out.at(-1)[1][0]).requestId,'new');
});
