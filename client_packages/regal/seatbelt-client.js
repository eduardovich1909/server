'use strict';
// GTA ped flag: allow fly-through-windscreen. Only the local player's flag is changed.
const WINDSCREEN=32, KEY_B=0x42;
const safely=f=>{try{return f();}catch(_){return undefined;}};
function supportsBelt(kind) {
  // Start with ordinary enclosed road vehicle classes; no bikes, quads or open-wheel cars.
  return Number.isInteger(kind)&&(kind>=0&&kind<=7||kind>=10&&kind<=12||kind>=17&&kind<=20);
}
function getFlag(p) {
  const value=safely(()=>p.getConfigFlag(WINDSCREEN,true));
  return typeof value==='boolean'?value:undefined;
}
function setFlag(p,value) {
  try { p.setConfigFlag(WINDSCREEN,value); return getFlag(p)===value; }
  catch(_) { return false; }
}
function typing(p) {
  const value=safely(()=>p.isTypingInTextChat);
  const state=typeof value==='function'?safely(()=>value.call(p)):value;
  return typeof state==='boolean'?state:undefined;
}
module.exports=function installSeatbelt(mp,isMenuOpen,findDriver,now=Date.now) {
  if(typeof mp.keys?.bind!=='function')return ()=>undefined;
  let belt=null,last=-Infinity,generation={},busy=false,releasing=null;
  function release(p,clear) {
    if(!belt)return;
    const held=belt;
    if(releasing===held){if(clear)belt=null;return;}
    releasing=held;
    try{
      const samePed=()=>belt===held&&p===held.ped&&safely(()=>mp.players.local)===p&&safely(()=>p.handle)===held.pedHandle&&belt===held;
      const valid=samePed();
      const current=valid?getFlag(p):undefined;
      // Do not write to a dropped/reused handle, or overwrite a flag another feature changed.
      if(!valid || !samePed() || current!==false || held.baseline===false || setFlag(p,held.baseline) || clear){if(belt===held)belt=null;}
    }finally{if(releasing===held)releasing=null;}
  }
  function status(p,drive) {
    const epoch=generation;
    let held=belt;
    const car=drive?.car;
    const supported=!!car&&supportsBelt(drive.kind)&&typeof p?.setConfigFlag==='function';
    const retired=held&&(!supported||p!==held.ped||safely(()=>p.handle)!==held.pedHandle||
      car!==held.car||safely(()=>car.handle)!==held.carHandle||safely(()=>car.model)!==held.model);
    if(generation!==epoch||belt!==held)return undefined;
    if(retired){
      release(p,true);
      if(generation!==epoch||belt!==null)return undefined;
      held=null;
    }
    if(!supported||typing(p)===undefined)return undefined;
    const current=getFlag(p);
    // A native getter can reenter B and return the flag it captured before
    // that newer lease. This frame is unknown; never clear the new lease.
    if(current===undefined||generation!==epoch||belt!==held)return undefined;
    if(held&&current!==false)belt=null;
    return belt!==null;
  }
  function inputAllowed(p,game){
    return !!p&&safely(()=>mp.players.local)===p&&!isMenuOpen()&&safely(()=>mp.gui.cursor.visible)===false&&
      safely(()=>game.ui.isPauseMenuActive())===false&&typing(p)===false;
  }
  function sameDrive(p,game,drive){
    if(!drive||!inputAllowed(p,game))return false;
    const latest=findDriver(game,p);
    return !!latest&&latest.car===drive.car&&latest.pedHandle===drive.pedHandle&&latest.carHandle===drive.carHandle&&
      latest.model===drive.model&&latest.kind===drive.kind&&inputAllowed(p,game)&&
      safely(()=>p.vehicle===drive.car&&p.handle===drive.pedHandle&&drive.car.handle===drive.carHandle&&drive.car.model===drive.model)===true;
  }
  function restoreAttempt(p,drive,baseline){
    // A setter may have written before a synchronous lifecycle event. Do
    // not publish the retired attempt or restore a flag on a changed ped.
    const samePed=()=>!belt&&safely(()=>mp.players.local)===p&&safely(()=>p.handle)===drive.pedHandle&&!belt;
    if(baseline===true&&samePed()&&getFlag(p)===false&&samePed())setFlag(p,true);
  }
  mp.keys.bind(KEY_B,false,()=>{
    if(busy||releasing)return;
    busy=true;
    const attempt=generation;
    try{
      const p=safely(()=>mp.players.local), game=mp.game;
      if(!inputAllowed(p,game)||generation!==attempt)return;
      const drive=findDriver(game,p);
      const previous=status(p,drive), at=now();
      if(previous===undefined || at-last<250 || generation!==attempt)return;
      last=at;
      if(previous){if(sameDrive(p,game,drive)&&generation===attempt)release(p,false);return;}
      const baseline=getFlag(p);
      // The last plain lifecycle check follows native reads. A reentrant
      // death/leave/menu invalidates this attempt even if getters agree.
      if(baseline===undefined||!sameDrive(p,game,drive)||generation!==attempt||belt)return;
      const written=setFlag(p,false);
      if(!written||generation!==attempt||!sameDrive(p,game,drive)||generation!==attempt||belt){
        restoreAttempt(p,drive,baseline);
        return;
      }
      belt={ped:p,pedHandle:drive.pedHandle,car:drive.car,carHandle:drive.carHandle,model:drive.model,baseline};
    }finally{busy=false;}
  });
  const reset=()=>{generation={};release(safely(()=>mp.players.local),true);};
  mp.events.add('playerLeaveVehicle',reset);
  mp.events.add('playerDeath',p=>{if(!p || p===safely(()=>mp.players.local))reset();});
  for(const name of ['regal:auth:open','regal:characters:open','playerReady'])mp.events.add(name,reset);
  return status;
};
