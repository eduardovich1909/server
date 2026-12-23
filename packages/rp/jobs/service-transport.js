'use strict';

const {randomBytes}=require('crypto');
const {readProgression,transportDenial,normalizeThresholds,DEFAULT_THRESHOLDS}=require('./progression');
const {activeShift,startVehicleShift,endVehicleShift}=require('./shifts');
const keys=Object.freeze({scooter:'delivery-scooter',van:'delivery-van'});
const modes=new Set(Object.keys(keys));
const result=code=>({code});

// Private office adapter. A shared world fleet and trusted office proximity
// must come from the closed-profile installer; never expose native entities
// or accept transport model, rank, route, or shift ID from CEF.
function createServiceTransport(c,{fleet,getContext,atOffice,thresholds=DEFAULT_THRESHOLDS,limit=64}){
  const cfg=normalizeThresholds(thresholds);
  if(!cfg||typeof getContext!=='function'||typeof atOffice!=='function'||
    !Number.isSafeInteger(limit)||limit<1||limit>256||
    !['allocate','owns','clearFor','returnVehicle','revoke','sweep'].every(k=>typeof fleet?.[k]==='function'))throw new TypeError('Invalid delivery service adapter');
  const pending=new Map(),characters=new Map(),assignments=new Map();
  function context(p){try{
    const v=getContext(p);
    return v&&typeof v.owner==='string'&&v.owner.length>=1&&v.owner.length<=128&&
      typeof v.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(v.characterId)&&Number(v.characterId)<=2147483647?v:null;
  }catch(_){return null;}}
  function identity(s){const v=context(s.player);return !!v&&v.owner===s.owner&&v.characterId===s.characterId;}
  function near(p){try{return atOffice(p)===true;}catch(_){return false;}}
  function current(s){return pending.get(s.player)===s&&characters.get(s.characterId)===s&&identity(s)&&near(s.player);}
  function dropPending(s){
    if(pending.get(s.player)===s)pending.delete(s.player);
    if(characters.get(s.characterId)===s)characters.delete(s.characterId);
  }
  function forget(a){
    if(assignments.get(a.player)===a)assignments.delete(a.player);
    fleet.revoke(a.player,a.vehicle,keys[a.mode]);
  }
  function cancel(p){
    const s=pending.get(p);if(s)dropPending(s);
    const a=assignments.get(p);if(a)forget(a);
  }
  function owns(a){return !!a&&!a.returned&&identity(a)&&fleet.owns(a.player,a.vehicle,keys[a.mode]);}
  function hasAssignment(p,shiftId,mode){
    const a=assignments.get(p);
    return !!a&&a.shiftId===shiftId&&a.mode===mode&&owns(a);
  }
  function assignedVehicle(p,shiftId,mode){const a=assignments.get(p);return hasAssignment(p,shiftId,mode)?a.vehicle:null;}
  async function run(p,fn){
    const v=context(p);
    if(!v||!near(p))return result('denied');
    if(pending.has(p)||characters.has(v.characterId))return result('busy');
    if(pending.size>=limit)return result('capacity');
    const s={player:p,owner:v.owner,characterId:v.characterId};
    pending.set(p,s);characters.set(s.characterId,s);
    try{return await fn(s);}catch(_){return result('unavailable');}finally{dropPending(s);}
  }
  function allocate(s,shiftId,mode){
    if(!current(s))return result('denied');
    const previous=assignments.get(s.player);
    if(previous){
      if(owns(previous)||previous.returned)return result('busy');
      forget(previous);
    }
    if(assignments.size>=limit)return result('capacity');
    const issued=fleet.allocate(s.player,keys[mode]);
    if(issued.code!=='spawned')return result(issued.code);
    const a={player:s.player,owner:s.owner,characterId:s.characterId,shiftId,mode,vehicle:issued.vehicle,returned:false};
    if(!current(s)){fleet.revoke(s.player,a.vehicle,keys[mode]);return result('denied');}
    assignments.set(s.player,a);
    return {code:'spawned',assignment:a};
  }
  async function start(p,mode){
    if(!modes.has(mode))return result('invalid');
    return run(p,async s=>{
      const active=await activeShift(c,s.owner,s.characterId);
      if(!current(s))return result('denied');
      if(active)return {code:'active',shift:active};
      const profile=await readProgression(c,s.owner,s.characterId,cfg);
      if(!current(s))return result('denied');
      const denied=transportDenial(profile,mode);if(denied)return result(denied);
      const shiftId=randomBytes(16).toString('hex'),issued=allocate(s,shiftId,mode);
      if(issued.code!=='spawned')return issued;
      const a=issued.assignment;
      let keep=false;
      try{
        const r=await startVehicleShift(c,{owner:s.owner,characterId:s.characterId,shiftId,transport:mode},
          {authorize:()=>current(s),assigned:()=>hasAssignment(p,shiftId,mode),thresholds:cfg});
        keep=r.code==='started'&&current(s)&&owns(a);
        if(r.code==='started'&&!keep)return result('denied'); // committed shift is recoverable
        return r;
      }finally{if(!keep)forget(a);}
    });
  }
  async function restore(p,expectedShiftId){
    return run(p,async s=>{
      const shift=await activeShift(c,s.owner,s.characterId);
      if(!current(s))return result('denied');
      if(expectedShiftId!==undefined&&shift?.shiftId!==expectedShiftId)return result('denied');
      if(!shift||!modes.has(shift.transport))return result('invalid');
      const prior=assignments.get(p);
      if(prior?.shiftId===shift.shiftId&&prior.returned)return {code:'returnPending',shift};
      if(hasAssignment(p,shift.shiftId,shift.transport))return {code:'ready',shift};
      const profile=await readProgression(c,s.owner,s.characterId,cfg);
      if(!current(s))return result('denied');
      const denied=transportDenial(profile,shift.transport);if(denied)return result(denied);
      const issued=allocate(s,shift.shiftId,shift.transport);
      if(issued.code!=='spawned')return issued;
      const a=issued.assignment;let keep=false;
      try{
        const again=await activeShift(c,s.owner,s.characterId);
        keep=!!again&&again.shiftId===shift.shiftId&&again.transport===shift.transport&&current(s)&&owns(a);
        return keep?{code:'restored',shift:again}:result('denied');
      }finally{if(!keep)forget(a);}
    });
  }
  async function end(p,expectedShiftId){
    return run(p,async s=>{
      const shift=await activeShift(c,s.owner,s.characterId);
      if(!current(s))return result('denied');
      if(expectedShiftId!==undefined&&shift?.shiftId!==expectedShiftId)return result('denied');
      if(!shift||!modes.has(shift.transport))return result('invalid');
      const a=assignments.get(p);
      const same=a&&a.shiftId===shift.shiftId&&a.mode===shift.transport&&identity(a);
      const returned=()=>{
        // Only a confirmed native return or a proven clear process-local fleet
        // is accepted. An occupied, quarantined or uncertain entity blocks end.
        if(!current(s))return false;
        if(same&&a.returned)return fleet.clearFor(p);
        if(fleet.clearFor(p))return true;
        if(!same||!owns(a))return false;
        const r=fleet.returnVehicle(p,keys[a.mode]);
        if(r.code!=='returned')return false;
        a.returned=true;return fleet.clearFor(p);
      };
      const r=await endVehicleShift(c,{owner:s.owner,characterId:s.characterId,shiftId:shift.shiftId,transport:shift.transport},
        {authorize:()=>current(s),returned});
      if(r.code==='ended'||r.code==='replayed'){if(same&&assignments.get(p)===a)forget(a);}
      return r;
    });
  }
  function sweep(){
    fleet.sweep();
    for(const a of assignments.values()){
      if(!identity(a))forget(a);
      else if(!a.returned&&!owns(a)&&fleet.clearFor(a.player))forget(a);
    }
  }
  return {start,restore,end,hasAssignment,assignedVehicle,cancel,sweep};
}
module.exports={createServiceTransport};
