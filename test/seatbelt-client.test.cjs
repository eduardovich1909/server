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
  const mp={players:{local},game:{vehicle:{getVehicleModelNumberOfSeats:()=>2},ui:{isPauseMenuActive:()=>pause}},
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
