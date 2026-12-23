'use strict';
const {createTemporaryFleet}=require('./temporary');
const {isWithin}=require('../inventory/world-proximity');
const {prepareShifts,activeShift}=require('../jobs/shifts');
const {hasConstructionShift}=require('../jobs/active-work');
const identity=c=>c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647;

// One native world process, one lease per character (including a second
// player entity) across asynchronous shift mutations and the whole exam.
// A durable shift is checked under that lease before allocating an exam car.
function createCoordinator({getStore,getContext,limit=128}){
  if(typeof getStore!=='function'||typeof getContext!=='function'||!Number.isSafeInteger(limit)||limit<1||limit>256)throw new TypeError('Invalid activity coordinator');
  const characters=new Map(),players=new Map();let initialization;
  function context(p){try{const c=getContext(p);return identity(c)?c:null;}catch(_){return null;}}
  function acquire(p,kind){
    const c=context(p);
    if(!c||!['exam','work'].includes(kind)||players.has(p)||characters.has(c.characterId)||characters.size>=limit)return null;
    const l=Object.freeze({player:p,kind,owner:c.owner,characterId:c.characterId});
    players.set(p,l);characters.set(l.characterId,l);return l;
  }
  function current(l){
    if(!l||players.get(l.player)!==l||characters.get(l.characterId)!==l)return false;
    const c=context(l.player);return !!c&&c.owner===l.owner&&c.characterId===l.characterId;
  }
  function release(l){
    if(!l)return;
    if(players.get(l.player)===l)players.delete(l.player);
    if(characters.get(l.characterId)===l)characters.delete(l.characterId);
  }
  function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{await prepareShifts(s.connection);return s.connection;}).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  async function checkExam(l){
    if(l?.kind!=='exam'||!current(l))return 'denied';
    try{
      const db=await connection();if(!current(l))return 'denied';
      const shift=await activeShift(db,l.owner,l.characterId);
      const building=await hasConstructionShift(db,l.characterId);
      if(!current(l))return 'denied';
      return shift||building?'activeShift':'ready';
    }catch(_){return 'unavailable';}
  }
  return Object.freeze({acquire,current,release,checkExam});
}
function catalogFor(settings){
  if(!Array.isArray(settings?.school)||settings.school.length!==2||!Array.isArray(settings?.service)||settings.service.length!==2)return null;
  const catalog=[...settings.service,...settings.school.map(r=>({id:r.id,model:r.model,bay:r.bay,maxSeconds:r.maxSeconds+90}))];
  const seen=new Set(),earlier=[];
  for(const entry of catalog){
    if(seen.has(entry.id)||!entry.bay||earlier.some(r=>isWithin({...r.bay.slot,dimension:r.bay.dimension},{...entry.bay.slot,dimension:entry.bay.dimension},10)))return null;
    seen.add(entry.id);earlier.push(entry);
  }
  return catalog;
}
function options(env,config){
  if(env?.REGAL_SHARED_ACTIVITIES_ENABLED!=='1'||env.REGAL_DRIVING_SCHOOL_ENABLED!=='1'||env.REGAL_DELIVERY_TRANSPORT_ENABLED!=='1'||env.REGAL_COURIER_ENABLED==='1'||env.REGAL_QA_DATABASE_URL)return null;
  const office=require('../jobs/directory').options(env,config);
  const service=require('../jobs/transport-session').options(env,config,office,true);
  const school=require('../driving-school/session').options(env,config,true);
  const settings={office,service,school};
  return office&&catalogFor(settings)?Object.freeze(settings):null;
}
function install(mp,{settings,getStore,getContext,now=Date.now}){
  const catalog=catalogFor(settings);
  if(!catalog||typeof mp?.events?.add!=='function')throw new Error('Invalid shared activity profile');
  const coordinator=createCoordinator({getStore,getContext}),fleet=createTemporaryFleet(mp,{catalog,getContext,now});
  // One entry guard for all the exact native service and exam entities.
  mp.events.add('playerEnterVehicle',(p,v,seat)=>{try{if(fleet.entryAllowed(p,v,seat)===false&&p.vehicle===v)p.removeFromVehicle?.();}catch(_){}});
  return Object.freeze({coordinator,fleet,settings});
}
module.exports={options,install,createCoordinator};
