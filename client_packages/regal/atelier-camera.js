'use strict';
// Own exactly one camera. Never clear another script's camera, alter the player's position or send remote events.
module.exports=function makeCamera(mp){
 let cam=null,target=null,angle=0,zoom=45;
 function move(degrees,pct){
  if(!cam || !Number.isInteger(degrees)||degrees<0||degrees>360||!Number.isInteger(pct)||pct<0||pct>100)return false;
  const player=mp.players.local,pos=(target&&target.position)||player.position;
  if(!pos||![pos.x,pos.y,pos.z].every(Number.isFinite))return false;
  angle=degrees;zoom=pct;
  const head=target&&typeof target.getHeading==='function' ? target.getHeading() : (typeof player.getHeading==='function'?player.getHeading():0);
  const a=(degrees+head)*Math.PI/180,dist=2.65-pct*.0195,z=pos.z+.08+pct*.006;
  cam.setCoord(pos.x-Math.sin(a)*dist,pos.y+Math.cos(a)*dist,z+.05);cam.pointAtCoord(pos.x,pos.y,z);return true;
 }
 function stop(){
  const old=cam;cam=null;target=null;if(!old)return;
  try{const native=mp.game.cam;
   if(native.getRendering()===old.handle){old.setActive(false);native.renderScriptCams(false,false,0,true,false);}
  }catch{}finally{try{old.destroy();}catch{}}
 }
 function start(entity){
  if(cam)return true;try{
   const native=mp.game.cam;
   if(typeof native.getRendering!=='function'||!native.isGameplayRendering())return false;
   target=entity||null;const pos=(target||mp.players.local).position;
   cam=mp.cameras.new('default',new mp.Vector3(pos.x,pos.y,pos.z+1),new mp.Vector3(0,0,0),38);
   if(!move(0,45))throw Error();
   cam.setActive(true);native.renderScriptCams(true,false,0,true,false);return true;
  }catch{stop();return false;}
 }
 function aim(entity){target=entity||null;if(cam)move(angle,zoom);}
 return {start,move,stop,aim};
};
