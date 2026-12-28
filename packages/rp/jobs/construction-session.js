'use strict';
// Native adapter. Closed profile checks and shared coordinator are owned by boot.
const {randomBytes}=require('crypto');
const D=require('./construction');
const M=require('./construction-material');
const {normalize,normalizeHelmet,createUniform}=require('./uniform');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const NS='regal:construction:',tick=100;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const id=()=>randomBytes(16).toString('hex');
const hex=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
const validKey=s=>typeof s==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(s);
const point=({x,y,z,dimension})=>Object.freeze({x,y,z,dimension});
function options(env,config,shared=false){
  // Only the validated common profile may opt into shared mode. The normal
  // standalone options continue rejecting separate job/school profiles.
  if(!(shared==='walking-construction'&&require('./walking-construction-profile').deliveryOptions(env,config))&&!(shared===true&&env?.REGAL_SHARED_ACTIVITIES_ENABLED==='1')&&['REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED'].some(k=>env?.[k]==='1'))return null;
  const settings=D.options(env,config);if(!settings)return null;
  let uniform=null;
  if(env.REGAL_CONSTRUCTION_UNIFORM_ENABLED==='1'){
    try{
      const a=env.REGAL_CONSTRUCTION_UNIFORM_COMPONENTS,b=env.REGAL_CONSTRUCTION_HELMET;
      if(typeof a!=='string'||a.length>512||typeof b!=='string'||b.length>64)return null;
      const kit=normalize(JSON.parse(a)),helmet=normalizeHelmet(JSON.parse(b));
      if(!kit||!helmet)return null;
      uniform=Object.freeze({kit,helmet});
    }catch(_){return null;}
  }
  let material=null;
  if(env.REGAL_CONSTRUCTION_MATERIAL_ENABLED==='1'){
    try{
      const data=env.REGAL_CONSTRUCTION_MATERIAL_MODELS;
      if(typeof data!=='string'||data.length>2048)return null;
      material=M.normalize(settings.routes,JSON.parse(data));if(!material)return null;
    }catch(_){return null;}
  }
  return Object.freeze({...settings,uniform,material});
}
function createForeman(mp,office){
  if(typeof mp?.peds?.new!=='function'||typeof mp.peds.exists!=='function'||typeof mp.peds.at!=='function'||typeof mp.joaat!=='function'||typeof mp.Vector3!=='function')throw new Error('Invalid foreman setup');
  const model=mp.joaat('s_m_y_construct_01');
  if(!Number.isInteger(model))throw new Error('Invalid foreman model');
  const ped=mp.peds.new(model,new mp.Vector3(office.x,office.y,office.z),{dynamic:false,frozen:true,invincible:true,heading:office.heading,dimension:office.dimension});
  const pedId=ped?.id;
  function available(){
    try{return Number.isSafeInteger(pedId)&&pedId>=0&&mp.peds.exists(ped)===true&&mp.peds.at(pedId)===ped&&ped.id===pedId&&Number.isInteger(ped.model)&&(ped.model>>>0)===(model>>>0)&&isWithin({...point({x:ped.position.x,y:ped.position.y,z:ped.position.z,dimension:ped.dimension})},office,1);}catch(_){return false;}
  }
  if(!available()){
    try{if(ped&&mp.peds.exists(ped)&&mp.peds.at(pedId)===ped)ped.destroy();}catch(_){}
    throw new Error('Foreman unavailable');
  }
  return available;
}
function install(mp,{settings,getStore,getContext,getIdentity,coordinator,now=Date.now,pause=sleep,schedule=(fn,ms)=>{const t=setInterval(fn,ms);t.unref?.();}}){
  if(typeof mp?.events?.add!=='function'||typeof getStore!=='function'||typeof getContext!=='function'||!['acquire','current','release'].every(k=>typeof coordinator?.[k]==='function')||
    !Number.isFinite(settings?.office?.heading)||!Array.isArray(settings.routes)||settings.routes.length<1||settings.routes.length>3||!settings.routes.every(r=>D.validRoute(r,settings.office)))throw new Error('Invalid construction session');
  const office=Object.freeze({...point(settings.office),heading:settings.office.heading}),routes=settings.routes.map(r=>Object.freeze({...r,pickup:point(r.pickup),site:point(r.site)})),pickup=routes[0].pickup;
  const foreman=createForeman(mp,office),requests=new WeakMap(),materialReads=new WeakMap();let initialization;
  function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{await D.prepare(s.connection);return s.connection;}).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  function context(p){try{const c=getContext(p);return c&&typeof c.owner==='string'&&typeof c.characterId==='string'&&Number.isFinite(p.health)&&p.health>0?c:null;}catch(_){return null;}}
  const uniform=settings.uniform?createUniform({...settings.uniform,modelHash:mp.joaat('mp_m_freemode_01'),getContext,read:async(owner,characterId)=>D.activeShift(await connection(),owner,characterId)}):null;
  const material=settings.material?M.createMaterial({catalog:settings.material,getContext,now}):null;
  if(material)schedule(()=>material.pulse(),500);
  const sameIdentity=(a,b)=>a&&b&&a.owner===b.owner&&a.characterId===b.characterId;
  const near=p=>!!context(p)&&foreman()&&isWithin(interactionOrigin(p),office,3);
  function call(p,event,args){try{p.call(NS+event,args);}catch(_){}}
  function directory(p){return context(p)&&foreman()&&p.dimension===office.dimension?{id:'construction',office:point(office),uniform:!!uniform}:null;}
  function announce(p){if(directory(p)){call(p,'available',[JSON.stringify({office:point(office)})]);try{p.call('regal:jobs:available',[]);}catch(_){}}}
  async function snapshot(db,i){
    const shift=await D.activeShift(db,i.owner,i.characterId);
    const progress=await D.progress(db,i.owner,i.characterId,shift?.shiftId??null);
    if(!progress)return {code:'unavailable'};
    if(!shift)return {code:'offShift',xp:progress.xp};
    const task=await D.activeTask(db,i.owner,i.characterId,shift.shiftId);
    return {code:task?'carrying':'ready',shift,task,pickup:!task?pickup:null,...progress};
  }
  async function refreshMaterial(p){
    if(!material||requests.get(p)?.busy)return 'unavailable';
    const ctx=context(p);if(!ctx){material.revoke(p);return 'unavailable';}
    const i={owner:ctx.owner,characterId:ctx.characterId},token={},lease=coordinator.acquire(p,'work');
    if(!lease)return 'unavailable';
    materialReads.set(p,token);
    try{
      const state=await snapshot(await connection(),i);
      if(materialReads.get(p)!==token||!sameIdentity(context(p),i)||!coordinator.current(lease))return 'unavailable';
      return material.observe(p,i,state.task);
    }catch(_){if(materialReads.get(p)===token)material.revoke(p);return 'unavailable';}
    finally{coordinator.release(lease);}
  }
  async function build(db,p,i,key,current,request,identity){
    const ready=await D.prepareBuild(db,i,current);
    if(ready.code!=='ready')return ready;
    const origin=interactionOrigin(current()),present=()=>isWithin(interactionOrigin(current()),origin,1)&&isWithin(interactionOrigin(current()),ready.site,3);
    if(!present())return {code:'interrupted'};
    if(typeof p.playScenario!=='function'||typeof p.stopAnimation!=='function')return {code:'animationUnavailable'};
    const duration=ready.buildSeconds*1000;
    let started=false,completed=false,stopped=false,begin;
    // Keep ownership of the exact animation until it stops, even if death
    // invalidates payment. Never stop a different character's animation.
    const stop=()=>{
      if(!started||stopped)return;
      stopped=true;
      try{if(sameIdentity(getContext(p),identity)&&p.stopAnimation()===false)completed=false;}catch(_){completed=false;}
    };
    request.stop=stop;
    try{
      if(p.playScenario('WORLD_HUMAN_HAMMERING')===false)return {code:'animationUnavailable'};
      started=true;begin=now();
      material?.revokeIdentity(p,identity);
      call(p,'building',[key,JSON.stringify({taskId:i.taskId,durationMs:duration})]);
      for(let elapsed=0;elapsed<duration;elapsed+=tick){
        await pause(tick);
        if(!present()||stopped)return {code:'interrupted'};
      }
      completed=now()-begin>=duration&&present()&&!stopped;
    }catch(_){return {code:'animationUnavailable'};}
    finally{stop();request.stop=null;}
    if(!completed)return {code:'animationUnavailable'};
    const proof=(taskId,shiftId,seconds)=>completed&&taskId===i.taskId&&shiftId===i.shiftId&&seconds===ready.buildSeconds&&present();
    return D.finish(db,i,current,proof);
  }
  async function handle(action,p,args){
    const officeAction=['officeOpen','start','end'].includes(action),mutation=!['sync','officeOpen'].includes(action),needsLease=mutation||!!material;
    const count=['sync','officeOpen','start'].includes(action)?1:action==='build'?3:2;
    if(args.length!==count||!validKey(args[0])||args.slice(1).some(a=>!hex(a)))return;
    if(officeAction&&!near(p)||action==='pickup'&&!isWithin(interactionOrigin(p),pickup,3))return;
    const ctx=context(p);if(!ctx)return;
    const identity={owner:ctx.owner,characterId:ctx.characterId},previous=requests.get(p),time=now(),field=mutation?'mutationAt':action==='sync'?'syncAt':'officeAt';
    if(previous&&(previous.busy||time-(previous[field]??-Infinity)<1000))return;
    const request={...previous,busy:true,cancelled:false,[field]:time,stop:null};
    requests.set(p,request);materialReads.delete(p);let lease,result={code:'unavailable'};
    const held=()=>requests.get(p)===request&&!request.cancelled;
    const alive=()=>held()&&sameIdentity(context(p),identity)&&held();
    const current=()=>alive()&&(!needsLease||coordinator.current(lease))&&(!officeAction||near(p))&&alive()?p:null;
    const [key,shiftId,taskId]=args;
    try{
      if(needsLease){lease=coordinator.acquire(p,'work');if(!lease){result={code:'activityBusy'};return;}}
      const db=await connection();if(!current())return;
      if(action==='sync'||action==='officeOpen'){
        result=await snapshot(db,identity);
        if(action==='officeOpen')result={...result,code:'ready'};
      }else if(action==='start'){
        result=await D.startShift(db,{...identity,shiftId:id()},office,current);
        if(result.shift?.state==='active')result={...result,pickup};
      }else if(action==='end'){
        result=await D.endShift(db,{...identity,shiftId},current);
      }else if(action==='pickup'){
        // Server chooses an approved route. Terms and native points never come
        // from the player. A replay returns the currently carried material.
        const active=await D.activeShift(db,identity.owner,identity.characterId);
        if(!active||active.shiftId!==shiftId){result={code:'denied'};return;}
        const r=routes[randomBytes(1)[0]%routes.length];
        result=await D.pickup(db,{...identity,shiftId,taskId:id()},r,current);
      }else{
        result=await build(db,p,{...identity,shiftId,taskId},key,current,request,identity);
        if(['paid','replayed','expired'].includes(result.code))try{const next=await snapshot(db,identity);result={...result,next};}catch(_){}
      }
      if(material&&current()){
        // Read durable material after any accepted action, including an
        // interrupted build. Never revive a confirmed paid/expired task.
        try{
          const state=action==='sync'||action==='officeOpen'?result:await snapshot(db,identity);
          if(current())result={...result,materialStatus:material.observe(p,identity,state.task)};
        }catch(_){material.revoke(p);result={...result,materialStatus:'unavailable'};}
      }
      if(uniform&&current()&&['sync','officeOpen','start','end'].includes(action)){
        // Always read current durable state; an old ended-shift replay must not
        // remove an outfit for a later active shift. Native failure is visual,
        // never a fabricated failed/rolled-back economy transaction.
        try{
          const active=await D.activeShift(db,identity.owner,identity.characterId);
          if(current())result={...result,uniformStatus:uniform.observe(p,identity,active)};
        }catch(_){result={...result,uniformStatus:'unavailable'};}
      }
    }catch(_){if(alive())material?.revoke(p);/* Do not leak database or native error details. */}
    finally{
      coordinator.release(lease);
      try{if(alive()){
        const send=p.call,payload=JSON.stringify(result);
        if(typeof send==='function'&&alive()&&(!officeAction||near(p))&&alive())Reflect.apply(send,p,[NS+'result',[key,payload]]);
      }}catch(_){}finally{if(requests.get(p)===request){if(request.cancelled)requests.delete(p);else request.busy=false;}}
    }
  }
  // Read-only historical settlement recovery. Unlike build/sync this never
  // initializes the profession, takes a work lease, expires a task, or pays.
  async function recoverReceipt(p,args){
    if(args.length!==3||!validKey(args[0])||!hex(args[1])||!hex(args[2])||typeof getIdentity!=='function')return;
    const [key,shiftId,taskId]=args;
    let nativeId,selected,atPlayer,exists;
    try{nativeId=p.id;selected=getIdentity(p);atPlayer=mp.players.at;exists=mp.players.exists;}catch(_){return;}
    if(!Number.isSafeInteger(nativeId)||nativeId<0||!selected||typeof atPlayer!=='function'||typeof exists!=='function')return;
    const identity={owner:selected.owner,characterId:selected.characterId};
    const exact=()=>{
      try{
        const native=()=>p.id===nativeId&&Reflect.apply(atPlayer,mp.players,[nativeId])===p&&Reflect.apply(exists,mp.players,[p])===true&&p.id===nativeId;
        return native()&&sameIdentity(context(p),identity)&&getIdentity(p)===selected&&native()&&getIdentity(p)===selected&&p.id===nativeId;
      }catch(_){return false;}
    };
    if(!exact())return;
    const previous=requests.get(p),time=now();
    if(previous&&(previous.busy||time-(previous.receiptAt??-Infinity)<1000))return;
    const request={...previous,busy:true,cancelled:false,receiptAt:time,stop:null};requests.set(p,request);
    const held=()=>requests.get(p)===request&&!request.cancelled;
    const current=()=>held()&&exact()&&held();
    let result={code:'unavailable'};
    try{
      // The selected character already uses the initialized character store.
      // No D.prepare or connection() here: missing profession schema is unknown.
      const store=await getStore();if(!current())return;
      result=await D.readReceipt(store.connection,{...identity,shiftId,taskId});
    }catch(_){}
    finally{
      if(current()){
        request.busy=false;
        try{
          const send=p.call;
          if(typeof send==='function'&&current())Reflect.apply(send,p,[NS+'result',[key,JSON.stringify(result)]]);
        }catch(_){}
      }else if(requests.get(p)===request)requests.delete(p);
    }
  }
  mp.events.add(NS+'receipt',(p,...args)=>recoverReceipt(p,args));
  for(const action of ['sync','officeOpen','start','end','pickup','build'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  function cancel(p){
    const r=requests.get(p);if(!r)return;
    r.cancelled=true;
    r.stop?.();
    if(!r.busy)requests.delete(p);
  }
  mp.events.add('playerDeath',p=>{cancel(p);materialReads.delete(p);material?.revoke(p);uniform?.invalidate(p);});
  mp.events.add('playerQuit',p=>{cancel(p);materialReads.delete(p);material?.quit(p);uniform?.drop(p);});
  mp.events.add('playerSpawn',p=>{cancel(p);materialReads.delete(p);material?.revoke(p);uniform?.invalidate(p);if(context(p)){void refreshMaterial(p);return uniform?.refresh(p);}});
  return Object.freeze({announce,directory,isNear:near,refreshMaterial,refreshUniform:p=>uniform?.refresh(p),uniformBaseApplied:(p,id,complete)=>uniform?.baseApplied(p,id,complete)});
}
module.exports={options,install};
