'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');
const {install}=require('../packages/rp/vehicles/session');
const car={id:'1',model:'blista',label:'Blista'};
const NS='regal:garage:';
function fixture(){
  const events=new Map(),outputs=[];
  let time=0,current={owner:'owner',characterId:'1'},native=0;
  const p={id:1,health:100,dimension:0,position:{x:0,y:0,z:30},call:(event,args)=>outputs.push([event,...args])};
  const store={connection:{query:async(sql,[id,owner,cursor])=>{
    if(id!=='1'||owner!=='owner')return {rows:[]};
    if(sql.includes('LEFT JOIN'))return {rows:cursor==='0'?[car]:[{id:null}]};
    return {rows:cursor==='1'?[car]:[]};
  }}};
  install({players:{at:id=>id===p.id?p:null,exists:x=>x===p||x===p.id},events:{add:(name,fn)=>events.set(name,fn)}},{
    bay:{dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90},
    getStore:async()=>store,getContext:()=>current,getIdentity:()=>current,now:()=>time,prepare:async()=>{},
    createAdapter:()=>({spawn:()=>{native++;return {};},destroy:()=>true})
  });
  const call=(key,...args)=>events.get(NS+key)(p,...args);
  const state=()=>{const r=outputs.pop();assert.equal(r[0],NS+'snapshot');return [r[1],JSON.parse(r[2])];};
  return {call,state,p,select:x=>{current=x;},advance:()=>{time+=1001;},outputs,get native(){return native;}};
}
test('only scoped vehicles, precise ID and confirmed runtime states in garage snapshots',async()=>{
  const f=fixture();
  await f.call('list','r1','0');
  assert.deepEqual(f.state(),['r1',{status:'ready',vehicles:[{...car,state:'stored'}],nextCursor:null}]);
  f.advance();await f.call('spawn','op','1');assert.equal(f.native,1);
  f.advance();await f.call('list','r2','0');
  assert.deepEqual(f.state(),['r2',{status:'ready',vehicles:[{...car,state:'active'}],nextCursor:null}]);
  f.advance();await f.call('list','r3','1');
  assert.deepEqual(f.state(),['r3',{status:'ready',vehicles:[],nextCursor:null}]);
  f.advance();await f.call('return','op2','1');
  f.advance();await f.call('list','r4','0');
  assert.equal(f.state()[1].vehicles[0].state,'stored');
  f.advance();f.select({owner:'foreign',characterId:'1'});
  await f.call('list','foreign','0');
  assert.deepEqual(f.state(),['foreign',{status:'unavailable'}]);
});
test('malformed, remote and spammed list calls do not query or expose other records',async()=>{
  const f=fixture();
  await f.call('list','bad','01');await f.call('list','bad','9223372036854775808');
  f.p.position.x=30;await f.call('list','bad','0');f.p.position.x=0;
  assert.equal(f.outputs.length,0);
  await f.call('list','valid','0');assert.equal(f.outputs.length,1);
  await f.call('list','spam','0');assert.equal(f.outputs.length,1);
});
test('lifecycle state is read only after ownership list and does not expose a handle',async()=>{
  const svc=createLifecycle({query:async()=>({rows:[car]})},{isCurrent:()=>true,spawn:()=>{throw Error('uncertain');},destroy:()=>true});
  const claim={owner:'owner',characterId:'1',id:'1',session:{}};
  await svc.spawn(claim);
  assert.equal(svc.stateForOwned('owner','1','1'),'unavailable');
  assert.equal(svc.stateForOwned('other','1','1'),'unavailable');
  assert.equal(svc.stateForOwned('owner','1','5'),'stored');
});
test('open confirmation needs selected character near the bay and is rate limited',async()=>{
  const f=fixture();
  f.select(null);await f.call('requestOpen');assert.equal(f.outputs.length,0);
  f.select({owner:'owner',characterId:'1'});
  f.p.position.x=30;await f.call('requestOpen');assert.equal(f.outputs.length,0);
  f.p.position.x=0;await f.call('requestOpen','foreign');assert.equal(f.outputs.length,0);
  await f.call('requestOpen');assert.deepEqual(f.outputs,[[NS+'open']]);
  await f.call('requestOpen');assert.equal(f.outputs.length,1);
});
