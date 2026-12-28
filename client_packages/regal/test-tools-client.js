'use strict';
// Server-granted movement for the single operator test account. F4 uses the
// native map waypoint, F8 camera-relative flight. A failed ground probe never
// fabricates altitude; server owns all player position mutations.
const {isLocalPlayerAlive}=require('./phone/native-client');
const NS='regal:testTools:';
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
module.exports=function install(mp,{isMenuOpen=()=>false,now=Date.now}={}){
 let available=false,state=null,focus=false,frozen=false,last=-Infinity;
 function player(){return mp.players?.local;}
 function free(){try{const p=player(),typing=p?.isTypingInTextChat;return isLocalPlayerAlive(p)&&!p.vehicle&&!isMenuOpen()&&!mp.gui?.cursor?.visible&&(typeof typing==='function'?typing.call(p):typing)!==true&&mp.gui?.chat?.active!==true&&!mp.game?.ui?.isPauseMenuActive?.()&&!mp.game?.ui?.isTextChatActive?.();}catch(_){return false;}}
 function notice(s){try{mp.gui?.chat?.push?.(s);}catch(_){}}
 function send(name,...args){try{mp.events.callRemote(NS+name,...args);return true;}catch(_){return false;}}
 function cleanup(){if(focus){try{mp.game.streaming.newLoadSceneStop();}catch(_){}try{mp.game.streaming.clearFocus();}catch(_){}focus=false;}if(frozen){try{player()?.freezePosition(false);}catch(_){}frozen=false;}state=null;}
 function abort(){const old=state;if(old)send('cancel',old.token);cleanup();}
 function freeze(){try{const p=player();if(typeof p?.freezePosition!=='function')return false;p.freezePosition(true);frozen=true;return true;}catch(_){return false;}}
 function reset(){abort();available=false;}
 function waypoint(){
  try{const u=mp.game.ui;if(u.isWaypointActive()!==true)return null;const sprite=u.getWaypointBlipEnumId(),id=u.getFirstBlipInfoId(sprite),p=u.getBlipInfoIdCoord(id);
   return Number.isInteger(sprite)&&sprite>0&&Number.isInteger(id)&&id>0&&finite(p?.x)&&finite(p?.y)&&u.isWaypointActive()===true&&u.getFirstBlipInfoId(sprite)===id?p:null;
  }catch(_){return null;}
 }
 mp.events.add(NS+'available',(...a)=>{if(!a.length)available=true;});
 mp.events.add(NS+'notice',s=>{if(available&&typeof s==='string'&&s.length<150)notice(s);});
 mp.events.add(NS+'flight',v=>{
  if(!available||!token(v)||!free()||state){if(token(v))send('cancel',v);return;}
  if(!freeze()){send('cancel',v);return;}
  state={kind:'flight',token:v,last:now()};notice('Полёт включён: WASD, пробел / Ctrl, Shift. F8 — посадка.');
 });
 mp.events.add(NS+'probe',(v,x,y)=>{
  if(!available||!token(v)||!finite(x)||!finite(y)||!free()||state&&state.token!==v){if(token(v))send('cancel',v);return;}
  if(!frozen&&!freeze()){send('cancel',v);return;}
  const s=mp.game.streaming,g=mp.game.gameplay;
  if(!['setFocusPosAndVel','newLoadSceneStartSphere','isNewLoadSceneLoaded','newLoadSceneStop','clearFocus','requestCollisionAtCoord'].every(k=>typeof s?.[k]==='function')||typeof g?.getGroundZFor3dCoord!=='function'){send('cancel',v);cleanup();return;}
  state={kind:'probe',token:v,x,y,until:now()+6000,sent:false};
  try{focus=true;s.setFocusPosAndVel(x,y,100,0,0,0);s.newLoadSceneStartSphere(x,y,100,100,0);s.requestCollisionAtCoord(x,y,100);}catch(_){abort();}
 });
 mp.events.add(NS+'stop',v=>{if(state?.token===v)cleanup();});
 for(const n of ['regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(n,reset);
 mp.events.add('playerDeath',p=>{if(!p||p===player())reset();});
 mp.events.add('playerSpawn',p=>{if(!p||p===player())cleanup();});
 if(typeof mp.keys?.bind==='function'){
  mp.keys.bind(0x73,false,()=>{if(!available||state||!free()||now()-last<1000)return;const w=waypoint();if(!w){notice('Сначала поставьте метку на карте.');return;}last=now();send('teleport',w.x,w.y);});
  mp.keys.bind(0x77,false,()=>{if(!available||!free()||state&&state.kind!=='flight'||now()-last<1000)return;last=now();send('flight');});
 }
 mp.events.add('render',()=>{
  const a=state;if(!a)return;
  if(!free()){abort();return;}
  const t=now();
  if(a.kind==='probe'){
   if(t>a.until){abort();notice('Поверхность не найдена.');return;}
   if(a.sent)return;
   try{const s=mp.game.streaming,g=mp.game.gameplay;s.requestCollisionAtCoord(a.x,a.y,100);if(s.isNewLoadSceneLoaded()!==true)return;const raw=g.getGroundZFor3dCoord(a.x,a.y,1000,false,false);const z=Array.isArray(raw)&&raw[0]===true?raw[1]:raw;
    if(finite(z)&&z!==0&&z>=-100&&z<=1500){a.sent=true;send('ground',a.token,z);}
   }catch(_){abort();}return;
  }
  if(a.kind!=='flight'||t-a.last<100)return;
  if(typeof mp.keys?.isDown!=='function'||typeof mp.game?.cam?.getGameplayCamRot!=='function'){abort();return;}
  try{
   a.last=t;const down=k=>mp.keys.isDown(k)===true,rot=mp.game.cam.getGameplayCamRot(0);if(!finite(rot?.x)||!finite(rot?.z)){abort();return;}
   const yaw=rot.z*Math.PI/180,pitch=rot.x*Math.PI/180,f=(down(0x57)?1:0)-(down(0x53)?1:0),side=(down(0x44)?1:0)-(down(0x41)?1:0),up=(down(0x20)?1:0)-(down(0x11)?1:0);
   let x=-Math.sin(yaw)*Math.cos(pitch)*f+Math.cos(yaw)*side,y=Math.cos(yaw)*Math.cos(pitch)*f+Math.sin(yaw)*side,z=Math.sin(pitch)*f+up;
   const n=Math.max(1,Math.hypot(x,y,z));x/=n;y/=n;z/=n;send('move',a.token,x,y,z,down(0x10));
  }catch(_){abort();}
 });
 return ()=>!!state;
};
