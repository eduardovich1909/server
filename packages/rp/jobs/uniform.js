'use strict';
// Temporary native visual layer, never a persistent wardrobe or inventory grant.
// The actual combination must be verified on a male freemode ped in GTA first.
const slots=[3,4,6,8,11],head='helmet';
const int=(n,max)=>Number.isInteger(n)&&n>=0&&n<=max;
const same=(a,b)=>a&&b&&a.drawable===b.drawable&&a.texture===b.texture&&a.palette===b.palette;
function normalize(raw){
  if(!Array.isArray(raw)||raw.length!==slots.length)return null;
  const seen=new Set(),kit=[];
  for(const entry of raw){
    if(!Array.isArray(entry)||entry.length!==4)return null;
    const [slot,d,t,p]=entry;
    if(!slots.includes(slot)||seen.has(slot)||!int(d,255)||!int(t,255)||!int(p,3))return null;
    seen.add(slot);kit.push(Object.freeze([slot,d,t,p]));
  }
  return Object.freeze(kit.sort((a,b)=>a[0]-b[0]));
}
function normalizeHelmet(raw){
  return Array.isArray(raw)&&raw.length===2&&int(raw[0],254)&&int(raw[1],255)?Object.freeze([...raw]):null;
}
function options(env){
  if(env?.REGAL_DELIVERY_OFFICE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_DELIVERY_UNIFORM_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL)return null;
  const raw=env.REGAL_DELIVERY_UNIFORM_COMPONENTS;
  if(typeof raw!=='string'||raw.length>512)return null;
  try{return normalize(JSON.parse(raw));}catch(_){return null;}
}
function createUniform({kit,helmet=null,modelHash,getContext,read}){
  const valid=normalize(kit),hat=helmet===null?null:normalizeHelmet(helmet);
  if(helmet!==null&&!hat||!valid||!Number.isInteger(modelHash)||typeof getContext!=='function'||typeof read!=='function')throw Error('Invalid uniform profile');
  const target=new Map(valid.map(([s,drawable,texture,palette])=>[s,{drawable,texture,palette}]));
  if(hat)target.set(head,{drawable:hat[0],texture:hat[1]});
  const states=new WeakMap();
  function context(p){try{return getContext(p);}catch(_){return null;}}
  const matches=(a,b)=>a&&b&&typeof a.owner==='string'&&typeof a.characterId==='string'&&a.owner===b.owner&&a.characterId===b.characterId;
  function state(p,c){
    if(!matches(context(p),c))return null;
    let s=states.get(p);
    if(!s||!matches(s.identity,c)){
      s={identity:{owner:c.owner,characterId:c.characterId},version:0,active:false,original:new Map(),owned:new Map()};
      states.set(p,s);
    }
    return s;
  }
  function supported(p){return Number.isInteger(p.model)&&(p.model>>>0)===(modelHash>>>0)&&Number.isFinite(p.health)&&p.health>0&&typeof p.getClothes==='function'&&typeof p.setClothes==='function'&&(!hat||typeof p.getProp==='function'&&typeof p.setProp==='function');}
  function slot(p,i){
    try{
      if(i===head){
        const v=p.getProp(0);
        // Preserve the actual returned tuple (including an explicitly empty
        // drawable); do not infer missing data means no hat. Native round-trip
        // for the selected GTA build remains a manual acceptance gate.
        if(!v||!(v.drawable===-1||int(v.drawable,255))||!(int(v.texture,255)||v.drawable===-1&&v.texture===-1))return null;
        return {drawable:v.drawable,texture:v.texture};
      }
      const v=p.getClothes(i);if(!v||!int(v.drawable,255)||!int(v.texture,255)||!int(v.palette,3))return null;
      return {drawable:v.drawable,texture:v.texture,palette:v.palette};
    }catch(_){return null;}
  }
  const write=(p,i,v)=>i===head?p.setProp(0,v.drawable,v.texture):p.setClothes(i,v.drawable,v.texture,v.palette);
  function snapshot(p){
    if(!supported(p))return null;
    const full=new Map();
    for(const i of target.keys()){const v=slot(p,i);if(!v)return null;full.set(i,v);}
    return full;
  }
  function restore(p,s){
    if(!supported(p))return false;
    for(const [i,original] of s.original){
      const current=slot(p,i);if(!current)continue;
      // Do not undo a later change by another visual system.
      if(!same(current,s.owned.get(i))){s.original.delete(i);s.owned.delete(i);continue;}
      try{write(p,i,original);if(same(slot(p,i),original)){s.original.delete(i);s.owned.delete(i);}}catch(_){}
    }
    return s.original.size===0;
  }
  function show(p,s,freshBase=false){
    if(!s.active)return restore(p,s)&&snapshot(p)?'available':'unavailable';
    const current=snapshot(p);if(!current)return 'unavailable';
    for(const [i,v] of current){
      if(freshBase&&i!==head||!s.original.has(i)||!same(v,target.get(i)))s.original.set(i,v);
    }
    try{
      for(const [i,v] of target){
        try{if(!same(current.get(i),v))write(p,i,v);}
        finally{
          // Capture what this synchronous native call actually did, including a
          // coerced drawable or an exception after mutation, for exact rollback.
          const observed=slot(p,i);
          if(observed)s.owned.set(i,observed);else s.owned.delete(i);
        }
        if(!same(s.owned.get(i),v))throw Error('native uniform mismatch');
      }
      return 'worn';
    }catch(_){
      // A partial visual failure cannot cancel a valid durable shift. Restore only our own overlay.
      restore(p,s);return 'unavailable';
    }
  }
  function observe(p,c,shift){
    const s=state(p,c);if(!s)return 'unavailable';
    s.version++;s.active=!!(shift&&shift.state==='active'&&/^[0-9a-f]{32}$/.test(shift.shiftId));
    try{return show(p,s);}catch(_){return 'unavailable';}
  }
  async function refresh(p){
    const c=context(p),s=state(p,c);if(!s)return 'unavailable';
    const version=++s.version;
    try{
      const shift=await read(c.owner,c.characterId);
      if(states.get(p)!==s||s.version!==version||!matches(context(p),c))return 'unavailable';
      return observe(p,c,shift);
    }catch(_){return 'unavailable';}
  }
  function baseApplied(p,id,complete){
    const c=context(p),s=states.get(p);
    if(!s||!matches(c,s.identity)||c.characterId!==id||!s.active)return;
    try{return show(p,s,complete===true);}catch(_){return 'unavailable';}
  }
  function invalidate(p){const s=states.get(p);if(s)s.version++;}
  return {observe,refresh,baseApplied,invalidate,drop:p=>states.delete(p)};
}
module.exports={options,createUniform,normalize,normalizeHelmet};
