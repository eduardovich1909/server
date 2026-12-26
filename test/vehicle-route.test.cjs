'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createOwnedVehicleRoute}=require('../packages/rp/vehicles/owned-route');
const {createWaypointConfirmer}=require('../client_packages/regal/garage/waypoint');
function routeFixture(){
  const player={},identity=Object.freeze({owner:'fixture',characterId:'1'}),lease={},row={},point=Object.freeze({position:Object.freeze({x:12.5,y:4,z:30}),dimension:3});
  let selected=identity,current=true,location=true,t=100,calls=0,ack=(attempt,p)=>({kind:'confirmed',attempt,x:p.position.x,y:p.position.y,dimension:p.dimension}),hold=null;
  const garage={withOwnedNativeLocation:async(p,i,id,model,fn)=>{assert.equal(p,player);assert.equal(i,identity);assert.equal(id,'1');assert.equal(model,'sultan');if(!location)return null;
    const result=await fn(point,()=>location);return location?result:null;}};
  const config={garage,getIdentity:()=>selected,resolveObservedRow:(p,i,r)=>r===row&&p===player&&i===identity&&current?{vehicleId:'1',model:'sultan',lease}:null,
    canUseRoute:()=>current,nativeWaypointAccepted:true,now:()=>t,placeWaypoint:async(p,a,q,guard)=>{assert.equal(p,player);assert.deepEqual(q,point);assert.ok(Object.isFrozen(q)&&Object.isFrozen(q.position));assert.equal(guard(),true);calls++;if(hold)await hold;return ack(a,q);}};
  return {player,identity,row,point,config,host:createOwnedVehicleRoute(config),calls:()=>calls,select:v=>selected=v,context:v=>current=v,location:v=>location=v,time:v=>t=v,ack:v=>ack=v,hold:v=>hold=v};
}
test('exact trusted observed row, positive native ack only, never raw ID/coords or repeat',async()=>{
  const f=routeFixture();assert.throws(()=>createOwnedVehicleRoute({...f.config,nativeWaypointAccepted:false}));
  assert.equal((await f.host.request(f.player,'1')).code,'invalid');assert.equal((await f.host.request(f.player,{},f.point)).code,'invalid');
  assert.equal((await f.host.request(f.player,{})).code,'denied');assert.equal(f.calls(),0);
  assert.deepEqual(await f.host.request(f.player,f.row),{code:'routed'});assert.equal(f.calls(),1);
  assert.equal((await f.host.request(f.player,f.row)).code,'denied');assert.equal(f.calls(),1);
});
test('unknown/mismatched ack, revoked scope and unavailable native point never report success or retry',async()=>{
  for(const ack of [()=>undefined,()=>true,(a,p)=>({kind:'confirmed',attempt:{},x:p.position.x,y:p.position.y,dimension:p.dimension}),
    (a,p)=>({kind:'confirmed',attempt:a,x:p.position.x+1,y:p.position.y,dimension:p.dimension}),(a,p)=>({kind:'confirmed',attempt:a,x:p.position.x,y:p.position.y,dimension:2})]){
    const f=routeFixture();f.ack(ack);assert.equal((await f.host.request(f.player,f.row)).code,'unknown');assert.equal((await f.host.request(f.player,f.row)).code,'denied');assert.equal(f.calls(),1);
  }
  const f=routeFixture();f.location(false);assert.equal((await f.host.request(f.player,f.row)).code,'unavailable');assert.equal(f.calls(),0);
  for(const revoke of [g=>g.context(false),g=>g.location(false),g=>g.time(8100),g=>g.select({...g.identity}),g=>g.host.invalidate(g.player)]){
    const g=routeFixture();let release;g.hold(new Promise(r=>release=r));const pending=g.host.request(g.player,g.row);
    assert.equal((await g.host.request(g.player,g.row)).code,'busy');revoke(g);release();assert.equal((await pending).code,'unknown');assert.equal(g.calls(),1);
  }
});
function nativeFixture(){
  let active=false,position={x:0,y:0,z:0},dimension=3,writes=0,live=true,enumId=77,blip=12;
  const ui={setNewWaypoint(x,y){writes++;active=true;position={x,y,z:0};},isWaypointActive:()=>active,getWaypointBlipEnumId:()=>enumId,
    getFirstBlipInfoId:n=>n===enumId?blip:0,getBlipInfoIdCoord:()=>position};
  const config={ui,nativeWaypointAccepted:true,getDimension:()=>dimension};
  return {ui,config,place:createWaypointConfirmer(config),writes:()=>writes,guard:()=>live,live:v=>live=v,dimension:v=>dimension=v,
    position:v=>position=v,active:v=>active=v,blip:v=>blip=v,enumId:v=>enumId=v};
}
test('documented void native setter needs exact stable active waypoint getter proof; no blind success',()=>{
  const f=nativeFixture(),attempt={},point={position:{x:12.5,y:4,z:30},dimension:3};
  assert.throws(()=>createWaypointConfirmer({...f.config,nativeWaypointAccepted:false}));
  assert.equal(f.place(attempt,point,f.guard).kind,'confirmed');assert.equal(f.writes(),1);
  f.ui.setNewWaypoint=()=>undefined;f.active(false);assert.equal(f.place(attempt,point,f.guard),null);
  f.active(true);f.position({x:12.6,y:4,z:0});assert.equal(f.place(attempt,point,f.guard),null);
  f.position({x:12.5,y:4,z:0});f.blip(0);assert.equal(f.place(attempt,point,f.guard),null);
  f.blip(12);f.dimension(2);assert.equal(f.place(attempt,point,f.guard),null);
  f.dimension(3);f.live(false);assert.equal(f.place(attempt,point,f.guard),null);
  assert.equal(f.writes(),1);
});
test('revoked row lease never resurrects during callback and contradictory native getter cannot confirm',async()=>{
  const f=routeFixture(),host=createOwnedVehicleRoute({...f.config,placeWaypoint:async(_p,a,point,guard)=>{
    assert.equal(guard(),true);f.context(false);assert.equal(guard(),false);f.context(true);assert.equal(guard(),false);
    return {kind:'confirmed',attempt:a,x:point.position.x,y:point.position.y,dimension:point.dimension};
  }});
  assert.equal((await host.request(f.player,f.row)).code,'unknown');
  const n=nativeFixture(),point={position:{x:12.5,y:4,z:30},dimension:3};let samples=0;
  n.ui.getBlipInfoIdCoord=()=>({x:++samples===1?12.5:13,y:4,z:0});
  assert.equal(n.place({},point,n.guard),null);assert.equal(n.writes(),1);
});
