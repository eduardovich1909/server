'use strict';
const {FIELD_BACKPACK}=require('../../packages/rp/inventory/item-visuals');
const unsigned=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295?v>>>0:null;
const same=(a,b)=>a&&b&&a.p===b.p&&a.handle===b.handle&&a.model===b.model&&a.dimension===b.dimension;
module.exports.createBackpackProp=function createBackpackProp(mp,{now=Date.now,actor,report=()=>{},allowActor=a=>mp.players.local===a.p}={}){
 let wanted=false,target=null,record=null,deadline=0,failed=false,lastTime=-Infinity;
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastTime||t>Number.MAX_SAFE_INTEGER-2000)return null;lastTime=t;return t;}catch(_){return null;}}
 function current(){
  try{
   const a=actor(),p=a?.p,position=p?.position,dimension=p?.dimension;
   if(!a||allowActor(a)!==true||!Number.isSafeInteger(dimension)||dimension<0||
     !position||![position.x,position.y,position.z].every(Number.isFinite))return null;
   const slot=p.getDrawableVariation(5);
   if(slot!==0)return null; // Never add a second backpack over an occupied/unknown slot.
   return {...a,dimension,position:{x:position.x,y:position.y,z:position.z}};
  }catch(_){return null;}
 }
 // The original pool ID and known native handle belong to this record,
 // not to whichever object a recycled ID happens to identify now.
 function exact(r){
  try{
   const o=r.object,id=r.id;
   if(!o||!Number.isSafeInteger(id)||id<0)return null;
   const exists=mp.objects.exists(o),at=mp.objects.at(id);
   if(exists===false&&at!==o)return false;
   if(exists===true&&at===o&&o.id===id&&(r.handle===null||o.handle===r.handle))return true;
   return null;
  }catch(_){return null;}
 }
 function cleanup(){
  const r=record;if(!r)return true;
  const t=time(),closing=r.closing;r.closing=true;
  // Confirmed absence is read-only and may retire immediately. Retain
  // uncertain ownership; native cleanup attempts are limited to 250ms.
  // An invalid clock cannot repeatedly authorize native cleanup writes.
  const e=exact(r);
  if(e===false){record=null;return true;}
  if(closing&&(t===null||r.retryAt!==null&&t<r.retryAt))return false;
  r.retryAt=t===null?null:t+250;
  if(e!==true)return false;
  try{r.object.setAlpha(0);}catch(_){}
  const hidden=exact(r);
  if(hidden===false){record=null;return true;}if(hidden!==true)return false;
  try{r.object.destroy();}catch(_){}
  if(exact(r)===false){record=null;return true;}return false;
 }
 function reject(code){report(code);failed=true;cleanup();}
 // The wrapper returns void. Native engine readback can lag; a negative read
 // in the same frame does not establish failure. All reads and writes concern
 // this exact owned object and the exact host-authorized actor.
 function validHandle(v){return Number.isSafeInteger(v)&&v>0;}
 function link(r,a){
  const o=r.object;
  if(exact(r)!==true||o.handle!==r.handle||!same(a,current()))return null;
  let direct=null,parent=null,wrapper=null;
  try{const n=mp.game.entity?.isAttachedToEntity?.(r.handle,a.handle);if(typeof n==='boolean')direct=n;}catch(_){}
  try{const n=mp.game.entity?.getAttachedTo?.(r.handle);if(Number.isSafeInteger(n)&&n>=0)parent=n;}catch(_){}
  try{const n=o.isAttachedTo(a.handle);if(typeof n==='boolean')wrapper=n;}catch(_){}
  if(exact(r)!==true||o.handle!==r.handle||!same(a,current()))return null;
  if(parent>0&&parent!==a.handle)return 'foreign';
  // During an engine transition the two documented exact getters may
  // disagree. Contradiction is UNKNOWN, never evidence of nonattachment.
  if(direct===false&&parent===a.handle||direct===true&&parent===0){report('prop-readback-conflict');return null;}
  if(direct===true&&parent!==0||parent===a.handle&&direct!==false)return true;
  if(parent===0){
   if(wrapper===true){report('prop-readback-conflict');return null;}
   return false; // confirmed no parent, eligible for the bounded fallback
  }
  // A negative target-specific read cannot exclude another parent.
  if(direct===false){if(wrapper===true)report('prop-readback-conflict');return null;}
  return wrapper===true?true:null;
 }
 function requestAttach(r,a,native){
  const o=r.object;
  if(exact(r)!==true||o.handle!==r.handle||!same(a,current())){reject('prop-actor-changed');return false;}
  let bone;
  try{bone=a.p.getBoneIndex(FIELD_BACKPACK.bone);}catch(_){reject('prop-bone-unavailable');return false;}
  if(!Number.isInteger(bone)||bone<0||!same(a,current())||exact(r)!==true||o.handle!==r.handle){reject('prop-bone-unavailable');return false;}
  report('prop-bone-ready');
  try{if(o.setCollision(false,false)===false){reject('prop-collision');return false;}}catch(_){reject('prop-collision');return false;}
  const args=[a.handle,bone,...FIELD_BACKPACK.offset,...FIELD_BACKPACK.rotation,false,false,false,true,2,true];
  if(exact(r)!==true||o.handle!==r.handle||!same(a,current())){reject('prop-actor-changed');return false;}
  if(native){
   const evidence=link(r,a);
   if(evidence==='foreign'){reject('prop-foreign-attachment');return false;}
   if(evidence!==false)return true; // Recheck immediately before the native write.
   report('prop-attach-native');
  }
  try{
   const output=native?mp.game.entity.attachToEntity(r.handle,...args):o.attachTo(...args);
   report(output===false?'prop-attach-rejected':'prop-attach-requested');
  }catch(_){report('prop-attach-exception');}
  return true; // Await exact readback even if the native wrapper throws.
 }
 function confirm(r,a,t){
  const attached=link(r,a);
  if(attached==='foreign'){reject('prop-foreign-attachment');return true;}
  if(attached!==true)return false;
  if(exact(r)!==true||r.object.handle!==r.handle||!same(a,current())){reject('prop-actor-changed');return true;}
  try{if(r.object.setAlpha(255)===false){reject('prop-reveal-failed');return true;}}
  catch(_){reject('prop-reveal-failed');return true;}
  if(exact(r)!==true||r.object.handle!==r.handle||!same(a,current())){reject('prop-actor-changed');return true;}
  if(link(r,a)!==true){reject('prop-reveal-readback');return true;}
  r.attached=true;r.nextCheck=t+250;report('prop-attached');return true;
 }
 function pulse(){
  if(!wanted&&!record)return;
  const t=time();if(t===null){wanted=false;cleanup();return;}
  if(record?.closing){cleanup();return;}
  if(!wanted){cleanup();return;}
  const a=current();
  if(!a){if(record){report('prop-actor-lost');wanted=false;cleanup();}else if(t>=deadline)reject('prop-actor-unready');return;}
  if(target&&!same(target,a)){report('prop-actor-changed');wanted=false;cleanup();return;}
  target=a;
  if(failed)return;
  if(!record){
   if(t>=deadline){reject('prop-timeout');return;}
   try{
    const spec=FIELD_BACKPACK,hash=unsigned(mp.game.joaat(spec.model)),stream=mp.game.streaming;
    if(hash!==spec.hash||stream.isModelValid(hash)!==true||stream.isModelInCdimage(hash)!==true){reject('prop-model-invalid');return;}
    if(!same(a,current())){reject('prop-actor-changed');return;}
    const v=a.position,o=mp.objects.new(hash,new mp.Vector3(v.x,v.y,v.z),{rotation:new mp.Vector3(0,0,0),alpha:0,dimension:a.dimension});
    const r=record={object:o,id:null,handle:null,handleSince:t,attachDeadline:t+2000,
            requested:false,fallback:false,fallbackAt:0,attached:false,nextCheck:0,closing:false,retryAt:null};
    const id=o?.id;
    if(Number.isSafeInteger(id)&&id>=0)r.id=id;
    const handle=o?.handle;
    if(validHandle(handle))r.handle=handle;
    if(exact(r)!==true||o.setCollision(false,false)===false){reject('prop-collision');return;}
    report('prop-created');
   }catch(_){reject('prop-create-failed');}
   return;
  }
  const r=record,o=r.object;
  try{
   if(exact(r)!==true){reject('prop-object-lost');return;}
   if(r.handle!==null&&o.handle!==r.handle){reject('prop-handle-changed');return;}
   if(r.attached){
    if(t<r.nextCheck)return;r.nextCheck=t+250;
    if(link(r,a)!==true)reject('prop-detached');
    return;
   }
   if(t>=r.attachDeadline){reject(r.handle===null?'prop-handle-timeout':'prop-attach-readback-timeout');return;}
   if(r.handle===null){
    if(!validHandle(o.handle))return;
    r.handle=o.handle;r.handleSince=t;
   }
   if(t-r.handleSince<200)return;
   if(!r.requested){
    r.requested=true;r.fallbackAt=t+400;
    if(typeof o.attachTo!=='function'&&typeof mp.game.entity?.attachToEntity==='function'){
     r.fallback=true;if(!requestAttach(r,a,true))return;
    }else if(!requestAttach(r,a,false))return;
   }
   if(confirm(r,a,t))return;
   report('prop-readback-wait');
   // One documented handle-level fallback, only after the wrapper's request
   // has had time to settle and exact readback still says not attached.
   if(!r.fallback&&t>=r.fallbackAt&&typeof mp.game.entity?.attachToEntity==='function'&&link(r,a)===false){
    r.fallback=true;if(!requestAttach(r,a,true))return;
    confirm(r,a,t);
   }
  }catch(_){reject('prop-stage-exception');}
 }
 function authorize(show){
  if(show!==true){wanted=false;target=null;failed=false;cleanup();return;}
  const t=time();if(t===null)return;
  const a=current();
  if(wanted&&record&&!record.closing&&same(target,a)){pulse();return;}
  if(record&&!cleanup())return;
  wanted=true;failed=false;target=null;deadline=t+2000;pulse();
 }
 return Object.freeze({authorize,pulse,isIdle:()=>!wanted&&!record});
};
