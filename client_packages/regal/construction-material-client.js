'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client');
// Internal passive renderer. No remote events, inventory or economy authority.
const KEY='regal:construction:material',BONE=57005,MAX=64;
const vec=(v,n)=>Array.isArray(v)&&v.length===3&&v.every(x=>Number.isFinite(x)&&Math.abs(x)<=n);
function decode(raw){
  try{
    if(typeof raw!=='string'||raw.length>512)return null;
    const d=JSON.parse(raw);
    if(!d||Object.keys(d).sort().join(',')!=='bone,heartbeat,model,offset,revision,rotation,ttlMs'||
      typeof d.revision!=='string'||!/^[0-9a-f]{16}$/.test(d.revision)||
      !Number.isSafeInteger(d.heartbeat)||d.heartbeat<1||!Number.isSafeInteger(d.model)||d.model<1||d.model>0xffffffff||
      d.bone!==BONE||!vec(d.offset,1.5)||!vec(d.rotation,360)||!Number.isInteger(d.ttlMs)||d.ttlMs<1||d.ttlMs>10000)return null;
    return d;
  }catch(_){return null;}
}
const shape=d=>JSON.stringify([d.model,d.bone,d.offset,d.rotation]);
module.exports=function install(mp,now=()=>typeof performance!=='undefined'?performance.now():Date.now(),schedule=(fn,ms)=>setInterval(fn,ms)){
  const records=new Map(),history=new WeakMap(),streamedOut=new WeakSet();
  let selected=false,lastTime=-Infinity;
  function time(){const n=now();if(!Number.isFinite(n))return Infinity;lastTime=Math.max(lastTime,n);return lastTime;}
  function exactPlayer(p){
    try{return !!p&&p.type==='player'&&Number.isInteger(p.id)&&mp.players.exists(p)===true&&mp.players.at(p.id)===p;}catch(_){return false;}
  }
  function eligible(p){
    try{return exactPlayer(p)&&!streamedOut.has(p)&&Number.isInteger(p.handle)&&p.handle>0&&
      isLocalPlayerAlive(p)&&!p.vehicle&&Number.isSafeInteger(p.dimension)&&p.dimension>=0&&
      p.dimension===mp.players.local.dimension&&[p.position.x,p.position.y,p.position.z].every(Number.isFinite)&&
      (p!==mp.players.local||selected);}catch(_){return false;}
  }
  function exactObject(o){
    try{return !!o&&mp.objects.exists(o)===true&&mp.objects.at(o.id)===o;}catch(_){return null;}
  }
  function cleanup(p,r){
    r.closing=true;
    const o=r.object;
    if(!o){records.delete(p);return true;}
    const exact=exactObject(o);
    if(exact===false){records.delete(p);return true;}
    if(exact!==true)return false;
    try{o.setAlpha(0);}catch(_){}
    try{o.destroy();}catch(_){}
    if(exactObject(o)===false){records.delete(p);return true;}
    return false; // uncertain destroy: quarantine, never allocate a duplicate
  }
  function retire(h){if(h)h.blocked=true;}
  function failed(p,r,h){h.failed=true;if(r)cleanup(p,r);}
  function read(p){try{return decode(p.getVariable(KEY));}catch(_){return null;}}
  function observe(p){
    if(!exactPlayer(p))return null;
    const d=read(p),t=time(),old=history.get(p);
    if(!d){retire(old);return null;}
    const signature=shape(d);
    if(old&&old.revision===d.revision){
      if(old.blocked||d.heartbeat<old.heartbeat||old.signature!==signature)return null;
      if(d.heartbeat===old.heartbeat){
        if(old.ttlMs!==d.ttlMs)return null;
        return t<old.until?old:null;
      }
    }else if(old?.retired?.includes(d.revision))return null;
    // Keep a small history for delayed packets, bounded to this entity's life.
    const retired=old&&old.revision!==d.revision?[old.revision,...old.retired].slice(0,8):old?.retired||[];
    const h={...d,signature,until:t+d.ttlMs,retired,blocked:false};
    history.set(p,h);return h;
  }
  function update(p){
    let r=records.get(p);
    if(r?.closing){cleanup(p,r);return;}
    const h=observe(p);
    if(!h||!eligible(p)){
      if(r)cleanup(p,r);return;
    }
    const t=time();
    if(r&&(r.revision!==h.revision||r.handle!==p.handle||r.dimension!==p.dimension)){
      if(r.revision===h.revision&&r.handle!==p.handle)retire(h);
      cleanup(p,r);return;
    }
    if(!r){
      if(records.size>=MAX||h.blocked||h.failed||t>=h.until)return;
      try{
        const s=mp.game.streaming;
        if(s.isModelValid(h.model)!==true||s.isModelInCdimage(h.model)!==true){h.failed=true;return;}
        // The native constructor creates client-local objects, initially hidden.
        const v=p.position,object=mp.objects.new(h.model,new mp.Vector3(v.x,v.y,v.z),{rotation:new mp.Vector3(0,0,0),alpha:0,dimension:p.dimension});
        r={object,revision:h.revision,handle:p.handle,dimension:p.dimension,attachAt:t+150,attachDeadline:t+1000,attached:false,closing:false};
        records.set(p,r);
        if(exactObject(object)!==true||object.setCollision(false,false)===false)failed(p,r,h);
      }catch(_){failed(p,r,h);}
      return;
    }
    const o=r.object;
    try{
      if(exactObject(o)!==true){failed(p,r,h);return;}
      if(r.attached){
        if(o.isAttachedTo(r.handle)!==true)failed(p,r,h);
        return;
      }
      if(t<r.attachAt)return;
      if(!Number.isInteger(o.handle)||o.handle<=0){if(t>=r.attachDeadline)failed(p,r,h);return;}
      const bone=p.getBoneIndex(BONE);
      if(!Number.isInteger(bone)||bone<0){failed(p,r,h);return;}
      if(o.setCollision(false,false)===false||
        o.attachTo(r.handle,bone,...h.offset,...h.rotation,false,false,false,true,2,true)===false||
        o.isAttachedTo(r.handle)!==true||o.setAlpha(255)===false){failed(p,r,h);return;}
      r.attached=true;
    }catch(_){failed(p,r,h);}
  }
  function withdraw(p,block=false){
    if(block)retire(history.get(p));
    const r=records.get(p);if(r)cleanup(p,r);
  }
  mp.events.addDataHandler(KEY,p=>{if(exactPlayer(p))update(p);});
  mp.events.add('entityStreamIn',p=>{if(exactPlayer(p)){streamedOut.delete(p);update(p);}});
  mp.events.add('entityStreamOut',p=>{if(p&&typeof p==='object'){streamedOut.add(p);withdraw(p);}});
  mp.events.add('regal:characters:state',raw=>{
    try{if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw).status==='selected'){selected=true;update(mp.players.local);}}catch(_){}
  });
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,()=>{selected=false;withdraw(mp.players.local,true);});
  mp.events.add('playerDeath',()=>withdraw(mp.players.local,true));
  schedule(()=>{
    for(const p of records.keys())update(p);
    if(selected&&!records.has(mp.players.local))update(mp.players.local);
  },100);
};
