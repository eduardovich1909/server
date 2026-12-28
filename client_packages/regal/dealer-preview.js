'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client');
// Isolated local-only preview lifecycle. The caller must supply the exact
// current browser generation and native offer context; no CEF/remote here.
module.exports=function makeDealerPreview(mp,{getContext=()=>null,now=Date.now,normalizeScene=require('./dealer-scene').normalizeScene}={}){
 const LOAD_WAIT=5000,CLEAN_WAIT=200,MAX_CLEAN=3;
 const model=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v);
 const generation=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
 const handle=v=>Number.isSafeInteger(v)&&v>0;
 const vec=v=>v&&[v.x,v.y,v.z].every(Number.isFinite);
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 let job=null,lastAttempt=null,lease=null,vehicle=null,camera=null,attempts=0,nextClean=0,quarantined=false;
 function current(){
  try{
   const c=getContext(),p=mp.players.local;
   if(!c||!generation(c.generation)||!Array.isArray(c.models)||c.models.length<1||c.models.length>25||
     !c.models.every(model)||new Set(c.models).size!==c.models.length)return null;
   const scene=normalizeScene(c.scene,{id:c.dealerId,point:c.point});
   if(!scene||!p||!isLocalPlayerAlive(p)||p.vehicle||p.dimension!==0||!vec(p.position)||distance(p.position,c.point)>4)return null;
   const key=JSON.stringify([c.generation,c.dealerId,c.point,scene,c.models]);return {key,scene,models:[...c.models],player:p};
  }catch(_){return null;}
 }
 function capable(){
  try{
   const g=mp.game;
   return typeof g.joaat==='function'&&typeof mp.Vector3==='function'&&typeof mp.cameras?.new==='function'&&
    ['isModelInCdimage','isModelAVehicle','requestModel','hasModelLoaded','setModelAsNoLongerNeeded'].every(n=>typeof g.streaming?.[n]==='function')&&
    typeof g.gameplay?.getModelDimensions==='function'&&['create','delete','setDoorsLocked'].every(n=>typeof g.vehicle?.[n]==='function')&&
    ['doesExist','getModel','doesBelongToThisScript','freezePosition','setCollision'].every(n=>typeof g.entity?.[n]==='function')&&
    ['isGameplayRendering','getRendering','renderScriptCams'].every(n=>typeof g.cam?.[n]==='function');
  }catch(_){return false;}
 }
 const gameplay=()=>{try{return mp.game.cam.isGameplayRendering()===true;}catch(_){return false;}};
 // Only touch the handle we created if it still identifies our local model.
 // Never look up or destroy other vehicles, even if a native handle is reused.
 function ownVehicle(v){
  const n=mp.game.entity;return n.doesExist(v.id)===true&&n.doesBelongToThisScript(v.id,true)===true&&(n.getModel(v.id)>>>0)===(v.hash>>>0);
 }
 function release(){
  if(lease===null)return;
  mp.game.streaming.setModelAsNoLongerNeeded(lease);lease=null;
 }
 function clean(){
  if(job||(!camera&&!vehicle&&lease===null)||attempts>=MAX_CLEAN||now()<nextClean)return;
  attempts++;nextClean=now()+CLEAN_WAIT;
  if(camera){
   const old=camera;
   try{
    if(handle(old.handle)&&mp.game.cam.getRendering()===old.handle){
     // Restore the gameplay renderer while the native rendering handle
     // still belongs to this preview. Deactivation can change that handle.
     // A throw or a silent no-op must retain the camera for bounded cleanup,
     // rather than destroying it and losing our proof of ownership.
     mp.game.cam.renderScriptCams(false,false,0,true,false);
     if(mp.game.cam.getRendering()===old.handle)throw Error('camera restore pending');
     old.setActive(false);
    }
    old.destroy();camera=null;
   }catch(_){}
  }
  if(vehicle){
   try{
    if(mp.game.entity.doesExist(vehicle.id)!==true)vehicle=null;
    else if(!ownVehicle(vehicle)){quarantined=true;vehicle=null;}
    else{
     mp.game.vehicle.delete(vehicle.id);
     if(mp.game.entity.doesExist(vehicle.id)!==true)vehicle=null;
     else if(!ownVehicle(vehicle)){quarantined=true;vehicle=null;}
    }
   }catch(_){}
  }
  try{release();}catch(_){}
 }
 function stop(){
  if(job){job=null;attempts=0;nextClean=now();}
  clean();
 }
 function select(value,...extra){
  const c=current();if(extra.length||!c||!model(value)||!c.models.includes(value)||!capable())return false;
  const key=JSON.stringify([c.key,value]);if(key===lastAttempt)return false;
  // A new explicit selection interrupts an older load/preview first.
  stop();if(quarantined||vehicle||camera||lease!==null||!gameplay())return false;
  lastAttempt=key;
  try{
   const hash=mp.game.joaat(value);
   if(!Number.isInteger(hash)||hash<-2147483648||hash>4294967295||!(hash>>>0)||mp.game.streaming.isModelInCdimage(hash)!==true||mp.game.streaming.isModelAVehicle(hash)!==true)return false;
   job={context:c.key,model:value,hash,deadline:now()+LOAD_WAIT,phase:'loading'};attempts=0;
   lease=hash;mp.game.streaming.requestModel(hash);return true;
  }catch(_){stop();return false;}
 }
 function frame(c,hash){
  const d=mp.game.gameplay.getModelDimensions(hash),a=d?.min,b=d?.max,s=c.scene;
  if(!vec(a)||!vec(b)||!['x','y','z'].every(k=>a[k]<b[k]))return null;
  const r=Math.hypot(...['x','y','z'].map(k=>Math.max(Math.abs(a[k]),Math.abs(b[k]))));
  // Conservative bounding sphere, not a physical GTA collision/raycast test.
  const dTarget=distance(s.camera,s.target),offset=distance(s.target,s.preview);
  if(!Number.isFinite(r)||r<=0||r>3.5||distance(c.player.position,s.preview)<=r+1||
   distance(s.camera,s.preview)<=r+1||dTarget<=r+offset+1)return null;
  const minFov=Math.max(25,2*Math.asin((r+offset)/dTarget)*180/Math.PI+2);
  if(!Number.isFinite(minFov)||s.camera.fov<minFov)return null;
  return {radius:r,minFov,maxFov:Math.min(65,s.camera.fov+15)};
 }
 function spawn(c,j){
  if(!gameplay())throw Error('camera busy');
  const framing=frame(c,j.hash);if(!framing)throw Error('preview clearance');
  const g=mp.game,s=c.scene,p=s.preview,k=s.camera,t=s.target;
  const id=g.vehicle.create(j.hash,p.x,p.y,p.z,p.heading,false,false,false);
  if(!handle(id))throw Error('local vehicle');
  vehicle={id,hash:j.hash};
  if(!ownVehicle(vehicle))throw Error('local vehicle ownership');
  g.entity.freezePosition(id,true);g.entity.setCollision(id,false,false);g.vehicle.setDoorsLocked(id,2);
  release();
  if(!gameplay()||!ownVehicle(vehicle))throw Error('camera busy');
  camera=mp.cameras.new('default',new mp.Vector3(k.x,k.y,k.z),new mp.Vector3(0,0,0),k.fov);
  if(!camera||!handle(camera.handle)||typeof camera.destroy!=='function')throw Error('camera');
  camera.pointAtCoord(t.x,t.y,t.z);camera.setActive(true);g.cam.renderScriptCams(true,false,0,true,false);
  if(g.cam.getRendering()!==camera.handle)throw Error('camera ownership');
  j.phase='active';j.framing=framing;j.angle=0;j.zoom=Math.max(0,Math.min(100,Math.round((framing.maxFov-k.fov)/(framing.maxFov-framing.minFov)*100)));
 }
 function tick(){
  if(!job){clean();return;}
  const j=job,c=current();
  if(!c||c.key!==j.context||!c.models.includes(j.model)){stop();return;}
  try{
   if(j.phase==='active'){
    if(!vehicle||!camera||!ownVehicle(vehicle)||mp.game.cam.getRendering()!==camera.handle||distance(c.player.position,c.scene.preview)<=j.framing.radius+1)stop();
    return;
   }
   if(now()>=j.deadline||!gameplay()){stop();return;}
   if(mp.game.streaming.hasModelLoaded(j.hash)===true)spawn(c,j);
  }catch(_){stop();}
 }
 function change(which,value,...extra){
  if(extra.length||!Number.isInteger(value)||value<0||value>(which==='zoom'?100:359)||job?.phase!=='active')return false;
  tick();if(job?.phase!=='active')return false;
  const j=job,c=current();if(!c||c.key!==j.context){stop();return false;}
  try{
   if(which==='zoom'){
    if(typeof camera.setFov!=='function')return false;
    const {minFov,maxFov}=j.framing;camera.setFov(maxFov-(maxFov-minFov)*value/100);j.zoom=value;
   }else{
    if(typeof mp.game.entity.setHeading!=='function')return false;
    mp.game.entity.setHeading(vehicle.id,(c.scene.preview.heading+value)%360);j.angle=value;
   }
   return true;
  }catch(_){stop();return false;}
 }
 function controls(){
  if(job?.phase!=='active')return null;
  tick();if(job?.phase!=='active'||!Number.isInteger(job.zoom)||typeof camera?.setFov!=='function'||typeof mp.game.entity.setHeading!=='function')return null;
  return {model:job.model,angle:job.angle,zoom:job.zoom};
 }
 const status=()=>job?.phase??(quarantined||attempts>=MAX_CLEAN&&(vehicle||camera||lease!==null)?'blocked':vehicle||camera||lease!==null?'cleanup':'idle');
 return Object.freeze({select,tick,stop,status,controls,zoom:(...args)=>change('zoom',...args),rotate:(...args)=>change('rotate',...args)});
};
