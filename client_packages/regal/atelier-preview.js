'use strict';
// Local preview on a disposable freemode ped only. Never change the networked player or persist a draft.
module.exports=function makePreview(mp,camera,notify) {
 let ped=null,catalog=null,look=null,live=false,refresh=null;
 function stop(){if(refresh!==null)clearTimeout(refresh);refresh=null;const prev=ped;ped=null;live=false;look=null;catalog=null;camera.stop();if(prev){try{prev.destroy();}catch{}}}
 function paint(){
  if(!ped||!ped.handle||!catalog||!look)return false;
  try{
   const a=look.advanced,c=catalog,fac=c.faces[look.face],hair=c.hairs[look.hair],tone=c.tones[look.tone],kit=c.kits[look.kit];
   if(!fac || !Array.isArray(kit)||!Number.isInteger(hair)||!Number.isInteger(tone))return false;
   if(a && (!Number.isInteger(a.father)||a.father<0||a.father>20||!Number.isInteger(a.mother)||a.mother<21||a.mother>41||
     ![a.shape,a.skin].every(x=>Number.isInteger(x)&&x>=0&&x<=100)||!Array.isArray(a.features)||a.features.length!==20||!a.features.every(x=>Number.isInteger(x)&&x>=-100&&x<=100)))return false;
   const n=mp.game.ped,h=ped.handle,[f,m,shape,skin]=a?[a.father,a.mother,a.shape/100,a.skin/100]:fac;
   if(!live && typeof ped.freezePosition==='function')ped.freezePosition(true);
   n.setHeadBlendData(h,f,m,0,f,m,0,shape,skin,0,false);
   const v=a?a.features:Array(20).fill(0);v.forEach((value,i)=>n.setFaceFeature(h,i,value/100));
   n.setComponentVariation(h,2,hair,0,0);n.setHairColor(h,tone,tone);kit.forEach(pair=>n.setComponentVariation(h,pair[0],pair[1],0,0));
   if(!live){if(camera.aim(ped)===false){stop();notify(false,false,'camera-aim');return false;}live=true;notify(true,true);}
   return true;
  }catch{stop();notify(false,false,'ped-paint');return false;}
 }
 function start(source,initial){
  stop();if(!camera.start()){notify(false,false,camera.failureReason?.()||'camera-api');return;}
  notify(true,false,'ped-stream'); catalog=source;look=initial;
  try{const p=mp.players.local,pos=p.position,heading=p.getHeading();
   ped=mp.peds.new(mp.game.joaat('mp_m_freemode_01'),new mp.Vector3(pos.x+2.25,pos.y,pos.z),heading,p.dimension);
   paint();
  }catch{ped=null;notify(true,false,'ped-create');}
 }
 function update(value){
  if(!value||typeof value!=='object')return;look=value;
  if(!ped||refresh!==null)return;
  refresh=setTimeout(()=>{refresh=null;paint();},75);
 }
 function streamed(entity){if(entity===ped)paint();}
 return {start,stop,update,streamed};
};
