'use strict';
// RAGE documented idle-camera resets. Never force a view mode or disable script
// rendering: the player may intentionally choose first-person or another UI
// may own a camera. https://wiki.rage.mp/wiki/Cam%3A%3AinvalidateIdle
// https://wiki.rage.mp/wiki/Cam%3A%3AisCinematicIdleRendering
module.exports=function createIdleCameraGuard(mp,{active,now=Date.now}={}){
 let last=-Infinity;
 return function pulse(){
  try{
   if(typeof active!=='function'||active()!==true)return false;
   const t=now();if(!Number.isSafeInteger(t)||t<0)return false;
   if(t<last)last=-Infinity;
   if(t-last<1000)return false;last=t;
   const cam=mp.game?.cam;if(typeof cam?.invalidateIdle!=='function'||typeof cam.isGameplayRendering!=='function')return false;
   if(cam.isGameplayRendering()!==true&&!(typeof cam.isCinematicIdleRendering==='function'&&cam.isCinematicIdleRendering()===true))return false;
   cam.invalidateIdle();return true;
  }catch(_){return false;}
 };
};
