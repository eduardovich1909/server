'use strict';

const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const KIOSK_RADIUS=4;
const SLOT_RADIUS=3;
const VEHICLE_CLEARANCE=5;
const PLAYER_CLEARANCE=3;
const sameModel=(actual,expected)=>Number.isInteger(actual)&&actual>=-2147483648&&actual<=4294967295&&
  Number.isInteger(expected)&&expected>=-2147483648&&expected<=4294967295&&(actual>>>0)===(expected>>>0);

function snapshot(point,dimension){
  return Object.freeze({x:point?.x,y:point?.y,z:point?.z,dimension});
}

function normalizeBay(bay){
  const dimension=bay?.dimension;
  const kiosk=snapshot(bay?.kiosk,dimension),slot=snapshot(bay?.slot,dimension);
  const heading=bay?.heading;
  if(!isWithin(kiosk,kiosk,1)||!isWithin(slot,slot,1)||isWithin(kiosk,slot,KIOSK_RADIUS+PLAYER_CLEARANCE)||
    !Number.isFinite(heading)||heading<0||heading>=360)return null;
  const position=({x,y,z})=>Object.freeze({x,y,z});
  return Object.freeze({kiosk:position(kiosk),slot:position(slot),dimension,heading});
}
function atKiosk(player,bay){
  return isWithin(interactionOrigin(player),snapshot(bay.kiosk,bay.dimension),KIOSK_RADIUS);
}

// Explicit isolated operator point; there is no public fallback or default.
function normalizeCustomsStage(raw,bay){
  if(!raw||raw.privateNativeTest!==true||raw.nativeIsolationAccepted!==true||raw.nativeRestorationAccepted!==true||
    !Number.isSafeInteger(raw.dimension)||raw.dimension<=0||raw.dimension>2147483647||raw.dimension===bay.dimension||
    !raw.point||![raw.point.x,raw.point.y,raw.point.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||
    !Number.isFinite(raw.heading)||raw.heading< -180||raw.heading>180)return null;
  return Object.freeze({dimension:raw.dimension,point:Object.freeze({x:raw.point.x,y:raw.point.y,z:raw.point.z}),heading:raw.heading});
}
// A bay comes from verified server configuration, never a remote event. Keep
// this adapter private, shared only with the one lifecycle for its game world.
function createNativeAdapter(mp,{bay,resolvePlayer,customsStage}){
  const pool=mp?.vehicles,players=mp?.players,checked=normalizeBay(bay);
  if(!checked||typeof resolvePlayer!=='function'||typeof mp?.Vector3!=='function'||typeof mp.joaat!=='function'||
    !['new','exists','at','forEachInRange'].every(name=>typeof pool?.[name]==='function')||
    typeof players?.forEachInRange!=='function')throw new TypeError('Invalid native vehicle bay configuration');
  const isolated=customsStage===undefined?null:normalizeCustomsStage(customsStage,checked);
  if(customsStage!==undefined&&(!isolated||typeof pool.toArray!=='function'||typeof players.toArray!=='function'||typeof players.at!=='function'||typeof players.exists!=='function'))
    throw TypeError('Invalid closed Customs stage native capability');
  const {dimension,heading}=checked;
  const slot=snapshot(checked.slot,dimension);

  const handles=new WeakMap();
  const nearKiosk=claim=>{const player=resolvePlayer(claim);return !!player&&atKiosk(player,checked)&&resolvePlayer(claim)===player;};
  const nativePosition=()=>new mp.Vector3(slot.x,slot.y,slot.z);

  // Check identity as well as existence; a recycled server ID is not ours.
  function status({entity,id}){
    const same=pool.at(id)===entity,exists=pool.exists(entity),again=pool.at(id)===entity;
    if(same!==again||entity.id!==id)return 'uncertain';
    return again&&exists===true?'present':!again&&exists===false?'absent':'uncertain';
  }

  function readDriver(handle,claim,player){
    try{
      const record=handles.get(handle);
      if(!record||record.kind==='customs-stage'||record.owner!==claim.owner||record.characterId!==claim.characterId||
        record.vehicleId!==claim.id||status(record)!=='present')return null;
      const {entity}=record;
      if(!player||!Number.isFinite(player.health)||player.health<=0||player.vehicle!==entity||
        player.seat!==0||entity.getOccupant(0)!==player||!sameModel(entity.model,record.model))return null;
      const dimension=entity.dimension,position=snapshot(entity.position,dimension);
      if(![position.x,position.y,position.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||
        !isWithin(snapshot(player.position,player.dimension),position,5))return null;
      if(status(record)!=='present'||player.vehicle!==entity||player.seat!==0||entity.getOccupant(0)!==player||
        !sameModel(entity.model,record.model)||entity.dimension!==dimension||player.dimension!==dimension)return null;
      return Object.freeze({position:Object.freeze({x:position.x,y:position.y,z:position.z}),dimension});
    }catch(_err){return null;}
  }

  // A private location sample of the SAME registered entity, not a route
  // or an authorization. Unlike driver reads this also admits stationary cars
  // anywhere in the selected player's current dimension, but never a
  // recycled pool ID, missing getter, cross-world object or inconsistent sample.
  function readOwnedLocation(handle,claim,player,requireStopped=false){
    try{
      const record=handles.get(handle);
      if(!record||record.kind==='customs-stage'||record.owner!==claim.owner||record.characterId!==claim.characterId||record.vehicleId!==claim.id)return null;
      const {entity}=record;
      function sample(){
        if(status(record)!=='present'||!sameModel(entity.model,record.model)||!player||!Number.isFinite(player.health)||player.health<=0||requireStopped&&!stopped(entity))return null;
        const dimension=entity.dimension,position=snapshot(entity.position,dimension);
        if(!Number.isSafeInteger(dimension)||dimension<0||player.dimension!==dimension||
          ![position.x,position.y,position.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000))return null;
        if(status(record)!=='present'||!sameModel(entity.model,record.model)||entity.dimension!==dimension||
          player.dimension!==dimension||!Number.isFinite(player.health)||player.health<=0||requireStopped&&!stopped(entity))return null;
        return {position:Object.freeze({x:position.x,y:position.y,z:position.z}),dimension};
      }
      const before=sample(),after=sample();
      if(!before||!after||before.dimension!==after.dimension||
        !['x','y','z'].every(k=>before.position[k]===after.position[k]))return null;
      return Object.freeze(after);
    }catch(_err){return null;}
  }

  // Strict conservative stop: documented server Vehicle.engine/velocity,
  // no client report, no engine-health surrogate or guessed speed tolerance.
  function stopped(entity){
    const velocity=entity.velocity;
    return entity.engine===false&&!!velocity&&[velocity.x,velocity.y,velocity.z].every(n=>typeof n==='number'&&n===0);
  }
  function readRefuelDriver(handle,claim,player){
    try{
      const record=handles.get(handle),before=readDriver(handle,claim,player);
      if(!record||!before||!stopped(record.entity))return null;
      const after=readDriver(handle,claim,player);
      if(!after||!stopped(record.entity))return null;
      const last=readDriver(handle,claim,player);
      const equal=(a,b)=>b&&a.dimension===b.dimension&&a.position.x===b.position.x&&a.position.y===b.position.y&&a.position.z===b.position.z;
      if(!equal(before,after)||!equal(before,last)||!stopped(record.entity))return null;
      // Driver/pool getters can change the native state after the earlier stop
      // checks, and stop getters can in turn change the driver or position.
      // Bound the readback; it is a consistency sample, not an atomic lock.
      const final=readDriver(handle,claim,player);
      if(!equal(before,final)||!stopped(record.entity))return null;
      const {entity}=record;
      const position=snapshot(entity.position,entity.dimension);
      if(position.dimension!==final.dimension||position.x!==final.position.x||position.y!==final.position.y||position.z!==final.position.z||
        handles.get(handle)!==record||record.owner!==claim.owner||record.characterId!==claim.characterId||record.vehicleId!==claim.id||
        entity.getOccupant(0)!==player||status(record)!=='present'||!sameModel(entity.model,record.model)||!Number.isFinite(player.health)||player.health<=0||
        player.vehicle!==entity||player.seat!==0||entity.dimension!==final.dimension||player.dimension!==final.dimension||
        !isWithin(snapshot(player.position,player.dimension),position,5)||!stopped(entity))return null;
      const readback=snapshot(entity.position,entity.dimension);
      return readback.dimension===final.dimension&&readback.x===final.position.x&&readback.y===final.position.y&&readback.z===final.position.z?final:null;
    }catch(_err){return null;}
  }

  // The same adapter handles map owns both ordinary and staged entities.
  // Full native pool identity snapshots prevent adopting an existing entity.
  function exactPool(p,limit){
    const n=p.length,list=p.toArray();
    if(!Number.isSafeInteger(n)||n<0||n>limit||!Array.isArray(list)||list.length!==n||new Set(list).size!==n)return null;
    const ids=new Map();
    for(const entity of list){
      const id=entity?.id,d=entity?.dimension;
      if(!Number.isSafeInteger(id)||id<0||ids.has(id)||p.at(id)!==entity||p.exists(entity)!==true||entity.id!==id||
        !Number.isSafeInteger(d)||d<0||entity.dimension!==d)return null;
      ids.set(id,{entity,dimension:d});
    }
    return p.length===n?ids:null;
  }
  function stagePools(candidate){
    const vv=exactPool(pool,4096),pp=exactPool(players,512);
    if(!vv||!pp||[...pp.values()].some(p=>p.dimension===isolated.dimension))return null;
    const occupants=[...vv.values()].filter(v=>v.dimension===isolated.dimension);
    if(candidate?occupants.length!==1||occupants[0].entity!==candidate:occupants.length!==0)return null;
    if(candidate){
      if(typeof candidate.isStreamedFor!=='function')return null;
      for(const row of pp.values())if(candidate.isStreamedFor(row.entity)!==false||row.entity.dimension!==row.dimension)return null;
    }
    return {vv,pp};
  }
  function sameStagePools(a,b){
    function equal(x,y){return x.size===y.size&&[...x].every(([id,r])=>y.get(id)?.entity===r.entity&&y.get(id).dimension===r.dimension);}
    return equal(a.vv,b.vv)&&equal(a.pp,b.pp);
  }
  function stagedExact(record,claim){
    try{
      if(!isolated||!record||record.kind!=='customs-stage'||record.owner!==claim.owner||record.characterId!==claim.characterId||
        record.vehicleId!==claim.id||!nearKiosk(claim))return false;
      const e=record.entity,point=isolated.point;
      const sample=()=>status(record)==='present'&&sameModel(e.model,record.model)&&e.dimension===isolated.dimension&&
        e.locked===true&&stopped(e)&&Array.isArray(e.getOccupants())&&e.getOccupants().length===0&&
        ['x','y','z'].every(k=>e.position?.[k]===point[k])&&nearKiosk(claim);
      const before=stagePools(e);
      if(!before||!sample())return false;
      const after=stagePools(e);
      return !!after&&sameStagePools(before,after)&&sample()&&status(record)==='present';
    }catch(_err){return false;}
  }
  function stageCustoms(vehicle,claim){
    if(!isolated)return null;
    let before,hash,point,create;
    try{
      create=pool.new;if(typeof create!=='function'||!nearKiosk(claim)||vehicle?.id!==claim.id||typeof vehicle.model!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(vehicle.model))return null;
      hash=mp.joaat(vehicle.model);if(!Number.isInteger(hash)||hash===0||!sameModel(hash,hash))return null;
      point=new mp.Vector3(isolated.point.x,isolated.point.y,isolated.point.z);
      before=stagePools(null);const again=stagePools(null);
      if(!before||!again||!sameStagePools(before,again)||!nearKiosk(claim))return null;
    }catch(_err){return null;}
    // Do not assign dimension later. Only documented creation options, then
    // verify exact returned identity, locked/off/native scope and no streaming.
    const entity=Reflect.apply(create,pool,[hash,point,{heading:isolated.heading,dimension:isolated.dimension,locked:true,engine:false}]);
    const id=entity?.id;
    if(!Number.isSafeInteger(id)||id<0||before.vv.has(id)||[...before.vv.values()].some(r=>r.entity===entity))return undefined;
    const handle=Object.freeze({}),record={kind:'customs-stage',id,entity,model:hash,vehicleId:vehicle.id,owner:claim.owner,characterId:claim.characterId};
    record.candidate=Object.freeze({state:'quarantined',owner:claim.owner,characterId:claim.characterId,vehicleId:vehicle.id,model:vehicle.model,generation:handle,entity});
    // A native creation may already have occurred. Retain uncertainty, never
    // present it as no creation. A known exact empty entity can be removed,
    // but do not claim no prior public exposure from a later readback.
    if(!stagedExact(record,claim)){
      try{if(status(record)==='present'&&sameModel(entity.model,hash)&&Array.isArray(entity.getOccupants())&&entity.getOccupants().length===0&&status(record)==='present')entity.destroy();}catch(_err){}
      return undefined;
    }
    handles.set(handle,record);return handle;
  }
  function resolveCustomsStage(handle,claim){const r=handles.get(handle);return stagedExact(r,claim)?r.candidate:null;}
  function discardCustomsStage(handle,claim){
    const r=handles.get(handle);
    if(!stagedExact(r,claim))return false;
    try{const destroy=r.entity.destroy;if(typeof destroy!=='function'||!stagedExact(r,claim))return false;
      Reflect.apply(destroy,r.entity,[]);if(status(r)!=='absent')return false;
      handles.delete(handle);return true;
    }catch(_err){return false;}
  }

  return {
    ...(isolated?{stageCustoms,resolveCustomsStage,discardCustomsStage}:{}),
    spawn(vehicle,claim){
      if(isolated)return null;
      let point,hash,create;
      try{
        create=pool.new;if(typeof create!=='function'||!nearKiosk(claim))return null;
        if(!vehicle||typeof vehicle.model!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(vehicle.model))return null;
        point=nativePosition();
        hash=mp.joaat(vehicle.model);
        if(!Number.isInteger(hash)||hash===0)return null;
        let obstructed=false;
        const obstruction=()=>{obstructed=true;};
        // Native getters/callbacks can invalidate scope or the earlier scan.
        for(let i=0;i<2;i++){
          pool.forEachInRange(point,VEHICLE_CLEARANCE,dimension,obstruction);
          players.forEachInRange(point,PLAYER_CLEARANCE,dimension,obstruction);
          if(obstructed||!nearKiosk(claim))return null;
        }
      }catch(_err){return null;} // No native creation has happened.
      const entity=Reflect.apply(create,pool,[hash,point,{heading,dimension}]);
      const id=entity?.id;
      if(!Number.isSafeInteger(id)||id<0)return undefined;
      const record={id,entity,model:hash,vehicleId:vehicle.id,owner:claim.owner,characterId:claim.characterId};
      if(status(record)!=='present')return undefined; // Creation could have occurred.
      const handle=Object.freeze({});
      handles.set(handle,record);
      return handle;
    },
    // Independent of the one-shot kiosk request: called only by the private
    // lifecycle observer after verifying the current selected identity.
    readDriver,
    readRefuelDriver,
    readOwnedLocation:(handle,claim,player)=>readOwnedLocation(handle,claim,player),
    // Separate stopped proof for route; ordinary location observation is unchanged.
    // A stopped car is not evidence of a designated parking place.
    readOwnedStoppedLocation:(handle,claim,player)=>readOwnedLocation(handle,claim,player,true),
    destroy(handle,claim){
      const record=handles.get(handle);
      if(!record||record.kind==='customs-stage'||record.owner!==claim.owner||record.characterId!==claim.characterId||record.vehicleId!==claim.id||!nearKiosk(claim))return false;
      const before=status(record);
      if(before==='uncertain')return false;
      if(before==='present'){
        const {entity}=record;
        const destroy=entity.destroy;if(typeof destroy!=='function')return false;
        for(let i=0;i<2;i++){
          if(status(record)!=='present'||!sameModel(entity.model,record.model)||!isWithin(snapshot(entity.position,entity.dimension),slot,SLOT_RADIUS))return false;
          const occupants=entity.getOccupants();
          if(!Array.isArray(occupants)||occupants.length||!nearKiosk(claim)||status(record)!=='present')return false;
        }
        Reflect.apply(destroy,entity,[]);
        if(status(record)!=='absent')return false;
      }
      if(!nearKiosk(claim))return false;
      handles.delete(handle);
      return true;
    }
  };
}

module.exports={createNativeAdapter,normalizeBay,atKiosk,normalizeCustomsStage};
