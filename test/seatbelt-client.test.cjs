'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
function fixture() {
  const events={},writes=[];
  let key,time=0,locked=false,flag=true,permit=true,driver=9,cursor=false,pause=false;
  const car={handle:14,model:22,getClass:()=>6,getPedInSeat:()=>driver,getSpeed:()=>0};
  const local={handle:9,vehicle:car,isTypingInTextChat:false,
    getConfigFlag(n){assert.equal(n,32);return flag;},
    setConfigFlag(n,v){assert.equal(n,32);writes.push(v);if(permit)flag=v;}};
  const mp={players:{local},game:{vehicle:{getModelNumberOfSeats:()=>2},ui:{isPauseMenuActive:()=>pause}},
    gui:{cursor:{get visible(){return cursor;}},chat:{}},keys:{bind(n,down,f){assert.equal(n,0x42);assert.equal(down,false);key=f;}},
    events:{add:(name,f)=>events[name]=f}};
  const make=require('../client_packages/regal/hud-telemetry');
  const controller=require('../client_packages/regal/seatbelt-client')(mp,()=>locked,make.driverVehicle,()=>time);
  const sample=make(mp,()=>time,controller);
  return {mp,local,car,writes,events,sample,press(){time+=500;key();},driver:v=>{driver=v;},
    locked:v=>{locked=v;},cursor:v=>{cursor=v;},pause:v=>{pause=v;},permit:v=>{permit=v;},setFlag:v=>{flag=v;},flag:()=>flag};
}
test('B only works for a supported driver outside chat, pause and menus, restoring previous native state on leave',()=>{
  const a=fixture();
  assert.equal(a.sample().vehicle.belted,false);assert.deepEqual(a.writes,[]);
  a.locked(true);a.press();a.locked(false);
  a.cursor(true);a.press();a.cursor(false);
  a.pause(true);a.press();a.pause(false);
  a.local.isTypingInTextChat=true;a.press();a.local.isTypingInTextChat=false;
  a.driver(7);a.press();a.driver(9);
  a.car.getClass=()=>8;a.press();a.car.getClass=()=>6;
  assert.deepEqual(a.writes,[]);
  a.press();assert.equal(a.flag(),false);assert.equal(a.sample().vehicle.belted,true);
  a.local.vehicle=null;a.events.playerLeaveVehicle(a.car);
  assert.equal(a.flag(),true);assert.equal(a.sample().vehicle,undefined);
  a.local.vehicle=a.car;assert.equal(a.sample().vehicle.belted,false);
  assert.deepEqual(a.writes,[false,true]);
});
test('failed native writes never report success, and switching seats or vehicles resets without leaking native state',()=>{
  const a=fixture();a.permit(false);a.press();assert.equal(a.sample().vehicle.belted,false);
  a.permit(true);a.press();assert.equal(a.sample().vehicle.belted,true);
  a.press();assert.equal(a.sample().vehicle.belted,false);assert.equal(a.flag(),true);
  a.press();a.local.vehicle={...a.car,handle:25};assert.equal(a.sample().vehicle.belted,false);
  assert.equal(a.flag(),true);
  a.local.isTypingInTextChat=undefined;a.press();assert.equal(a.sample().vehicle.belted,undefined);
  assert.deepEqual(a.writes,[false,false,true,false,true]);
});

test('B rechecks exact driver and native vehicle after flag reads before changing local windscreen flag',()=>{
  for(const revoke of [
    a=>{a.local.vehicle=null;},a=>a.driver(7),a=>{a.local.vehicle={...a.car};},
    a=>{a.car.model=23;},a=>{a.car.handle=15;},a=>{a.mp.players.local={...a.local};},
    a=>a.locked(true),a=>a.cursor(true),a=>a.pause(true),a=>{a.local.isTypingInTextChat=true;}
  ]){
    const a=fixture(),original=a.local.getConfigFlag;let reads=0;
    a.local.getConfigFlag=function(n){const v=original.call(this,n);if(++reads===2)revoke(a);return v;};
    a.press();assert.deepEqual(a.writes,[],'revoked native or modal context cannot set flag');
    assert.equal(a.flag(),true);
  }
});

test('changing model on the same native wrapper retires the old belt; a setter transition restores only the actual local ped',()=>{
 const a=fixture();a.press();assert.equal(a.sample().vehicle.belted,true);
 a.car.model=23;assert.equal(a.sample().vehicle.belted,false);assert.equal(a.flag(),true);
 const b=fixture(),set=b.local.setConfigFlag;
 b.local.setConfigFlag=function(n,v){set.call(this,n,v);if(v===false)b.local.vehicle=null;};
 b.press();assert.deepEqual(b.writes,[false,true]);assert.equal(b.flag(),true);assert.equal(b.sample().vehicle,undefined);
 const c=fixture();c.press();const get=c.local.getConfigFlag;
 c.local.getConfigFlag=function(n){const v=get.call(this,n);c.mp.players.local={...c.local};return v;};
 c.local.vehicle=null;c.events.playerLeaveVehicle(c.car);assert.deepEqual(c.writes,[false]);
});

for(const retire of [
 ['local death',a=>a.events.playerDeath(a.local)],
 ['vehicle leave',a=>a.events.playerLeaveVehicle(a.car)],
 ['character menu',a=>a.events['regal:characters:open']()]
])test('B cannot publish a belt lease retired inside native setter: '+retire[0],()=>{
 const a=fixture(),set=a.local.setConfigFlag;let fire=true;
 a.local.setConfigFlag=function(n,v){set.call(this,n,v);if(v===false&&fire){fire=false;retire[1](a);}};
 a.press();assert.equal(a.sample().vehicle.belted,false);assert.equal(a.flag(),true);assert.deepEqual(a.writes,[false,true]);
 a.press();assert.equal(a.sample().vehicle.belted,true);assert.equal(a.flag(),false);
 a.press();assert.equal(a.sample().vehicle.belted,false);assert.equal(a.flag(),true);
});

test('B rejects lifecycle loss in baseline/readback and does not restore a replaced local actor',()=>{
 for(const when of [2,3]){
  const a=fixture(),get=a.local.getConfigFlag;let reads=0;
  a.local.getConfigFlag=function(n){const result=get.call(this,n);if(++reads===when)a.events.playerDeath(a.local);return result;};
  a.press();assert.equal(a.sample().vehicle.belted,false);assert.equal(a.flag(),true);
  assert.deepEqual(a.writes,when===2?[]:[false,true]);
 }
 const b=fixture(),set=b.local.setConfigFlag;
 b.local.setConfigFlag=function(n,v){set.call(this,n,v);if(v===false){b.events.playerDeath(b.local);b.mp.players.local={...b.local};}};
 b.press();assert.deepEqual(b.writes,[false]);assert.equal(b.sample().vehicle.belted,false);
});

test('foreign death does not revoke local driver; reentrant B and release reset do not double-write',()=>{
 const a=fixture(),set=a.local.setConfigFlag;
 a.local.setConfigFlag=function(n,v){
  if(v===false){a.events.playerDeath({handle:100});a.press();}
  else a.events.playerLeaveVehicle(a.car);
  set.call(this,n,v);
 };
 a.press();assert.equal(a.sample().vehicle.belted,true);assert.deepEqual(a.writes,[false]);
 a.press();assert.equal(a.sample().vehicle.belted,false);assert.deepEqual(a.writes,[false,true]);
});

test('HUD flag read cannot clear a newer belt acquired reentrantly by B',()=>{
 const a=fixture(),get=a.local.getConfigFlag;let reenter=true;
 a.local.getConfigFlag=function(n){
  const captured=get.call(this,n);
  if(reenter){reenter=false;a.press();}
  return captured;
 };
 assert.equal(a.sample().vehicle.belted,undefined,'overlapping frame is unknown');assert.equal(a.flag(),false);
 assert.equal(a.sample().vehicle.belted,true,'next authoritative HUD sample retains nested belt');
 a.local.vehicle=null;a.events.playerLeaveVehicle(a.car);
 assert.equal(a.flag(),true);assert.deepEqual(a.writes,[false,true]);
});

test('B cannot acquire another lease from a getter during release',()=>{
 const a=fixture();a.press();
 const get=a.local.getConfigFlag;let reenter=true;
 a.local.getConfigFlag=function(n){const value=get.call(this,n);if(reenter){reenter=false;a.press();}return value;};
 a.events['regal:characters:open']();
 assert.deepEqual(a.writes,[false,true]);assert.equal(a.flag(),true);assert.equal(a.sample().vehicle.belted,false);
});
