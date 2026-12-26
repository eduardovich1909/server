'use strict';
// Closed local lifecycle only. This adapter is NOT a RAGE API binding.
// The trusted host supplies measured, accepted scene and native ownership
// proof; no model/coordinates, events, camera globals or actor mutation here.
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const token=v=>v&&typeof v==='object'&&!Array.isArray(v);
const stable=v=>token(v)&&Object.isFrozen(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&!/[\r\n]/.test(v)&&Number(v)<=2147483647;
const key=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(v)&&!/[\r\n]/.test(v);
const hash=v=>Number.isInteger(v)&&v>0&&v<=4294967295;
const MAX_CLEAN=3,MAX_CHOICES=64;
function createRosterPreviewOwner({getContext,native,validateLook,synchronousRevocation=false}={}){
 const methods=['verifyScene','pedState','cameraState','createPed','paint','createCamera','activate','rendering','reveal','zoom','hide','releaseCamera','releasePed'];
 if(synchronousRevocation!==true||typeof getContext!=='function'||typeof validateLook!=='function'||!native||!methods.every(k=>typeof native[k]==='function'))throw TypeError('Invalid roster preview host');
 let record=null,busy=false,quarantined=false,epoch=0,lastLease=null,attemptLease=null;
 const seen=new WeakMap(),retiredLeases=new WeakSet();
 function context(){
  try{
   const c=getContext();
   return c?.focused===true&&stable(c.lease)&&!retiredLeases.has(c.lease)&&stable(c.scene)&&hash(c.scene.modelHash)&&stable(c.choice)&&
    exact(c.choice,['characterId','requestId'])&&id(c.choice.characterId)&&key(c.choice.requestId)?c:null;
  }catch(_){return null;}
 }
 const same=(a,b)=>!!a&&!!b&&a.lease===b.lease&&a.scene===b.scene&&a.choice===b.choice;
 function observed(c,t){
  try{return epoch===t&&same(c,context())&&native.verifyScene(c.lease,c.scene)===true&&same(c,context())&&epoch===t;}
  catch(_){return false;}
 }
 function valid(r){return record===r&&!r.revoked&&observed(r,r.epoch)&&record===r&&!r.revoked;}
 function state(kind,resource){
  try{const s=native[kind+'State'](resource);return ['owned','absent','foreign'].includes(s)?s:'unknown';}
  catch(_){return 'unknown';}
 }
 function owned(r,kind){return !!r[kind]&&state(kind,r[kind])==='owned';}
 function pair(r){
  try{
   const ped=r.ped,camera=r.camera;
   if(!valid(r)||!ped||!camera||!owned(r,'ped')||!owned(r,'camera')||native.rendering(camera)!==true||!valid(r))return false;
   // Rendering and context observations can invalidate native resources.
   // Reconfirm both original tokens after those callbacks, then reject any
   // synchronous retirement without another rendering/context observation.
   // Native adapter actions must still reprove both exact resources.
   return state('ped',ped)==='owned'&&state('camera',camera)==='owned'&&
    record===r&&!r.revoked&&epoch===r.epoch&&r.ped===ped&&r.camera===camera;
  }
  catch(_){return false;}
 }
 function retire(){epoch++;if(record)record.revoked=true;}
 function clean(){
  const r=record;if(!r||!r.revoked||r.cleanPasses>=MAX_CLEAN)return;
  r.cleanPasses++;
  // Camera/ped erasure is independent of the current roster context. The
  // adapter must positively prove the exact ORIGINAL local resource, and
  // recheck before performing each operation, never by a reused raw handle.
  if(r.ped&&owned(r,'ped'))try{native.hide(r.ped);}catch(_){}
  for(const [kind,release] of [['camera','releaseCamera'],['ped','releasePed']]){
   const resource=r[kind];if(!resource)continue;
   let s=state(kind,resource);
   if(s==='owned')try{native[release](resource);s=state(kind,resource);}catch(_){s=state(kind,resource);}
   if(s==='absent')r[kind]=null;
   else if(s==='foreign'){quarantined=true;r[kind]=null;}
  }
  if(r.cleanPasses>=MAX_CLEAN&&(r.ped||r.camera))quarantined=true;
  if(!r.ped&&!r.camera)record=null;
 }
 function retireLease(){if(record?.lease)retiredLeases.add(record.lease);if(lastLease)retiredLeases.add(lastLease);if(attemptLease)retiredLeases.add(attemptLease);retire();}
 function close(){retireLease();if(busy)return;busy=true;try{clean();}finally{busy=false;}}
 function pulse(){
  if(busy)return false;
  busy=true;
  try{
   if(record&&!record.revoked&&!pair(record)){
    const c=context();
    if(c&&c.lease===record.lease&&c.scene===record.scene&&c.choice!==record.choice&&observed(c,epoch))retire();
    else retireLease();
   }
   clean();return !!record&&!record.revoked&&record.active;
  }
  finally{busy=false;}
 }
 function validated(frame,choice){
  try{
   if(!exact(frame,['status','requestId','characterId','rev','look'])||frame.status!=='ready'||frame.requestId!==choice.requestId||
    frame.characterId!==choice.characterId||!Number.isInteger(frame.rev)||frame.rev<1||frame.rev>2147483647||!token(frame.look))return null;
   const encoded=JSON.stringify(frame.look);if(typeof encoded!=='string'||encoded.length>1024)return null;
   const look=validateLook(JSON.parse(encoded));if(!token(look))return null;
   // The injected canonical validator is the actual appearance catalog;
   // never accept raw caller-provided ped component numbers.
   const safe=JSON.stringify(look);return typeof safe==='string'&&safe.length<=1024?JSON.parse(safe):null;
  }catch(_){return null;}
 }
 function claim(c){
  let entry=seen.get(c.lease);if(!entry){entry={scene:c.scene,keys:new Set()};seen.set(c.lease,entry);}
  if(entry.scene!==c.scene||entry.keys.has(c.choice.requestId)||entry.keys.size>=MAX_CHOICES)return false;
  entry.keys.add(c.choice.requestId);return true;
 }
 function create(r,kind,fn){
  // If creation threw or yielded no exact token, we cannot prove that no
  // object was created. Quarantine this owner until trusted lifecycle reset.
  try{const v=fn();if(!token(v)||v===r.ped||v===r.camera)throw Error();r[kind]=v;}
  catch(_){quarantined=true;return false;}
  return valid(r)&&owned(r,kind);
 }
 function accept(lease,choice,frame){
  if(busy||quarantined||!stable(lease)||!stable(choice))return false;
  busy=true;attemptLease=lease;
  try{
   let t=epoch,c=context();
   if(!c||c.lease!==lease||c.choice!==choice||epoch!==t)return false;
   if(!observed(c,t))return false;
   if(record&&!same(record,c)){
    if(record.lease!==c.lease||record.scene!==c.scene)retiredLeases.add(record.lease);
    retire();clean();if(record||quarantined)return false;t=epoch;if(!observed(c,t))return false;
   }
   lastLease=lease;
   // A late frame with the wrong correlation must never consume the new
   // selected card or tear down an already-confirmed current preview.
   if(!token(frame)||frame.requestId!==choice.requestId||frame.characterId!==choice.characterId)return false;
   const look=validated(frame,choice);
   if(!look){if(record&&record.choice===choice){retire();clean();}else claim(c);return false;}
   if(record||!claim(c)||!observed(c,t))return false;
   const r={lease,scene:c.scene,choice,epoch:t,rev:frame.rev,ped:null,camera:null,revoked:false,active:false,cleanPasses:0};record=r;
   if(!create(r,'ped',()=>native.createPed(r.lease,r.scene))||!valid(r)||!owned(r,'ped')||r.revoked||native.paint(r.ped,look)!==true||!valid(r)||!owned(r,'ped')||
      !create(r,'camera',()=>native.createCamera(r.lease,r.scene,r.ped))||!valid(r)||!owned(r,'ped')||!owned(r,'camera')||r.revoked||
      native.activate(r.camera,r.ped)!==true||!pair(r)||native.reveal(r.ped,r.camera)!==true||!pair(r)){
    retire();clean();return false;
   }
   r.active=true;return true;
  }catch(_){retire();clean();return false;}
  finally{if(record?.revoked)clean();attemptLease=null;busy=false;}
 }
 function zoom(value){
  if(busy||!Number.isInteger(value)||value<0||value>100||!record?.active)return false;
  busy=true;
  try{const r=record;if(!pair(r)||native.zoom(r.camera,r.ped,value)!==true||!pair(r)){retire();clean();return false;}return true;}
  catch(_){retire();clean();return false;}
  finally{if(record?.revoked)clean();busy=false;}
 }
 return Object.freeze({accept,zoom,pulse,close,isIdle:()=>!record&&!busy&&!quarantined});
}
module.exports={createRosterPreviewOwner};
