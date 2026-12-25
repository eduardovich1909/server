'use strict';
// Private location/time gate only. No native setup, SQL, payment or public
// events. The caller supplies live server observers, never CEF coordinates.
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const playerObject=p=>p&&typeof p==='object';
const siteId=v=>typeof v==='string'&&/^[a-z][a-z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const dimension=v=>Number.isSafeInteger(v)&&v>=0;
const coordinate=v=>Number.isFinite(v)&&Math.abs(v)<=100000;
const point=p=>p&&[p.x,p.y,p.z].every(coordinate)&&dimension(p.dimension);
const validIdentity=i=>playerObject(i)&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
  typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&!/\s/.test(i.characterId)&&Number(i.characterId)<=2147483647;
const operations=Object.freeze({
  branch:Object.freeze(['open-card','account-access']),
  atm:Object.freeze(['account-access'])
});
const none=Object.freeze([]);
function normalizeFleecaLocations(raw){
  if(!Array.isArray(raw)||raw.length<2||raw.length>64)return null;
  const locations=[],ids=new Set();
  for(const entry of raw){
    if(!entry||!siteId(entry.id)||ids.has(entry.id)||!['branch','atm'].includes(entry.kind)||
      !point(entry.point)||!Number.isFinite(entry.radius)||entry.radius<=0||entry.radius>100)return null;
    const {x,y,z,dimension}=entry.point,p=Object.freeze({x,y,z,dimension});
    if(locations.some(s=>s.point.dimension===dimension&&Math.hypot(s.point.x-x,s.point.y-y,s.point.z-z)<=s.radius+entry.radius))return null;
    ids.add(entry.id);locations.push(Object.freeze({id:entry.id,kind:entry.kind,point:p,radius:entry.radius}));
  }
  if(!locations.some(s=>s.kind==='branch')||!locations.some(s=>s.kind==='atm'))return null;
  return Object.freeze(locations);
}
function minuteOfDay(t){
  if(!t||!Number.isInteger(t.hour)||t.hour<0||t.hour>23||!Number.isInteger(t.minute)||t.minute<0||t.minute>59)return null;
  return t.hour*60+t.minute;
}
function branchSchedule(minute){
  if(minute<9*60||minute>=22*60)return 'closed';
  if(minute>=13*60&&minute<14*60)return 'break';
  return 'available';
}
function createFleecaAccess(config){
  const {locations:raw,getSelectedIdentity,readGameTime,readBranchNpc}=config||{};
  const locations=normalizeFleecaLocations(raw);
  if(!locations||[getSelectedIdentity,readGameTime,readBranchNpc].some(f=>typeof f!=='function'))throw new TypeError('Invalid Fleeca access configuration');
  const bindings=new WeakMap();
  // Branch observer must verify the actual spawned NPC is still present and
  // return its stable entity reference and current native position/dimension;
  // a static profile point or client-provided handle is not an observer.
  function npcAt(site,origin){
    try{
      const npc=readBranchNpc(site.id);
      if(!npc||!playerObject(npc.entity)||!npc.position)return null;
      const p={x:npc.position.x,y:npc.position.y,z:npc.position.z,dimension:npc.dimension};
      if(!point(p)||!isWithin(p,site.point,site.radius)||!isWithin(origin,p,site.radius))return null;
      return npc.entity;
    }catch(_){return null;}
  }
  function observe(player){
    try{
      if(!playerObject(player))return null;
      const identity=getSelectedIdentity(player),origin=interactionOrigin(player),minute=minuteOfDay(readGameTime());
      if(!validIdentity(identity)||!point(origin)||minute===null)return null;
      const site=locations.find(s=>isWithin(origin,s.point,s.radius));
      if(!site)return null;
      const status=site.kind==='branch'?branchSchedule(minute):'available';
      const npc=site.kind==='branch'&&status==='available'?npcAt(site,origin):null;
      return {identity,owner:identity.owner,characterId:identity.characterId,site,npc,
        status:site.kind==='branch'&&status==='available'&&!npc?'unavailable':status};
    }catch(_){return null;}
  }
  function matches(d,b){
    return !!(d&&d.status==='available'&&d.identity===b.identity&&d.owner===b.owner&&
      d.characterId===b.characterId&&d.site===b.site&&d.npc===b.npc);
  }
  function observeAndInvalidate(player){
    const d=observe(player),b=playerObject(player)?bindings.get(player):null;
    if(b&&!matches(d,b))bindings.delete(player);
    return d;
  }
  function available(player,...extra){
    if(extra.length)return null;
    const d=observeAndInvalidate(player);
    return d?Object.freeze({siteId:d.site.id,kind:d.site.kind,status:d.status,
      operations:d.status==='available'?operations[d.site.kind]:none}):null;
  }
  function current(player,b){
    if(bindings.get(player)!==b)return false;
    return matches(observeAndInvalidate(player),b);
  }
  // Both names are location-gate capabilities, not account/card authorization.
  // open-card can only route to a later paid opening adapter. There is no free
  // opening callback, generic operation dispatch or balance access here.
  function bind(player,id,operation,...extra){
    if(extra.length||!siteId(id)||typeof operation!=='string')return null;
    const d=observeAndInvalidate(player);
    if(!d||d.status!=='available'||d.site.id!==id||!operations[d.site.kind].includes(operation))return null;
    bindings.set(player,d);
    const terms=Object.freeze({owner:d.owner,characterId:d.characterId,siteId:id,kind:d.site.kind,operation});
    return Object.freeze({terms,current:(...args)=>!args.length&&current(player,d)});
  }
  function invalidate(player){if(playerObject(player))bindings.delete(player);}
  return Object.freeze({available,bind,invalidate});
}
module.exports={normalizeFleecaLocations,createFleecaAccess};
