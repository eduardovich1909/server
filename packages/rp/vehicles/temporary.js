'use strict';

const {normalizeBay,atKiosk}=require('./native');
const {isWithin}=require('../inventory/world-proximity');
const identity=c=>c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&
  typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647;
const keyOk=k=>typeof k==='string'&&/^[a-z0-9_-]{1,48}$/.test(k);
const result=code=>({code});

// Private, process-local service: one shared fleet per world for school and
// employment. Callers must authorize the profession/license before allocation.
// Never expose the methods or accept model/position/vehicle IDs from remotes.
function createTemporaryFleet(mp,{catalog,getContext,now=Date.now,limit=64}){
  const pool=mp?.vehicles,players=mp?.players;
  if(!Array.isArray(catalog)||!catalog.length||catalog.length>32||
    typeof getContext!=='function'||typeof now!=='function'||!Number.isSafeInteger(limit)||limit<1||limit>256||
    typeof mp?.Vector3!=='function'||typeof mp.joaat!=='function'||
    !['new','exists','at','forEachInRange'].every(k=>typeof pool?.[k]==='function')||
    typeof players?.forEachInRange!=='function')throw new TypeError('Invalid temporary fleet');
  const configs=new Map();
  for(const entry of catalog){
    const bay=normalizeBay(entry?.bay);
    if(!bay||!keyOk(entry.id)||configs.has(entry.id)||typeof entry.model!=='string'||
      !/^[a-z][a-z0-9_]{0,31}$/.test(entry.model)||!Number.isSafeInteger(entry.maxSeconds)||
      entry.maxSeconds<30||entry.maxSeconds>86400)throw new TypeError('Invalid temporary vehicle configuration');
    const hash=mp.joaat(entry.model);
    if(!Number.isInteger(hash)||hash===0||hash< -2147483648||hash>4294967295)throw new TypeError('Invalid temporary vehicle model');
    configs.set(entry.id,Object.freeze({id:entry.id,bay,hash,maxSeconds:entry.maxSeconds}));
  }
  const byPlayer=new Map(),byCharacter=new Map();
  function context(p){try{const c=getContext(p);return identity(c)?c:null;}catch(_){return null;}}
  function current(r){
    const c=context(r.player);
    return !!c&&c.owner===r.owner&&c.characterId===r.characterId;
  }
  function status(r){
    try{
      const same=pool.at(r.id)===r.vehicle,exists=pool.exists(r.vehicle);
      return same&&exists===true?'present':!same&&exists===false?'absent':'uncertain';
    }catch(_){return 'uncertain';}
  }
  function live(r){
    try{
      const p=r.player,v=r.vehicle,t=now();
      return r.state==='active'&&current(r)&&Number.isFinite(t)&&t>=r.createdAt&&t<r.expiresAt&&
        Number.isFinite(p.health)&&p.health>0&&p.dimension===r.config.bay.dimension&&
        status(r)==='present'&&v.dimension===r.config.bay.dimension&&
        Number.isInteger(v.model)&&(v.model>>>0)===(r.config.hash>>>0);
    }catch(_){return false;}
  }
  function forget(r){
    if(byPlayer.get(r.player)===r)byPlayer.delete(r.player);
    if(byCharacter.get(r.characterId)===r)byCharacter.delete(r.characterId);
  }
  function cleanup(r){
    if(r.state!=='retiring'||!r.vehicle)return false; // unknown creation remains quarantined
    const before=status(r);
    if(before==='absent'){forget(r);return true;}
    if(before!=='present')return false;
    try{
      const occupants=r.vehicle.getOccupants();
      if(!Array.isArray(occupants)||occupants.length)return false;
      // Do not touch the entity after a recycled ID or an uncertain pool read.
      if(status(r)!=='present')return false;
      r.vehicle.destroy();
    }catch(_){/* destruction may have succeeded; reconcile below */}
    if(status(r)!=='absent')return false;
    forget(r);return true;
  }
  function retire(r){
    if(r.state==='uncertain')return false;
    r.state='retiring';return cleanup(r);
  }
  function allocate(p,key){
    const config=configs.get(key),c=context(p);
    if(!config||!c||!atKiosk(p,config.bay))return result('denied');
    if(byPlayer.has(p)||byCharacter.has(c.characterId))return result('busy');
    if(byCharacter.size>=limit)return result('capacity');
    let position,time;
    try{
      time=now();if(!Number.isFinite(time))return result('unavailable');
      const {x,y,z}=config.bay.slot;
      position=new mp.Vector3(x,y,z);
      let blocked=false;const obstruction=()=>{blocked=true;};
      pool.forEachInRange(position,5,config.bay.dimension,obstruction);
      players.forEachInRange(position,3,config.bay.dimension,obstruction);
      if(blocked)return result('unavailable');
    }catch(_){return result('unavailable');}
    const r={player:p,owner:c.owner,characterId:c.characterId,config,state:'creating',
      createdAt:time,expiresAt:time+config.maxSeconds*1000};
    byPlayer.set(p,r);byCharacter.set(r.characterId,r);
    try{
      const v=pool.new(config.hash,position,{heading:config.bay.heading,dimension:config.bay.dimension});
      const id=v?.id;
      if(!Number.isSafeInteger(id)||id<0){r.state='uncertain';return result('unavailable');}
      r.vehicle=v;r.id=id;
      if(r.state==='creating')r.state='active';
      if(live(r))return {code:'spawned',vehicle:v};
      retire(r);
    }catch(_){r.state=r.vehicle?'retiring':'uncertain';cleanup(r);}
    return result('unavailable');
  }
  function owns(p,v,key){
    const r=byPlayer.get(p);
    return !!r&&r.vehicle===v&&r.config.id===key&&live(r);
  }
  function clearFor(p){
    const c=context(p);return !!c&&!byPlayer.has(p)&&!byCharacter.has(c.characterId);
  }
  function entryAllowed(p,v,seat){
    for(const r of byPlayer.values())if(r.vehicle===v&&status(r)==='present')return r.player===p&&seat===0&&live(r);
    return null; // No authority over personal or unrelated vehicles.
  }
  function rejectForeign(r){
    try{
      if(!r.vehicle||status(r)!=='present')return;
      for(const p of r.vehicle.getOccupants()||[]){
        if(p&&p.vehicle===r.vehicle&&(p!==r.player||r.state==='active'&&p.seat!==0))p.removeFromVehicle?.();
      }
    }catch(_){}
  }
  function returnVehicle(p,key){
    const r=byPlayer.get(p);
    if(!r||!current(r)||r.config.id!==key||!atKiosk(p,r.config.bay))return result('denied');
    if(!live(r))return result('unavailable');
    try{
      const v=r.vehicle,occupants=v.getOccupants();
      if(!Array.isArray(occupants)||occupants.length||
        !isWithin({x:v.position.x,y:v.position.y,z:v.position.z,dimension:v.dimension},{...r.config.bay.slot,dimension:r.config.bay.dimension},3))return result('unavailable');
    }catch(_){return result('unavailable');}
    return result(retire(r)?'returned':'unavailable');
  }
  function revoke(p,vehicle,key){
    const r=byPlayer.get(p);
    if(r&&(arguments.length===1||r.vehicle===vehicle&&r.config.id===key))retire(r);
  }
  function sweep(){
    for(const r of byPlayer.values()){
      rejectForeign(r);
      if(r.state==='active'&&!live(r))retire(r);
      else if(r.state==='retiring')cleanup(r);
    }
  }
  return {allocate,owns,clearFor,entryAllowed,returnVehicle,revoke,sweep};
}
module.exports={createTemporaryFleet};
