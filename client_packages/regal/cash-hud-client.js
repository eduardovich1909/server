'use strict';
// RAGE client Entity::getHealth / Player::isDead, not the server-only
// Player::health property. Keep unknown native evidence fail-closed.
function nativeGate(mp){
 let p;
 try{p=mp.players.local;}catch(_){return 'native-player-unavailable';}
 if(!p)return 'native-player-unavailable';
 try{
  const health=p.getHealth(),dead=p.isDead();
  if(!Number.isFinite(health)||typeof dead!=='boolean')return 'native-health-unavailable';
  if(health<=0||dead)return 'native-dead';
 }catch(_){return 'native-health-unavailable';}
 try{const cursor=mp.gui.cursor.visible;if(cursor!==false)return cursor===true?'native-cursor':'native-cursor-unavailable';}
 catch(_){return 'native-cursor-unavailable';}
 try{const paused=mp.game.ui.isPauseMenuActive();if(paused!==false)return paused===true?'native-pause':'native-pause-unavailable';}
 catch(_){return 'native-pause-unavailable';}
 return 'ready';
}
const reasons=new Set(['hud-unavailable','native-player-unavailable','native-health-unavailable','native-dead',
 'native-cursor','native-cursor-unavailable','native-pause','native-pause-unavailable','capability-disabled',
 'capability-selected','request-sent','confirmed','server-unavailable','invalid-result','transport-unavailable','timeout','retry-cooldown']);
// Passive native snapshot. No CEF input or authority over money.
module.exports=function installCashHud(mp,{now=Date.now,available=()=>false}={}){
 const NS='regal:cash:',INTERVAL=6000,WAIT=8000,TTL=12000,MAX_FAILURES=3,RECOVERY_INTERVAL=60000;
 const character=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&Number(v)<=2147483647;
 const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number(v)<=9007199254740991;
 const parse=(v,max)=>{try{return typeof v==='string'&&v.length<=max?JSON.parse(v):null;}catch(_){return null;}};
 const nonce=Math.random().toString(36).slice(2,12);
 let selected=null,seq=0,pending=null,value=null,failures=0,nextAt=-Infinity,lastSent=-Infinity;
 const reported=new Set();
 function report(reason){
  if(!reasons.has(reason)||reported.has(reason))return;
  reported.add(reason);
  // F11 local console, no save flag, IDs, amounts, DTOs or raw errors.
  try{mp.console?.logInfo('[Regal cash HUD] '+reason,false,false);}catch(_){}
 }
 function visible(){
  let status;try{status=available();}catch(_){}
  if(status===true||status==='ready')return true;
  report(reasons.has(status)?status:'hud-unavailable');return false;
 }
 function suspend(){pending=null;value=null;}
 function reset(){suspend();selected=null;failures=0;nextAt=-Infinity;}
 function failed(reason){
  suspend();report(reason);failures=Math.min(MAX_FAILURES,failures+1);
  if(failures>=MAX_FAILURES){nextAt=now()+RECOVERY_INTERVAL;report('retry-cooldown');}
  else nextAt=now()+INTERVAL*2**failures;
 }
 function sample(){
  if(!selected||!visible()){suspend();return undefined;}
  const t=now();
  if(value&&t>=value.until)value=null;
  if(pending&&t>=pending.at+WAIT)failed('timeout');
  if(!pending&&t>=nextAt&&t-lastSent>=INTERVAL){
   const key='cash_'+nonce+'_'+t.toString(36)+'_'+(++seq).toString(36);
   const request={key,at:t,selected};pending=request;lastSent=t;
   try{mp.events.callRemote(NS+'request',key);report('request-sent');}catch(_){if(pending===request)failed('transport-unavailable');}
  }
  return value?.amount;
 }
 mp.events.add('regal:characters:state',raw=>{
  const d=parse(raw,8192);if(d?.status!=='selected')return;
  if(!character(d.characterId)||d.cashHud!==true){reset();report('capability-disabled');return;}
  if(selected!==d.characterId){reset();selected=d.characterId;report('capability-selected');}
 });
 for(const event of ['regal:auth:open','regal:characters:open'])mp.events.add(event,reset);
 mp.events.add('playerDeath',suspend);
 mp.events.add(NS+'result',(...args)=>{
  const [key,raw]=args,r=pending;
  if(!r||key!==r.key||r.selected!==selected)return;
  if(!visible()){suspend();return;}
  if(now()>=r.at+WAIT){failed('timeout');return;}
  const d=args.length===2?parse(raw,128):null;
  if(!d||d.kind!=='balance'||!amount(d.amount)||Object.keys(d).length!==2){
   failed(d?.kind==='unavailable'&&Object.keys(d).length===1?'server-unavailable':'invalid-result');return;
  }
  pending=null;failures=0;nextAt=-Infinity;value={amount:d.amount,until:r.at+TTL};report('confirmed');
 });
 return {sample,suspend};
};
module.exports.nativeGate=nativeGate;
