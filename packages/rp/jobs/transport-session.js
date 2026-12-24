'use strict';
const {options:warehouseOptions}=require('./warehouse');
const {normalizeBay}=require('../vehicles/native');
const {isWithin}=require('../inventory/world-proximity');
const {createTemporaryFleet}=require('../vehicles/temporary');
const {prepareParcels}=require('./parcels');
const {prepareLicenses}=require('../driving-school/licenses');
const {readProgression,normalizeThresholds,DEFAULT_THRESHOLDS}=require('./progression');
const {activeShift}=require('./shifts');
const {createServiceTransport}=require('./service-transport');
const models={'delivery-scooter':'faggio','delivery-van':'speedo'};
function normalize(raw,office){
  if(!Array.isArray(raw)||raw.length!==2||!office)return null;
  const result=[],keys=new Set();
  for(const entry of raw){
    const bay=normalizeBay(entry?.bay),id=entry?.id;
    if(!bay||typeof id!=='string'||!Object.prototype.hasOwnProperty.call(models,id)||keys.has(id)||entry.model!==models[id]||
      !Number.isSafeInteger(entry.maxSeconds)||entry.maxSeconds<120||entry.maxSeconds>86400||
      !isWithin({...bay.kiosk,dimension:bay.dimension},office,1)||
      !isWithin({...bay.slot,dimension:bay.dimension},office,50)||
      result.some(r=>isWithin({...r.bay.slot,dimension:r.bay.dimension},{...bay.slot,dimension:bay.dimension},10)))return null;
    keys.add(id);result.push(Object.freeze({id,model:models[id],bay,maxSeconds:entry.maxSeconds}));
  }
  return Object.freeze(result);
}
function options(env,config,office,shared=false){
  const together=shared===true&&env?.REGAL_SHARED_ACTIVITIES_ENABLED==='1';
  if(env?.REGAL_DELIVERY_TRANSPORT_ENABLED!=='1'||env.REGAL_DRIVING_SCHOOL_ENABLED==='1'&&!together||!warehouseOptions(env,config,office))return null;
  const raw=env.REGAL_DELIVERY_TRANSPORT_BAYS;
  if(typeof raw!=='string'||raw.length===0||raw.length>4096)return null;
  try{return normalize(JSON.parse(raw),office);}catch(_){return null;}
}
function install(mp,{settings,office,getStore,getContext,atOffice,now=Date.now,schedule=setInterval,shared=null,thresholds=DEFAULT_THRESHOLDS}){
  const catalog=normalize(settings,office),cfg=normalizeThresholds(thresholds);
  if(!cfg||!catalog||shared&&(!shared.fleet||!shared.coordinator)||typeof getStore!=='function'||typeof getContext!=='function'||typeof atOffice!=='function'||typeof schedule!=='function'||typeof mp?.events?.add!=='function')throw new Error('Invalid delivery transport profile');
  const fleet=shared?.fleet||createTemporaryFleet(mp,{catalog,getContext,now});
  let initialization,controller,db;
  const generations=new WeakMap();
  function ready(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{
      await prepareParcels(s.connection);await prepareLicenses(s.connection);
      controller=createServiceTransport(s.connection,{fleet,getContext,atOffice,thresholds:cfg});db=s.connection;return controller;
    }).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  // Bind the initiating character across lazy schema preparation, before the
  // controller acquires its own pending-session token. Never use a new login.
  async function run(p,fn,lease,mutation=false){
    try{
      const allowed=()=>!mutation||!shared||lease?.kind==='work'&&lease.player===p&&shared.coordinator.current(lease);
      const c=getContext(p);if(!c||!atOffice(p)||!allowed())return {code:'denied'};
      const owner=c.owner,id=c.characterId,generation=generations.get(p);
      const service=await ready(),fresh=getContext(p);
      if(generations.get(p)!==generation||!fresh||fresh.owner!==owner||fresh.characterId!==id||!atOffice(p)||!allowed())return {code:'denied'};
      return await fn(service,owner,id);
    }catch(_){return {code:'unavailable'};}
  }
  async function describe(p){
    const r=await run(p,async(service,owner,id)=>{
      const profile=await readProgression(db,owner,id,cfg),shift=await activeShift(db,owner,id),fresh=getContext(p);
      if(!profile||!fresh||fresh.owner!==owner||fresh.characterId!==id||!atOffice(p))return {code:'denied'};
      return {code:'ready',service:{xp:profile.xp,rank:profile.rank,transportAvailable:true,scooter:profile.scooter,van:profile.van,
        assigned:!!shift&&service.hasAssignment(p,shift.shiftId,shift.transport)}};
    });
    return r.service||null;
  }
  if(!shared)mp.events.add('playerEnterVehicle',(p,v,seat)=>{try{if(fleet.entryAllowed(p,v,seat)===false&&p.vehicle===v)p.removeFromVehicle?.();}catch(_){}});
  const cancel=p=>{generations.set(p,(generations.get(p)||0)+1);controller?.cancel(p);};
  mp.events.add('playerDeath',cancel);mp.events.add('playerQuit',cancel);
  schedule(()=>{try{if(controller)controller.sweep();else fleet.sweep();}catch(_){}},500);
  return {describe,start:(p,mode,lease)=>run(p,s=>s.start(p,mode),lease,true),restore:(p,id,lease)=>run(p,s=>s.restore(p,id),lease,true),end:(p,id,lease)=>run(p,s=>s.end(p,id),lease,true),
    hasAssignment:(p,id,mode)=>controller?.hasAssignment(p,id,mode)===true,assignedVehicle:(p,id,mode)=>controller?.assignedVehicle(p,id,mode)||null};
}
module.exports={options,install};
