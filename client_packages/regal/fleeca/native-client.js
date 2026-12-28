'use strict';
// Uninstalled read-only native CEF owner. Trusted external transport must
// correlate admission nonce and actual browser/lease; no raw global events.
const {isLocalPlayerAlive}=require('../phone/native-client.js');
const UI='regal:fleecaUI:',MENU='fleeca',URL='http://package/regal/fleeca/index.html';
const WAIT=15000,NATIVE_WAIT=2000,READ_INTERVAL=1000,MAX_NONCES=4096,installed=new WeakSet();
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&v.length===32&&!/[^a-f0-9]/.test(v);
const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&!/[\r\n]/.test(v)&&BigInt(v)<=9007199254740991n;
function parse(raw){
 if(typeof raw!=='string'||raw.length>8192)return null;
 try{
  const v=JSON.parse(raw);
  if(!object(v)||!Number.isSafeInteger(v.revision)||v.revision<1||v.payable!==false||!['unavailable','atm','unknown','receipt'].includes(v.kind))return null;
  const base=['kind','balance','payable','revision'];
  const shape=extra=>Object.keys(v).every(k=>base.includes(k)||extra.includes(k))&&base.every(k=>Object.prototype.hasOwnProperty.call(v,k));
  if(v.kind==='unavailable')return shape([])&&(v.balance===null||money(v.balance))?v:null;
  if(v.balance!==null)return null;
  if(v.kind==='atm')return shape([])?v:null;
  const cash=['deposit','withdraw'].includes(v.operation);
  if(v.kind==='unknown')return shape(['canRecover','operation'])&&
   (v.canRecover===undefined||v.canRecover===true)&&(v.operation===undefined||cash&&v.canRecover===true)?v:null;
  if(!shape(['operation','amount','fee','total','account','recipient'])||!money(v.amount)||v.amount==='0'||!money(v.fee)||!money(v.total)||!money(v.account)||
   BigInt(v.amount)+BigInt(v.fee)!==BigInt(v.total))return null;
  return (cash?v.fee==='0'&&v.recipient===undefined:(v.operation===undefined||v.operation==='transfer')&&typeof v.recipient==='string'&&v.recipient.length>0&&v.recipient.length<=128)?v:null;
 }catch(_){return null;}
}
function createFleecaClientOwner(mp,o={}){
 const {clientUiAccepted,focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,getAvailability,nextNonce,requestAdmission,
  forwardReady,forwardCommand,onRetire,now=Date.now}=o;
 if(clientUiAccepted!==true||!object(mp)||installed.has(mp)||typeof mp.browsers?.new!=='function'||
  typeof mp.gui?.cursor?.show!=='function'||typeof mp.game?.ui?.isPauseMenuActive!=='function'||
  [focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,getAvailability,nextNonce,requestAdmission,forwardReady,forwardCommand,onRetire,now].some(f=>typeof f!=='function'))
  throw TypeError('Missing accepted private Fleeca client owner contract');
 let active=null,disposed=false,last=-1;
 const used=new Set();
 installed.add(mp);
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-WAIT)return null;last=t;return t;}catch(_){return null;}}
 function selected(){
  try{
   const player=mp.players.local,selection=getSelectedGeneration();
   if(!object(player)||!object(selection)||!isLocalPlayerAlive(player)||player.vehicle||player.isTypingInTextChat!==false||mp.game.ui.isPauseMenuActive()!==false)return null;
   const availability=getAvailability(player,selection);
   return object(availability)&&mp.players.local===player&&getSelectedGeneration()===selection?{player,selection,availability}:null;
  }catch(_){return null;}
 }
 function scope(a){
  if(disposed||active!==a)return false;
  try{const s=selected();return !!s&&s.player===a.player&&s.selection===a.selection&&s.availability===a.availability&&ownsFocus()===true&&isMenuOpen()===true&&active===a;}catch(_){return false;}
 }
 function native(a){
  try{return object(a.browser)&&a.browser.inputEnabled===true&&a.browser.mouseInputEnabled===true&&a.browser.active!==false&&a.cursor&&mp.gui.cursor.visible===true;}catch(_){return false;}
 }
 function retire(a){
  if(!a||active!==a)return false;
  active=null;let sole=false;try{sole=ownsFocus()===true;}catch(_){}
  try{if(a.browser){if(a.generation)try{a.browser.call(UI+'invalidate',a.generation);}catch(_){}a.browser.destroy();}}catch(_){}
  try{if(a.cursor&&sole&&ownsFocus()===true)mp.gui.cursor.show(false,false);}catch(_){}
  try{if(a.claimed)focusMenu(MENU,false);}catch(_){}
  try{onRetire(a.nonce,a.generation,a.lease,a.browser);}catch(_){}
  return true;
 }
 function progress(a){
  const t=time();
  if(!scope(a)||t===null||!a.view&&t>=a.deadline||a.pending&&t-a.pending.at>=WAIT){retire(a);return false;}
  if(!a.browser)return true;
  const ok=native(a);
  if(a.nativeConfirmed&&!ok||!a.nativeConfirmed&&t>=a.nativeDeadline){retire(a);return false;}
  if(!ok)return true;
  a.nativeConfirmed=true;
  if(a.domSeen&&!a.bound){
   a.bound=true;
   try{a.browser.call(UI+'bind',a.generation);}catch(_){retire(a);return false;}
  }
  return active===a;
 }
 function interaction(){
  if(disposed||active)return null;
  try{if(isMenuOpen()!==false||mp.gui.cursor.visible!==false)return null;return selected()?.availability||null;}catch(_){return null;}
 }
 function interact(expected,...extra){
  if(extra.length||!object(expected)||interaction()!==expected||used.size>=MAX_NONCES)return null;
  const s=selected(),t=time();if(!s||s.availability!==expected||t===null)return null;
  let nonce;try{nonce=nextNonce();}catch(_){return null;}
  if(!token(nonce)||used.has(nonce))return null;used.add(nonce);
  const a={...s,nonce,lease:Object.freeze({}),generation:null,browser:null,claimed:true,cursor:false,deadline:t+WAIT,
   domSeen:false,bound:false,nativeConfirmed:false,ready:false,view:null,lastStateAt:null,pending:null};active=a;
  try{
   focusMenu(MENU,true);if(!scope(a)||requestAdmission(nonce)!==true||active!==a){retire(a);return null;}
   return Object.freeze({nonce,lease:a.lease});
  }catch(_){retire(a);return null;}
 }
 function admit(nonce,generation,...extra){
  const a=active;
  if(extra.length||!a||a.nonce!==nonce||!token(generation)||a.generation!==null||!progress(a))return null;
  const t=time();if(t===null){retire(a);return null;}
  try{
   if(mp.gui.cursor.visible!==false){retire(a);return null;}
   a.generation=generation;a.nativeDeadline=t+NATIVE_WAIT;
   a.browser=mp.browsers.new(URL);
   if(!object(a.browser)||typeof a.browser.call!=='function'||typeof a.browser.destroy!=='function')throw Error('Browser unavailable');
   a.browser.inputEnabled=true;a.browser.mouseInputEnabled=true;
   if(!scope(a)||mp.gui.cursor.visible!==false)throw Error('Focus unavailable');
   a.cursor=true;mp.gui.cursor.show(true,true);
   if(!progress(a))return null;
   return Object.freeze({lease:a.lease,browser:a.browser});
  }catch(_){retire(a);return null;}
 }
 function refuse(nonce,...extra){const a=active;return !extra.length&&!!a&&a.nonce===nonce&&a.generation===null&&retire(a);}
 function exact(lease,browser){const a=active;return a&&a.lease===lease&&a.browser===browser&&object(browser)?a:null;}
 function browserDomReady(b,...extra){const a=active;if(extra.length||!a||a.browser!==b||!object(b)||a.domSeen)return false;a.domSeen=true;return progress(a);}
 function browserLoadingFailed(b,...extra){const a=active;return !extra.length&&!!a&&object(b)&&a.browser===b&&retire(a);}
 function ready(lease,b,g,...extra){
  const a=exact(lease,b);if(extra.length||!a||g!==a.generation||!a.bound||a.ready||!progress(a)||!native(a))return false;
  a.ready=true;
  try{if(forwardReady(a.nonce,g)!==true){retire(a);return false;}return active===a;}catch(_){retire(a);return false;}
 }
 function deliver(lease,b,event,g,...args){
  const a=exact(lease,b);if(!a||g!==a.generation)return false;
  if(event===UI+'invalidate')return args.length===0&&retire(a);
  if(event!==UI+'state'||args.length!==1||!a.ready||!progress(a))return false;
  const v=parse(args[0]);
  if(!v){retire(a);return false;}
  const revision=a.view?.revision||0;
  if(v.revision<=revision)return false;
  if(v.revision!==revision+1){retire(a);return false;}
  const t=time();if(t===null||active!==a){retire(a);return false;}
  a.view=v;a.lastStateAt=t;a.pending=null;
  try{b.call(event,g,args[0]);return progress(a);}catch(_){retire(a);return false;}
 }
 // The server drops read commands arriving less than 1000 ms after its
 // previous accepted read. Schedule from the last observed reply, not the
 // previous request; a fast CEF click must not strand its disabled button.
 function dispatchRead(a){
  const p=a.pending;if(!p||p.sent||!progress(a))return active===a;
  const t=time();
  // Recheck the native browser/selection/focus after the last clock callback.
  // Pin the original pending object, revision and lease after all callbacks.
  if(t===null||t-p.at>=WAIT||!native(a)||!scope(a)){retire(a);return false;}
  if(active!==a||a.pending!==p||p.sent||a.view?.revision!==p.revision)return active===a;
  if(t-a.lastStateAt<READ_INTERVAL)return true;
  p.sent=true;p.at=t;
  try{if(forwardCommand(a.nonce,a.generation,p.action,p.revision)!==true){retire(a);return false;}return progress(a);}
  catch(_){retire(a);return false;}
 }
 function command(lease,b,g,action,revision,...extra){
  const a=exact(lease,b);if(extra.length||!a||g!==a.generation||!a.ready||!progress(a)||revision!==(a.view?.revision||0))return false;
  if(action==='close'){
   try{const sent=forwardCommand(a.nonce,g,action,revision)===true;retire(a);return sent;}
   catch(_){retire(a);return false;}
  }
  if(!a.view||a.pending||!(action==='recover'&&a.view.kind==='unknown'&&a.view.canRecover===true||action==='refresh'&&a.view.kind==='receipt'))return false;
  const t=time();if(t===null||active!==a||a.view.revision!==revision||a.pending){retire(a);return false;}
  a.pending={action,revision,at:t,sent:false};return dispatchRead(a);
 }
 function pulse(){const a=active;return !!a&&progress(a)&&dispatchRead(a);}
 function close(lease,b,...extra){const a=exact(lease,b);return !extra.length&&!!a&&retire(a);}
 function dispose(){if(disposed)return false;disposed=true;retire(active);installed.delete(mp);return true;}
 return Object.freeze({interaction,interact,admit,refuse,browserDomReady,browserLoadingFailed,ready,deliver,command,pulse,close,dispose});
}
module.exports={createFleecaClientOwner};
