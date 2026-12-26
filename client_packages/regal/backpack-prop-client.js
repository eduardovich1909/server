'use strict';
const {FIELD_BACKPACK}=require('../../packages/rp/inventory/item-visuals');
const unsigned=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295?v>>>0:null;
const same=(a,b)=>a&&b&&a.p===b.p&&a.handle===b.handle&&a.model===b.model&&a.dimension===b.dimension;
module.exports.createBackpackProp=function createBackpackProp(mp,{now=Date.now,actor,report=()=>{}}={}){
 let wanted=false,target=null,record=null,deadline=0,failed=false,lastTime=-Infinity;
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastTime||t>Number.MAX_SAFE_INTEGER-2000)return null;lastTime=t;return t;}catch(_){return null;}}
 function current(){
  try{
   const a=actor(),p=a?.p,position=p?.position,dimension=p?.dimension;
   if(!a||mp.players.local!==p||!Number.isSafeInteger(dimension)||dimension<0||
     !position||![position.x,position.y,position.z].every(Number.isFinite))return null;
   const slot=p.getDrawableVariation(5);
   if(slot!==0)return null; // Never add a second backpack over an occupied/unknown slot.
   return {...a,dimension,position:{x:position.x,y:position.y,z:position.z}};
  }catch(_){return null;}
 }
 function exact(o){
  try{const exists=mp.objects.exists(o);return exists===false?false:exists===true&&mp.objects.at(o.id)===o?true:null;}catch(_){return null;}
 }
 function cleanup(){
  const r=record;if(!r)return true;r.closing=true;
  const e=exact(r.object);
  if(e===false){record=null;return true;}if(e!==true)return false;
  try{r.object.setAlpha(0);}catch(_){}
  try{r.object.destroy();}catch(_){}
  if(exact(r.object)===false){record=null;return true;}return false;
 }
 function reject(code){report(code);failed=true;cleanup();}
 function pulse(){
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
    record={object:o,attachAt:t+150,attachDeadline:t+1200,attached:false,closing:false};
    if(exact(o)!==true||o.setCollision(false,false)===false){reject('prop-collision');return;}
    report('prop-created');
   }catch(_){reject('prop-create-failed');}
   return;
  }
  const r=record,o=r.object;
  try{
   if(exact(o)!==true){reject('prop-object-lost');return;}
   if(r.attached){
    if(o.isAttachedTo(a.handle)!==true)reject('prop-detached');
    return;
   }
   if(t<r.attachAt)return;
   if(!Number.isInteger(o.handle)||o.handle<=0){if(t>=r.attachDeadline)reject('prop-handle-timeout');return;}
   const bone=a.p.getBoneIndex(FIELD_BACKPACK.bone);
   if(!Number.isInteger(bone)||bone<0||!same(a,current())){reject('prop-bone-unavailable');return;}
   if(o.setCollision(false,false)===false||
      o.attachTo(a.handle,bone,...FIELD_BACKPACK.offset,...FIELD_BACKPACK.rotation,false,false,false,true,2,true)===false||
      !same(a,current())||o.isAttachedTo(a.handle)!==true||o.setAlpha(255)===false){reject('prop-attach-failed');return;}
   r.attached=true;report('prop-attached');
  }catch(_){reject('prop-attach-failed');}
 }
 function authorize(show){
  if(show!==true){wanted=false;target=null;failed=false;cleanup();return;}
  const t=time();if(t===null)return;
  const a=current();
  if(wanted&&record&&!record.closing&&same(target,a)){pulse();return;}
  if(record&&!cleanup())return;
  wanted=true;failed=false;target=null;deadline=t+2000;pulse();
 }
 return Object.freeze({authorize,pulse});
};
