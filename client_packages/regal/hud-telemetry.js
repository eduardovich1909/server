'use strict';

// Display-only GTA natives. No events leave the client for these values.
const {readWorldDate}=require('./world-date');
const safely = f => { try { return f(); } catch (_) { return undefined; } };
const asBool = v => v === true || v === 1 ? true : v === false || v === 0 ? false : undefined;
function label(v) {
  if (typeof v !== 'string') return undefined;
  const s=v.replace(/~[^~]{1,24}~/g,'').trim();
  return s && s.length<=72 && !/^(?:null|undefined|invalid)$/i.test(s) ? s : undefined;
}
function driverVehicle(game, local) {
  return safely(()=>{
    const car=local.vehicle,pedHandle=local.handle,carHandle=car?.handle,model=car?.model;
    if(!car||!Number.isSafeInteger(carHandle)||carHandle<=0||!Number.isSafeInteger(pedHandle)||pedHandle<=0||
       !Number.isInteger(model)||model< -2147483648||model>4294967295||(model>>>0)===0)return;
    const current=()=>local.vehicle===car&&local.handle===pedHandle&&car.handle===carHandle&&car.model===model;
    const kind=car.getClass();
    if(!Number.isInteger(kind)||!(kind>=0&&kind<=12||kind>=17&&kind<=20||kind===22)||!current())return;
    // Exact RAGE JS API, not the longer GTA/C# native name:
    // https://wiki.rage.mp/wiki/Vehicle::getModelNumberOfSeats
    // Never call getPedInSeat on unseatable models (unsafe on trailers).
    const seats=game.vehicle.getModelNumberOfSeats(model);
    if(!Number.isInteger(seats)||seats<1||!current())return;
    // https://wiki.rage.mp/wiki/Vehicle::getPedInSeat documents both a
    // ped handle and object. A different wrapper is not proof of local.
    const driver=car.getPedInSeat(-1);
    if((driver!==pedHandle&&driver!==local)||!current())return;
    return {car,kind,pedHandle,carHandle,model};
  });
}
function readCar(mp, game, local, seatbelt) {
  const drive=driverVehicle(game,local);
  const belted=typeof seatbelt==='function'?seatbelt(local,drive):undefined;
  if(!drive)return;
  const {car,kind,pedHandle,carHandle,model}=drive;
  const current=()=>safely(()=>mp.players.local===local&&local.vehicle===car&&local.handle===pedHandle&&car.handle===carHandle&&car.model===model)===true;
  if(!current())return;
  const rawSpeed=safely(()=>car.getSpeed());
  if (!Number.isFinite(rawSpeed) || rawSpeed<0 || rawSpeed>320) return;
  const gear=safely(()=>car.gear), engine=safely(()=>car.getIsEngineRunning()), rpm=safely(()=>car.rpm);
  const lock=safely(()=>car.getDoorLockStatus()), lights=safely(()=>car.getLightsState(0,0));
  // The documented native returns an object; its fields may themselves
  // be unavailable. Keep the optional lamp signal separate from speed.
  const low=asBool(safely(()=>lights?.lightsOn)), high=asBool(safely(()=>lights?.highbeamsOn));
  // A getter may observe a native transition during this sample. Reprove
  // the exact original driver and vehicle after all telemetry reads.
  if(!current())return;
  const confirmed=driverVehicle(game,local);
  if(!confirmed||confirmed.car!==car||confirmed.kind!==kind||confirmed.pedHandle!==pedHandle||
     confirmed.carHandle!==carHandle||confirmed.model!==model||!current())return;
  return {speed:Math.round(rawSpeed*3.6),gear:Number.isInteger(gear)&&gear>0&&gear<=16?gear:undefined,
    rpm:Number.isFinite(rpm)&&rpm>=0&&rpm<=1?Math.round(rpm*100):undefined,
    engine:typeof engine==='boolean'?engine:undefined,locked:lock===2?true:lock===1?false:undefined,
    lights:high===true?'high':high===false&&low===true?'low':high===false&&low===false?'off':undefined,
    ...(typeof belted==='boolean'?{belted}:{})};
}
function readLocation(game, local) {
  const pos=safely(()=>local.position);
  if (!pos || ![pos.x,pos.y,pos.z].every(Number.isFinite)) return {};
  const {x,y,z}=pos, hashes=safely(()=>game.pathfind.getStreetNameAtCoord(x,y,z,0,0));
  const street=hashes&&hashes.streetName?label(safely(()=>game.ui.getStreetNameFromHashKey(hashes.streetName))):undefined;
  const zone=safely(()=>game.zone.getNameOfZone(x,y,z));
  const district=typeof zone==='string'&&zone?label(safely(()=>game.gxt.get(zone))):undefined;
  return {street,district:district!==street?district:undefined};
}
// Public GTA weather IDs. The native may return a signed or unsigned 32-bit hash.
const weatherByHash=new Map([
  [0x36A83D84,'clear'],[0x97AA0A79,'clear'],[0x30FDAF5C,'cloudy'],[0xBB898D2D,'overcast'],
  [0x54A69840,'rain'],[0x6DB1A50D,'clearing'],[0xB677829F,'storm'],[0x10DCF4B5,'haze'],
  [0xAE737644,'fog'],[0xAAC9C895,'snow'],[0xEFB6EFF6,'snow'],[0x23FB812B,'snow'],
  [0x27EA2814,'blizzard'],[0x16FDB812,'rain'],[0x7FCCC459,'snow']
]);
const hash32=n=>Number.isInteger(n) && n>=-2147483648 && n<=4294967295 ? n>>>0 : undefined;
function readWorld(game) {
  const hours=safely(()=>game.clock.getHours())??safely(()=>game.time.getClockHours());
  const minutes=safely(()=>game.clock.getMinutes())??safely(()=>game.time.getClockMinutes());
  const clock=Number.isInteger(hours)&&hours>=0&&hours<24&&Number.isInteger(minutes)&&minutes>=0&&minutes<60
    ?String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0'):undefined;
  const previous=hash32(safely(()=>game.gameplay.getPrevWeatherTypeHashName()));
  const next=hash32(safely(()=>game.gameplay.getNextWeatherTypeHashName()));
  const current=weatherByHash.get(previous), target=weatherByHash.get(next);
  const weather=current && target && current!==target?'changing':current;
  const date=readWorldDate(game);
  return {...(clock?{clock}:{}),...(weather?{weather}:{}),...(date?{date}:{})};
}
module.exports=function createHudTelemetry(mp, now=Date.now, seatbelt) {
  let context={}, nextContext=-Infinity;
  return function sample() {
    const local=safely(()=>mp.players.local), game=mp.game;
    const paused=safely(()=>game.ui.isPauseMenuActive())===true ||
      safely(()=>mp.gui.cursor.visible)===true;
    if (paused || !local || !game) {
      nextContext=-Infinity;context={};
      return {paused};
    }
    const t=now();
    if (t>=nextContext) { context={...readLocation(game,local),...readWorld(game)};nextContext=t+1000; }
    const radarHidden=safely(()=>game.ui.isRadarHidden());
    return {vehicle:readCar(mp,game,local,seatbelt),...context,
      ...(typeof radarHidden==='boolean'?{radarHidden}:{}),paused:false};
  };
};
module.exports.driverVehicle=driverVehicle;

// Shared display-only world observation, also usable by the focused phone.
module.exports.readWorld=readWorld;
