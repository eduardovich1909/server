'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const client=require('../client_packages/regal/inventory-client');
const {install}=require('../packages/rp/inventory');
const ns='regal:inventory:', ui='regal:inventoryUI:';

function setup(advance=true){
  const hooks={},remote=[],delivered=[];
  const mp={events:{add:(k,f)=>hooks[k]=f,callRemote:(...v)=>remote.push(v)},
    gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({destroy(){},call:(k,v)=>delivered.push(JSON.parse(v))})}};
  let time=0;client(mp,()=>{},()=>false,()=>time);
  function open(enabled){hooks[ns+'open'](enabled);hooks[ui+'ready']();}
  function state(ground,id=remote.at(-1)[1]){
    if(advance)time+=300;
    hooks[ns+'state'](JSON.stringify({requestId:id,status:'ready',items:[],version:'1',ground}));
  }
  return {hooks,remote,delivered,open,state,close:()=>hooks[ui+'close']()};
}
test('ground disabled does not send close or allow ground actions, even with cached data',()=>{
  const x=setup();x.open();x.state({status:'ready',items:[{dropId:'7'}]});
  try {x.hooks[ui+'groundDrop']?.('1',3);x.hooks[ui+'groundPick']?.('1',1,'7');}
  finally{x.close();}
  assert.deepEqual(x.remote.map(r=>r[0]),[ns+'read']);
});
test('ground only forwards typed intents on confirmed nearby snapshots and invalidates on close',()=>{
  const x=setup();x.open(true);
  try{
    const first=x.remote.at(-1)[1];x.hooks[ui+'groundDrop']?.('1',3);
    x.state({status:'ready',items:[{dropId:'7'}]},'stale');
    assert.equal(x.delivered.length,0);
    x.state({status:'ready',items:[{dropId:'7'}]},first);
    x.hooks[ui+'groundPick']?.('0',1,'7');x.hooks[ui+'groundPick']?.('1',1,'88');
    x.hooks[ui+'groundDrop']?.('1',3,55);
    assert.equal(x.remote.length,1);
    x.hooks[ui+'groundDrop']?.('1',3);
    assert.deepEqual(x.remote.at(-1),[ns+'groundDrop',x.remote.at(-1)[1],'1',3]);
    x.state({status:'ready',items:[{dropId:'7'}]});
    x.hooks[ui+'groundPick']?.('1',4,'7');
    assert.deepEqual(x.remote.at(-1),[ns+'groundPick',x.remote.at(-1)[1],'1',4,'7']);
  }finally{x.close();}
  assert.deepEqual(x.remote.at(-1),[ns+'close']);
});
test('closing before first state or after a failed ground snapshot cannot revive the old capability',()=>{
  const x=setup();x.open(true);const old=x.remote.at(-1)[1];x.close();
  assert.deepEqual(x.remote.at(-1),[ns+'close']);
  x.open(true);
  try {
    x.state({status:'ready',items:[{dropId:'7'}]},old);
    x.state({status:'unavailable'});
    x.hooks[ui+'groundDrop']?.('1',3);
    assert.deepEqual(x.remote.map(r=>r[0]),[ns+'read',ns+'close',ns+'read']);
  }finally{x.close();}
});
test('ground capability is announced only on the enabled server, before the first read',()=>{
  const events={},calls=[],p={id:1,call:(...v)=>calls.push(v)},identity=Object.freeze({owner:'me',characterId:'1'});
  const mp={players:{at:id=>id===1?p:null,exists:v=>v===p},events:{add:(k,f)=>events[k]=f,addCommand(){}}};
  install(mp,{getContext:()=>identity,getIdentity:()=>identity,allowGround:true});
  events[ns+'requestOpen'](p);
  assert.deepEqual(calls,[[ns+'open',[true]]]);
  const missing={};install({events:{add:(k,f)=>missing[k]=f}},{getContext:()=>identity,getIdentity:()=>identity,allowGround:true});
  missing[ns+'requestOpen'](p);
  assert.deepEqual(calls.at(-1),[ns+'open',[]],'missing native membership cannot offer ground');
});

test('a fast follow-up ground action waits and closes without sending a stale intent',async()=>{
  const x=setup(false);x.open(true);x.state({status:'ready',items:[{dropId:'7'}]});
  x.hooks[ui+'groundDrop']('1',3);
  assert.equal(x.remote.at(-1)[0],ns+'groundDrop');
  x.state({status:'ready',items:[{dropId:'7'}]});
  x.hooks[ui+'groundPick']('1',4,'7');
  assert.equal(x.remote.at(-1)[0],ns+'groundDrop');
  x.close();
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.deepEqual(x.remote.map(r=>r[0]),[ns+'read',ns+'groundDrop',ns+'close']);
});
