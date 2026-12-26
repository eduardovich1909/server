'use strict';
// Own exactly one camera. Never clear another script's camera, alter the player's position or send remote events.
module.exports=function makeCamera(mp){
 let cam=null,target=null,angle=0,zoom=45,area='body',reason=null;
 // https://wiki.rage.mp/wiki/Cam%3A%3AgetRendering and
 // https://wiki.rage.mp/wiki/Cam%3A%3AisRendering are exact ownership queries. Never
 // use gameplay rendering absence alone as proof that our camera owns it.
 function ownsRendering(native,handle){
  if(typeof native.getRendering==='function')return native.getRendering()===handle;
  return typeof native.isRendering==='function'&&native.isRendering(handle)===true;
 }
 function move(degrees,pct,focus=area){
  if(!cam || !Number.isInteger(degrees)||degrees<0||degrees>360||!Number.isInteger(pct)||pct<0||pct>100||!['head','body'].includes(focus))return false;
  const player=mp.players.local,subject=target||player,pos=subject.position;
  if(!pos||![pos.x,pos.y,pos.z].every(Number.isFinite))return false;
  angle=degrees;zoom=pct;area=focus;
  const heading=typeof subject.getHeading==='function' ? subject.getHeading() : 0;
  let joint;
  try {
   if(typeof subject.getBoneCoords==='function')joint=subject.getBoneCoords(area==='head'?31086:24818,0,0,0);
   else if(subject.handle && mp.game.ped && typeof mp.game.ped.getBoneCoords==='function')joint=mp.game.ped.getBoneCoords(subject.handle,area==='head'?31086:24818,0,0,0);
  } catch {}
  if(!joint||![joint.x,joint.y,joint.z].every(Number.isFinite)||Math.hypot(joint.x-pos.x,joint.y-pos.y,joint.z-pos.z)>1.8)
   joint={x:pos.x,y:pos.y,z:pos.z+(area==='head'?.71:.02)};
  const a=(degrees+(Number.isFinite(heading)?heading:0))*Math.PI/180;
  const distance=area==='head'?2.15-pct*.0145:3.85-pct*.023;
  cam.setCoord(joint.x-Math.sin(a)*distance,joint.y+Math.cos(a)*distance,joint.z+.05);
  cam.pointAtCoord(joint.x,joint.y,joint.z);return true;
 }
 function stop(){
  const old=cam;cam=null;target=null;if(!old)return;
  try{const native=mp.game.cam;
   if(Number.isSafeInteger(old.handle)&&old.handle>0&&ownsRendering(native,old.handle)){old.setActive(false);native.renderScriptCams(false,false,0,true,false);}
  }catch{}finally{try{old.destroy();}catch{}}
 }
 function start(entity){
  if(cam)return true;
  reason='camera-api';
  try{
   const native=mp.game?.cam;
   if(!native||typeof native.isGameplayRendering!=='function'||typeof native.renderScriptCams!=='function'||
    (typeof native.getRendering!=='function'&&typeof native.isRendering!=='function')||
    typeof mp.cameras?.new!=='function'||typeof mp.Vector3!=='function')return false;
   reason='camera-api';let gameplay=native.isGameplayRendering();
   // Only the engine's documented cinematic idle camera may be invalidated;
   // a foreign script camera remains untouched even when gameplay is false.
   if(gameplay===false&&typeof native.isCinematicIdleRendering==='function'&&native.isCinematicIdleRendering()===true&&typeof native.invalidateIdle==='function'){
    native.invalidateIdle();gameplay=native.isGameplayRendering();
   }
   if(gameplay!==true){if(gameplay===false)reason='camera-busy';return false;}
   reason='camera-position';target=entity||null;const pos=(target||mp.players.local).position;
   if(!pos||![pos.x,pos.y,pos.z].every(Number.isFinite))return false;
   reason='camera-create';
   cam=mp.cameras.new('default',new mp.Vector3(pos.x,pos.y,pos.z+1),new mp.Vector3(0,0,0),38);
   if(!cam||!Number.isSafeInteger(cam.handle)||cam.handle<=0)throw Error();
   reason='camera-position';if(!move(0,45,'body'))throw Error();
   reason='camera-activate';cam.setActive(true);
   reason='camera-render';native.renderScriptCams(true,false,0,true,false);
   reason=null;return true;
  }catch{stop();return false;}
 }
 function aim(entity){target=entity||null;return !!cam&&move(angle,zoom);}
 return {start,move,stop,aim,failureReason:()=>reason};
};
