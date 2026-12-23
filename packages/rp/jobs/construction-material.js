'use strict';
// Server-owned visual metadata only. It never grants inventory, proof or cash.
const {randomBytes}=require('crypto');
const {interactionOrigin}=require('../inventory/world-proximity');
const KEY='regal:construction:material',BONE=57005,LEASE_MS=10000,RENEW_MS=5000;
const hex=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const vec=(v,max)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=max);
const point=p=>p&&[p.x,p.y,p.z].every(Number.isFinite)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
const copy=p=>Object.freeze({x:p.x,y:p.y,z:p.z,dimension:p.dimension});
const same=(a,b)=>a&&b&&a.x===b.x&&a.y===b.y&&a.z===b.z&&a.dimension===b.dimension;
const identity=(a,b)=>a&&b&&typeof a.owner==='string'&&typeof a.characterId==='string'&&a.owner===b.owner&&a.characterId===b.characterId;
function normalize(routes,raw){
  if(!Array.isArray(routes)||routes.length<1||routes.length>3||!Array.isArray(raw)||raw.length!==routes.length)return null;
  const ids=new Set(),out=[];
  for(const entry of raw){
    const r=routes.find(r=>r.id===entry?.routeId);
    if(!r||ids.has(r.id)||!point(r.pickup)||!point(r.site)||typeof r.material!=='string'||
      !Number.isSafeInteger(entry.model)||entry.model<1||entry.model>0xffffffff||!vec(entry.offset,1.5)||!vec(entry.rotation,360))return null;
    ids.add(r.id);out.push(Object.freeze({routeId:r.id,material:r.material,pickup:copy(r.pickup),site:copy(r.site),
      model:entry.model,offset:Object.freeze([...entry.offset]),rotation:Object.freeze([...entry.rotation])}));
  }
  return Object.freeze(out);
}
function createMaterial({catalog,getContext,now=Date.now,limit=128}){
  if(!Array.isArray(catalog)||catalog.length<1||catalog.length>3||typeof getContext!=='function'||!Number.isInteger(limit)||limit<1||limit>256)throw Error('Invalid material profile');
  const records=new Map(),routes=new Map(catalog.map(r=>[r.routeId,r]));
  const context=p=>{try{return getContext(p);}catch(_){return null;}};
  function write(p,value){
    try{
      if(typeof p.setVariable!=='function'||typeof p.getVariable!=='function')return false;
      if(p.getVariable(KEY)===value)return true;
      return p.setVariable(KEY,value)!==false&&p.getVariable(KEY)===value;
    }catch(_){return false;}
  }
  function revoke(p){
    const r=records.get(p);if(r){r.revoked=true;r.raw=null;}
    if(write(p,'')){records.delete(p);return 'inactive';}
    // Retry an ambiguous clear for a tracked entity, never allocate an
    // unbounded record for arbitrary dead or non-authorized players.
    return 'unavailable';
  }
  function revokeIdentity(p,i){
    let cleared=true;
    for(const [other,old] of records)if(other!==p&&identity(old.identity,i))if(revoke(other)!=='inactive')cleared=false;
    const own=revoke(p);return cleared&&own==='inactive'?'inactive':'unavailable';
  }
  function update(p,r,t){
    if(r.revoked||!identity(context(p),r.identity)||!Number.isFinite(p.health)||p.health<=0||t>=r.until){
      revoke(p);return 'inactive';
    }
    const position=interactionOrigin(p);
    if(!position||position.dimension!==r.route.site.dimension){
      r.raw=null;r.revision=null;
      return write(p,'')?'hidden':'unavailable';
    }
    if(!r.raw||t>=r.renewAt){
      // A missed clear must not leave a cosmetic object indefinitely.
      // Renew only the visual lease, not the durable task. Keep the revision
      // stable so clients extend TTL without re-creating the attachment.
      if(!r.revision)r.revision=randomBytes(8).toString('hex');
      r.heartbeat=(r.heartbeat||0)+1;r.renewAt=t+RENEW_MS;
      r.raw=JSON.stringify({revision:r.revision,heartbeat:r.heartbeat,model:r.route.model,bone:BONE,offset:r.route.offset,rotation:r.route.rotation,ttlMs:Math.min(LEASE_MS,Math.max(1,Math.floor(r.until-t)))});
    }
    if(write(p,r.raw))return 'published';
    revoke(p);return 'unavailable';
  }
  function observe(p,i,task){
    if(!identity(context(p),i)){revoke(p);return 'unavailable';}
    if(!task||Number.isInteger(task.remainingSeconds)&&task.remainingSeconds<=0)return revokeIdentity(p,i);
    const route=routes.get(task.routeId);
    if(!route||!hex(task.taskId)||!hex(task.shiftId)||!Number.isInteger(task.remainingSeconds)||task.remainingSeconds>3600||
      route.material!==task.material||!same(route.pickup,task.pickup)||!same(route.site,task.site)){
      revoke(p);return 'unavailable';
    }
    const t=now();if(!Number.isFinite(t))return 'unavailable';
    // At most one visual carrier for a selected character; don't replace an
    // unresolved older entity's publication with a second display.
    for(const [other,old] of records)if(other!==p&&identity(old.identity,i))if(revoke(other)!=='inactive')return 'unavailable';
    let previous=records.get(p);
    if(previous&&(previous.revoked||previous.taskId!==task.taskId||!identity(previous.identity,i))){
      if(revoke(p)!=='inactive')return 'unavailable';
      previous=null;
    }
    if(!previous&&records.size>=limit)return 'unavailable';
    const until=t+task.remainingSeconds*1000;
    const r=previous||{identity:{owner:i.owner,characterId:i.characterId},taskId:task.taskId,route,until,raw:null,revoked:false};
    if(previous)r.until=Math.min(r.until,until);
    records.set(p,r);
    return update(p,r,t);
  }
  function pulse(){
    const t=now();
    for(const [p,r] of records){
      try{
        update(p,r,t);
        // Lost native entity with an unconfirmed clear is quarantined only
        // through its original expiry plus a small retry window. Client TTL
        // is the fallback; a revoked record is never re-published.
        if(r.revoked&&t>=r.until+2000)records.delete(p);
      }catch(_){revoke(p);}
    }
  }
  function quit(p){revoke(p);records.delete(p);}
  return Object.freeze({observe,revoke,revokeIdentity,pulse,quit});
}
module.exports={KEY,normalize,createMaterial};
