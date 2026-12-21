'use strict';

// Display-only GTA natives. No events leave the client for these values.
const safely = f => { try { return f(); } catch (_) { return undefined; } };
const asBool = v => v === true || v === 1 ? true : v === false || v === 0 ? false : undefined;
function label(v) {
  if (typeof v !== 'string') return undefined;
  const s=v.replace(/~[^~]{1,24}~/g,'').trim();
  return s && s.length<=72 && !/^(?:null|undefined|invalid)$/i.test(s) ? s : undefined;
}
function readCar(game, local) {
  const car=safely(()=>local.vehicle);
  if (!car || !Number.isInteger(car.handle) || car.handle===0 || !Number.isInteger(local.handle) || local.handle===0) return;
  const kind=safely(()=>car.getClass());
  if (!Number.isInteger(kind) || !(kind>=0 && kind<=12 || kind>=17 && kind<=20 || kind===22)) return;
  // Do not call getPedInSeat on unseatable models (the native is unsafe on trailers).
  const seats=safely(()=>game.vehicle.getVehicleModelNumberOfSeats(car.model));
  if (!Number.isInteger(seats) || seats<1 || safely(()=>car.getPedInSeat(-1))!==local.handle) return;
  const rawSpeed=safely(()=>car.getSpeed());
  if (!Number.isFinite(rawSpeed) || rawSpeed<0 || rawSpeed>320) return;
  const gear=safely(()=>car.gear), engine=safely(()=>car.getIsEngineRunning()), rpm=safely(()=>car.rpm);
  const lock=safely(()=>car.getDoorLockStatus()), lights=safely(()=>car.getLightsState(0,0));
  const low=asBool(lights&&lights.lightsOn), high=asBool(lights&&lights.highbeamsOn);
  return {speed:Math.round(rawSpeed*3.6),gear:Number.isInteger(gear)&&gear>0&&gear<=16?gear:undefined,
    rpm:Number.isFinite(rpm)&&rpm>=0&&rpm<=1?Math.round(rpm*100):undefined,
    engine:typeof engine==='boolean'?engine:undefined,locked:lock===2?true:lock===1?false:undefined,
    lights:high===true?'high':low===true?'low':high===false&&low===false?'off':undefined};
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
module.exports=function createHudTelemetry(mp, now=Date.now) {
  let location={}, nextLocation=-Infinity, wasPaused=false;
  return function sample() {
    const local=safely(()=>mp.players.local), game=mp.game;
    const paused=safely(()=>game.ui.isPauseMenuActive())===true ||
      safely(()=>mp.gui.cursor.visible)===true;
    if (paused || !local || !game) {
      nextLocation=-Infinity;location={};wasPaused=paused;
      return {paused};
    }
    const t=now();
    if (wasPaused || t>=nextLocation) { location=readLocation(game,local);nextLocation=t+1000; }
    wasPaused=false;
    const voice=safely(()=>mp.voiceChat.isAllowed)===true;
    const muted=voice?safely(()=>mp.voiceChat.muted):undefined;
    const talking=muted===false?safely(()=>local.isVoiceActive):undefined;
    const mic=muted===true?'muted':talking===true?'speaking':talking===false?'ready':undefined;
    const radarHidden=safely(()=>game.ui.isRadarHidden());
    return {vehicle:readCar(game,local),...location,...(mic?{mic}:{}),
      ...(typeof radarHidden==='boolean'?{radarHidden}:{}),paused:false};
  };
};
