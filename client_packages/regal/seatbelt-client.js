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
  let belt=null,last=-Infinity;
  function release(p,clear) {
    if(!belt)return;
    const valid=p===belt.ped && safely(()=>p.handle)===belt.pedHandle;
    const current=valid?getFlag(p):undefined;
    // Do not write to a dropped/reused handle, or overwrite a flag another feature changed.
    if(!valid || current!==false || belt.baseline===false || setFlag(p,belt.baseline) || clear)belt=null;
  }
  function status(p,drive) {
    const car=drive?.car;
    const supported=!!car&&supportsBelt(drive.kind)&&typeof p?.setConfigFlag==='function';
    if(belt && (!supported || p!==belt.ped || safely(()=>p.handle)!==belt.pedHandle ||
      car!==belt.car || safely(()=>car.handle)!==belt.carHandle))release(p,true);
    if(!supported || typing(p)===undefined)return undefined;
    const current=getFlag(p);
    if(current===undefined)return undefined;
    if(belt && current!==false)belt=null;
    return belt!==null;
  }
  mp.keys.bind(KEY_B,false,()=>{
    const p=safely(()=>mp.players.local), game=mp.game;
    if(!p || isMenuOpen() || safely(()=>mp.gui.cursor.visible)===true ||
      safely(()=>game.ui.isPauseMenuActive())===true || typing(p)!==false)return;
    const drive=findDriver(game,p);
    const previous=status(p,drive), at=now();
    if(previous===undefined || at-last<250)return;
    last=at;
    if(previous){release(p,false);return;}
    const baseline=getFlag(p);
    if(baseline!==undefined && setFlag(p,false))belt={ped:p,pedHandle:p.handle,car:drive.car,carHandle:drive.car.handle,baseline};
  });
  const reset=()=>release(safely(()=>mp.players.local),true);
  mp.events.add('playerLeaveVehicle',reset);
  mp.events.add('playerDeath',p=>{if(!p || p===safely(()=>mp.players.local))reset();});
  for(const name of ['regal:auth:open','regal:characters:open','playerReady'])mp.events.add(name,reset);
  return status;
};
