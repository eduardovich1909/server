'use strict';
// Trusted native adapter only. Missing observations are never damage.
const hex=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
const valid=i=>i&&typeof i.owner==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&hex(i.jobId)&&hex(i.shiftId);
const same=(a,b)=>a.owner===b.owner&&a.characterId===b.characterId&&a.shiftId===b.shiftId&&a.jobId===b.jobId;
const nativeHealth=x=>Number.isFinite(x)&&x>=-4000&&x<=10000;
function createFragileMonitor({getContext,getVehicle,onDamage,now=Date.now,limit=64}){
  if(![getContext,getVehicle,onDamage,now].every(f=>typeof f==='function')||!Number.isInteger(limit)||limit<1||limit>256)throw Error('Invalid fragile monitor');
  const records=new Map();
  function current(p,i){try{const c=getContext(p);return c&&c.owner===i.owner&&c.characterId===i.characterId&&Number.isFinite(p.health)&&p.health>0;}catch(_){return false;}}
  function read(p,i,mode){
    try{
      if(!current(p,i))return null;
      const v=getVehicle(p,i.shiftId,mode);
      if(!v||p.dimension!==v.dimension||typeof v.getOccupant!=='function'||![v.bodyHealth,v.engineHealth].every(nativeHealth))return null;
      const occupant=v.getOccupant(0),driver=p.vehicle===v&&p.seat===0&&occupant===p;
      if(occupant!=null&&!driver||p.vehicle&&p.vehicle!==v||p.vehicle===v&&!driver)return null;
      const time=now();if(!Number.isFinite(time))return null;
      return {v,body:v.bodyHealth,engine:v.engineHealth,driver,time};
    }catch(_){return null;}
  }
  function baseline(r,s){r.last=s;r.body=s.body;r.engine=s.engine;}
  function observe(r){
    if(r.damage)return false;
    const s=read(r.player,r.input,r.mode);
    if(!s){r.last=null;return false;}
    if(s.v!==r.vehicle){r.last=null;return false;} // only track() can rebind a restored shift
    if(s.driver)r.drove=true;
    const before=r.last;
    if(before&&before.driver&&s.driver&&s.time>=before.time&&s.time-before.time<=1500){
      if(r.body-s.body>=100||r.engine-s.engine>=100){r.damage=true;return false;}
      r.body=Math.max(r.body,s.body);r.engine=Math.max(r.engine,s.engine);r.last=s;
    }else baseline(r,s);
    return s.body>=800&&s.engine>=800;
  }
  function track(p,input,mode,ttlMs,committed=true){
    if(!valid(input)||!['scooter','van'].includes(mode)||!Number.isFinite(ttlMs)||ttlMs<0||ttlMs>86400000)return false;
    const old=records.get(input.jobId);
    if(old&&(!same(old.input,input)||old.mode!==mode||old.damage))return false;
    const s=read(p,input,mode);
    if(!s)return false;
    if(old&&old.player===p&&old.vehicle===s.v){
      old.committed=old.committed||committed;return observe(old);
    }
    if(!old&&records.size>=limit||s.body<800||s.engine<800)return false;
    const r={input:{...input},player:p,mode,vehicle:s.v,damage:false,drove:s.driver,committed,expiresAt:s.time+ttlMs+5000,marking:false};
    baseline(r,s);records.set(input.jobId,r);return true;
  }
  function lookup(p,id,shift,mode){
    const r=records.get(id);
    return r&&r.player===p&&r.input.shiftId===shift&&(mode===undefined||r.mode===mode)&&now()<r.expiresAt?r:null;
  }
  function ready(p,id,shift,mode){const r=lookup(p,id,shift,mode);return !!r&&observe(r);}
  function intact(p,id,shift){
    const r=lookup(p,id,shift);
    if(!r||!r.committed||!observe(r)||!r.drove)return null;
    try{const a=p.position,b=r.vehicle.position;return [a.x,a.y,a.z,b.x,b.y,b.z].every(Number.isFinite)&&Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=35?'intact':null;}catch(_){return null;}
  }
  function commit(id,shift){const r=records.get(id);if(r&&r.input.shiftId===shift)r.committed=true;}
  function drop(id,shift){const r=records.get(id);if(r&&r.input.shiftId===shift&&!r.marking)records.delete(id);}
  async function pulse(){
    const tasks=[];
    for(const r of records.values()){
      if(r.marking)continue;
      if(!r.damage){
        if(now()>=r.expiresAt||!current(r.player,r.input)){records.delete(r.input.jobId);continue;}
        observe(r);
      }
      if(!r.damage||!r.committed)continue;
      r.marking=true;
      const proof=(id,shift)=>records.get(id)===r&&r.input.shiftId===shift&&r.damage&&r.committed;
      tasks.push(Promise.resolve().then(()=>onDamage(r.input,proof,r.player)).then(result=>{
        if(['damaged','expired','denied','missing'].includes(result?.code)&&records.get(r.input.jobId)===r)records.delete(r.input.jobId);
      }).catch(()=>{}).finally(()=>{r.marking=false;}));
    }
    await Promise.all(tasks);
  }
  return {track,ready,intact,commit,drop,pulse,available:(p,i,mode)=>{const s=read(p,i,mode);return !!s&&s.body>=800&&s.engine>=800;}};
}
module.exports={createFragileMonitor};
