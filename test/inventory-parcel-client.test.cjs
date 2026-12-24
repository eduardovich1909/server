'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/inventory-client');
const ns='regal:inventory:',ui='regal:inventoryUI:',id='a'.repeat(32);
test('native inventory parcel lookup requires the current authenticated inventory snapshot and cancels stale callbacks',()=>{
 const hooks={},remote=[],calls=[],lookups=[];let destroyed=0,route=0;
 const mp={events:{add:(k,f)=>hooks[k]=f,callRemote:(...v)=>remote.push(v)},gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({destroy(){destroyed++;},call:(...v)=>calls.push(v)})}};
 install(mp,()=>{},()=>false,Date.now,{lookupParcel(job,cb){lookups.push({job,cb});return true;}});
 const open=()=>{hooks[ns+'open'](false);hooks[ui+'ready']();};
 const state=()=>hooks[ns+'state'](JSON.stringify({requestId:remote.at(-1)[1],status:'ready',items:[{slot:1,item:'delivery_parcel',quantity:1,parcelJobId:id}]}));
 open();
 try{
  hooks[ui+'parcelInfo'](id);assert.equal(lookups.length,0);state();
  hooks[ui+'parcelInfo']('b'.repeat(32));hooks[ui+'parcelInfo'](id,10);assert.equal(lookups.length,0);
  hooks[ui+'parcelInfo'](id);assert.equal(lookups.length,1);lookups[0].cb({jobId:id,address:'Адрес'});
  assert.deepEqual(JSON.parse(calls.at(-1)[1]),{jobId:id,status:'ready',address:'Адрес'});
  hooks[ui+'parcelRoute'](id);hooks[ui+'parcelCancel']();lookups[1].cb({jobId:id,address:'Адрес'},()=>{route++;return true;});
  assert.equal(route,0);assert.equal(destroyed,0);
  hooks[ui+'parcelRoute'](id);lookups[2].cb({jobId:id,address:'Адрес'},()=>{route++;return true;});
  assert.equal(route,1);assert.equal(destroyed,1);
  open();state();hooks[ui+'parcelRoute'](id);hooks['regal:auth:open']();lookups[3].cb({jobId:id,address:'Адрес'},()=>{route++;return true;});
  assert.equal(route,1);
 }finally{hooks[ui+'close']();}
});

test('confirmed delivery inventory mismatch rereads the existing snapshot and discards a removed card',()=>{
 const hooks={},remote=[],calls=[];let watch,lookup,time=1000;
 const mp={events:{add:(k,f)=>hooks[k]=f,callRemote:(...v)=>remote.push(v)},gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({destroy(){},call:(...v)=>calls.push(v)})}};
 install(mp,()=>{},()=>false,()=>time,{watchInventory(fn){watch=fn;},lookupParcel(_job,cb){lookup=cb;return true;}});
 const view=(items,version)=>hooks[ns+'state'](JSON.stringify({requestId:remote.at(-1)[1],status:'ready',items,version}));
 hooks[ns+'open'](false);hooks[ui+'ready']();
 try{
  const parcel={slot:1,item:'delivery_parcel',quantity:1,parcelJobId:id};view([parcel],'1');
  watch?.([id]);assert.equal(remote.length,1);
  hooks[ui+'parcelInfo'](id);assert.ok(lookup);
  time+=160;watch?.([]);lookup(null);assert.equal(remote.length,2);assert.equal(remote.at(-1)[0],ns+'read');
  view([],'2');assert.deepEqual(JSON.parse(calls.at(-1)[1]).items,[]);
  lookup=null;hooks[ui+'parcelRoute'](id);assert.equal(lookup,null);
  watch?.([]);assert.equal(remote.length,2);
 } finally {hooks[ui+'close']();}
 assert.equal(watch,null);
});

test('parcel invalidation racing initial read waits for the server read cooldown and never resends a mutation',()=>{
 const hooks={},remote=[];let watch,time=1000;
 const mp={events:{add:(k,f)=>hooks[k]=f,callRemote:(...v)=>remote.push(v)},gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({destroy(){},call(){}})}};
 install(mp,()=>{},()=>false,()=>time,{watchInventory(fn){watch=fn;}});
 hooks[ns+'open'](false);hooks[ui+'ready']();
 try{
  watch([]);hooks[ns+'state'](JSON.stringify({requestId:remote.at(-1)[1],status:'ready',items:[{slot:1,item:'delivery_parcel',quantity:1,parcelJobId:id}],version:'1'}));
  assert.equal(remote.length,1);time+=160;hooks.render?.();assert.equal(remote.length,2);assert.equal(remote.at(-1)[0],ns+'read');
  hooks.render?.();assert.equal(remote.length,2);
 } finally{hooks[ui+'close']();}
});
