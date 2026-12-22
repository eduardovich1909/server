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
