'use strict';
// Real Arrow Up entry for the explicitly installed private read-only server.
// The global CEF action event is ONLY a local, untrusted navigation request.
// Never pass it to the provenance-requiring native owner's command() or to
// the trusted phone mutation/presentation lifecycle.
const {createPhoneClientOwner,isLocalPlayerAlive}=require('./native-client');
const {parse,token}=require('./state-wire');
const {readWorld}=require('../hud-telemetry');
const {createSettingsBinding}=require('./settings-binding');
const {createBrightnessPreference}=require('./settings-contract');
const {createQaSettingsInput}=require('./settings-qa-input');
const NS='regal:phonePreview:',UI='regal:phoneUI:',LIFE=60000,WAIT=8000;
module.exports=function install(mp,{focusMenu,isMenuOpen,ownsFocus,settingsQaAccepted=false,nativeConfirm,now=Date.now}={}){
 if(!mp?.players||[mp.keys?.bind,mp.events?.add,mp.events?.callRemote,mp.browsers?.new,mp.gui?.cursor?.show,mp.game?.ui?.isPauseMenuActive,focusMenu,isMenuOpen,ownsFocus,now].some(f=>typeof f!=='function'))return null;
 const qaInput=()=>{try{return settingsQaAccepted===true&&typeof nativeConfirm?.arm==='function'&&typeof mp.storage?.flush==='function'&&!!mp.storage.data;}catch(_){return false;}};
 let request=null,active=null,counter=0,owner,profile=false,probed=false,observedDown=false,pressedWhileBlocked=false,pressIntent=null,pressEpoch=null,inputEpoch=0,polledRelease=false,lastKey=-Infinity;
 const messages=Object.freeze({cursor:'Курсор занят. Закройте другой интерфейс и нажмите ↑.',health:'Не подтверждён живой локальный персонаж.',pool:'Сервер не подтвердил подключённого игрока.',selection:'Сначала выберите персонажа.',serverHealth:'Сервер не подтвердил состояние персонажа.',unavailable:'Сервер не смог открыть телефон.',timeout:'Нет ответа от сервера телефона. Повторите ↑.',browser:'Не удалось открыть экран телефона (браузер или фокус).',load:'Экран телефона не загрузился. Повторите ↑.', 'browser-create':'Не удалось создать браузер телефона.', 'native-timeout':'Истекло время подтверждения готовности телефона.', 'native-input':'Браузер телефона не подтвердил ввод (inputEnabled).', 'native-mouse':'Браузер телефона не подтвердил мышь (mouseInputEnabled).', 'native-inactive':'Браузер телефона не активен (active).', 'native-cursor':'Телефон не подтвердил видимость курсора.', 'native-getter':'Не удалось прочитать состояние нативного интерфейса телефона.', 'native-lost':'Телефон потерял готовность браузера или курсора.', 'focus':'Телефон потерял фокус или активного персонажа.', 'dom-timeout':'Экран телефона не подтвердил загрузку.', 'dom-load':'Ошибка загрузки экрана телефона.', 'dom-bind':'Экран телефона не подтвердил привязку.'});
 const reported=new Map();
 const clock=()=>{const t=now();return Number.isSafeInteger(t)&&t>=0?t:null;};
 const alive=()=>{try{return isLocalPlayerAlive(mp.players.local)&&mp.game.ui.isPauseMenuActive()===false;}catch(_){return false;}};
 const blocked=()=>{try{if(isMenuOpen()!==false||mp.game.ui.isPauseMenuActive()!==false)return 'modal';if(mp.gui.cursor.visible!==false)return 'cursor';if(!isLocalPlayerAlive(mp.players.local))return 'health';return null;}catch(_){return 'health';}};
 function report(code){const t=clock(),last=reported.get(code);if(!profile||!Object.prototype.hasOwnProperty.call(messages,code)||t===null||last!==undefined&&t-last<8000)return;reported.set(code,t);try{mp.gui.chat?.push?.('Regal: '+messages[code]);}catch(_){} }
 const valid=a=>{const t=clock();return !!a&&active===a&&t!==null&&t>=a.at&&t-a.at<LIFE&&alive()&&mp.players.local===a.player&&active===a;};
 const close=()=>{inputEpoch++;request=null;const a=active;if(!a)return;active=null;a.settings?.dispose();if(a.opened)owner.close(a.opened.lease,a.opened.endpoint);};
 const show=(a,s)=>{
  if(!valid(a)||!a.opened)return false;
  const frame={...s,seq:a.seq+1};
  if(!parse(JSON.stringify(frame))||!owner.deliver(a.opened.lease,a.opened.endpoint,UI+'state',a.g,JSON.stringify(frame))){close();return false;}
  a.seq=frame.seq;a.state=frame;return true;
 };
 function refreshWorld(a){
  const t=clock();if(!valid(a)||!a.opened||t===null||t<a.nextWorld||!a.state)return;
  a.nextWorld=t+1000;const sample=readWorld(mp.game),raw=JSON.stringify(sample);
  if(raw==='{}'&&!a.worldSent)return;
  if(owner.deliver(a.opened.lease,a.opened.endpoint,UI+'world',a.g,raw))a.worldSent=raw!=='{}';
 }
 owner=createPhoneClientOwner(mp,{clientUiAccepted:true,settingsAccepted:qaInput(),focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration:()=>active?.selection,canUsePhone:()=>valid(active),now,
  onReady:(lease,b)=>{const a=active;if(!a||a.opened?.lease!==lease||a.opened.endpoint!==b)return false;
   if(!owner.deliver(lease,b,UI+'bind',a.g))return false;
   // Apply a freshly observed device-local preference on a new accepted
   // QA handset. No writes, no durable save claim, no ordinary profile read.
   let lock={kind:'lock'};
   if(a.qaSettings){
    const current=()=>valid(a)&&a.qaSettings&&qaInput()&&owner.isReady(lease,b)&&active===a;
    try{
     const observed=createBrightnessPreference(mp.storage,current).read();
     if(observed.status==='known'&&current())lock={kind:'lock',appearanceBrightness:observed.brightness};
    }catch(_){}
   }
   if(active!==a)return false;
   const ok=show(a,lock);if(ok)refreshWorld(a);return ok;},
  // Untrusted global CEF cannot invoke this provenance-bearing callback.
  forwardCommand:()=>false,onRetire:(lease,b,reason)=>{const a=active;if(a?.opened?.lease===lease&&a.opened.endpoint===b){active.settings?.dispose();active=null;inputEpoch++;if(reason)report(reason);}else if(a&&!a.opened&&reason)a.openFailure=reason;}
 });
 function toggle(){
  // Up toggles the pending open as well as the visible handset. Retire
  // its correlation before a delayed server acknowledgement can seize focus.
  if(active||request){close();return;}
  const t=clock(),reason=blocked();if(t===null)return;
  if(reason){if(reason!=='modal')report(reason);return;}
  const id=t.toString(36)+(++counter).toString(36);request={id,at:t,player:mp.players.local};
  try{mp.events.callRemote(NS+'open',id);}catch(_){request=null;report('unavailable');}
 }
 // Official physical key state fallback (some host/game keyup callbacks may
 // not arrive). One observed release, coalesced with the native bind, never
 // steals a cursor or opens from a press captured inside another modal.
 function keyup(fromPoll=false){
  if(!fromPoll&&polledRelease&&!observedDown){polledRelease=false;return;}
  if(fromPoll)polledRelease=true;
  const t=clock(),blockedPress=observedDown&&pressedWhileBlocked;
  // A held key belongs to the original open/close intention. An Esc,
  // native retirement or replacement before release cannot reverse it
  // into an unexpected new open/close.
  const stalePress=observedDown&&(pressEpoch!==inputEpoch||pressIntent!==(active?.intention||request));
  observedDown=false;pressedWhileBlocked=false;pressIntent=null;pressEpoch=null;
  if(t===null||t-lastKey<250)return;lastKey=t;
  if(stalePress)return;
  if(blockedPress&&!active){const reason=blocked();if(reason&&reason!=='modal')report(reason);return;}
  toggle();
 }
 function sampleKey(){
  if(typeof mp.keys.isDown!=='function')return;
  try{const down=mp.keys.isDown(0x26);if(down===true&&!observedDown){observedDown=true;polledRelease=false;pressIntent=active?.intention||request;pressEpoch=inputEpoch;pressedWhileBlocked=!active&&!!blocked();}
   else if(down===false&&observedDown)keyup(true);
  }catch(_){observedDown=false;pressedWhileBlocked=false;pressIntent=null;pressEpoch=null;}
 }
 function opened(...args){
  if(!request||args[0]!==request.id)return;
  const r=request,g=args[1],t=clock();
  const initial=t!==null&&t>=r.at&&t-r.at<WAIT&&mp.players.local===r.player;
  if(request!==r)return;
  if(!initial){request=null;return;}
  if(args.length===3&&g===''&&['pool','health','selection','unavailable'].includes(args[2])){request=null;profile=true;report(args[2]==='health'?'serverHealth':args[2]);return;}
  const qaSettings=args.length===3&&args[2]==='qa-settings-v1',combined=args.length===3&&args[2]==='private-contacts-messages-read-v1',messages=combined||args.length===3&&args[2]==='private-messages-read-v1',contacts=combined||args.length===3&&args[2]==='private-contacts-read-v1';
  if((args.length!==2&&!qaSettings&&!messages&&!contacts)||!token(g)){request=null;report('unavailable');return;}
  profile=true;
  const acceptedSettings=qaSettings&&qaInput(),reason=blocked(),player=mp.players.local,n=clock();
  // Keep the original request cancellable throughout native getters. No
  // earlier callback may consume a replacement request or reopen a dead actor.
  if(request!==r||active)return;
  request=null;
  if(player!==r.player||n===null||n<t||n-r.at>=WAIT)return;
  if(reason){if(reason!=='modal')report(reason);return;}
  const a={g,intention:r,player:r.player,qaSettings:acceptedSettings,messages,contacts,messageUntil:null,contactUntil:null,settings:null,selection:{},seq:0,readSeq:0,at:r.at,state:null,pending:null,lastPageAt:null,list:null,nextWorld:0,worldSent:false};active=a;
  const lease=owner.open();
  // Browser creation itself can emit lifecycle events. Retire only the
  // exact old browser, without cancelling any newer opening intention.
  if(active!==a){if(lease)owner.close(lease.lease,lease.endpoint);return;}
  a.opened=lease;if(!lease){close();report(a.openFailure||'browser');}
 }
 // Wait from the preceding reply, not the request timestamp: a fast
 // refresh or next-page click must not hit the server's read rate limit.
 // Only one queued read exists, and it dies with this exact phone lease.
 function dispatchRead(a,t){
  const p=a.pending,opened=a.opened,g=a.g;
  if(!p||p.sent||t<p.at||a.lastPageAt!==null&&t-a.lastPageAt<250)return;
  // Native getters may synchronously invoke a lifecycle callback. Recheck
  // current exact focus and then pin the same plain lease/queue after the
  // last clock callback, immediately before consuming the deferred read.
  const ready=valid(a)&&opened&&owner.isReady(opened.lease,opened.endpoint);
  const n=clock();
  if(active!==a||a.pending!==p||a.opened!==opened||a.g!==g||p.sent)return;
  if(!ready||n===null||n<t||n<p.at||n-p.at>=WAIT||n-a.at>=LIFE){close();return;}
  p.sent=true;p.seq=++a.readSeq;p.at=n;
  try{mp.events.callRemote(NS+'read',g,p.seq,p.kind,...(p.index===undefined?[]:[p.index]));}catch(_){if(active===a)close();}
 }
 const messageKind=k=>['messages','olderThreads','thread','dialogueRefresh','olderMessages'].includes(k);
 function read(a,kind,index){
  if(a.pending)return;
  const t=clock();if(t===null||a.lastPageAt!==null&&t<a.lastPageAt)return close();
  a.pending={at:t,kind,index,sent:false};
  if(!show(a,{kind:messageKind(kind)?'messagesLoading':kind==='contacts'?'contactsLoading':'loading'}))return;
  dispatchRead(a,t);
 }
 function page(...args){
  const a=active,t=clock();if(args.length!==3||!valid(a)||!a.pending?.sent||args[0]!==a.g||args[1]!==a.pending.seq)return;
  const elapsed=t-a.pending.at,isMessage=messageKind(a.pending.kind),isContact=a.pending.kind==='contacts',expected=['messages','olderThreads'].includes(a.pending.kind)?'threads':'dialogue';a.pending=null;a.lastPageAt=t;
  if(elapsed<0||elapsed>=WAIT)return close();
  const s=parse(args[2]);if(!s||s.seq!==1)return close();
  if(isContact){
   if(!a.contacts||s.kind!=='contactsError'&&(s.kind!=='contacts'||s.readOnly!==true))return close();
   a.contactUntil=null;a.messageUntil=null;a.list=null;
   if(s.kind==='contactsError')return show(a,{kind:'contactsError'});
   const remainingMs=Math.min(s.remainingMs-elapsed,WAIT-elapsed,LIFE-(t-a.at));if(remainingMs<1)return show(a,{kind:'contactsError'});
   a.contactUntil=t+remainingMs;return show(a,{...s,remainingMs});
  }
  if(isMessage){
   if(!a.messages||s.kind!==expected&&s.kind!=='messagesError'||s.sendEnabled===true||s.composeEnabled===true)return close();
   a.messageUntil=null;a.list=null;
   if(s.kind==='messagesError')return show(a,{kind:'messagesError'});
   const remainingMs=Math.min(s.remainingMs-elapsed,WAIT-elapsed,LIFE-(t-a.at));if(remainingMs<1)return show(a,{kind:'messagesError'});
   a.messageUntil=t+remainingMs;return show(a,{...s,remainingMs});
  }
  if(!['list','error'].includes(s.kind))return close();
  if(s.kind==='list'){
   const remainingMs=Math.min(s.remainingMs-elapsed,WAIT-elapsed,LIFE-(t-a.at));if(remainingMs<1)return close();
   a.list={vehicles:s.vehicles,hasMore:s.hasMore,expires:t+remainingMs};show(a,{kind:'list',vehicles:s.vehicles,hasMore:s.hasMore,remainingMs});
  }else{a.list=null;show(a,{kind:'error'});}
 }
 function action(g,seq,name,...args){
  const a=active,t=clock();if(!valid(a)||!a.state||g!==a.g||seq!==a.seq||!owner.isReady(a.opened.lease,a.opened.endpoint))return;
  if(name==='close'&&args.length===0)return close();
  if(a.pending)return;
  if(a.settings){
   const snap=a.settings.snapshot();
   if(name==='settingsClose'&&args.length===1&&snap?.id===args[0]){const old=a.settings;a.settings=null;if(!old.close())close();return;}
   if(name==='settingsHint'&&args.length===3&&snap?.id===args[0])a.settings.hint(...args);
   return;
  }
  if(name==='settings'&&args.length===0&&a.qaSettings&&qaInput()&&a.state.kind==='home'&&a.state.settingsEnabled===true){
   let binding;try{binding=createSettingsBinding({accepted:true,owner,storage:mp.storage,lease:a.opened.lease,endpoint:a.opened.endpoint,generation:a.g,seq:a.seq});}catch(_){close();return;}
   if(binding)a.settings=createQaSettingsInput({binding,lease:a.opened.lease,endpoint:a.opened.endpoint,arm:(request,confirm)=>nativeConfirm.arm(request,confirm),current:()=>valid(a)&&a.qaSettings&&qaInput(),now});
   else close();return;
  }
  const k=a.state.kind,l=a.list,remaining=l?l.expires-t:0,messageRemaining=a.messageUntil!==null&&t<a.messageUntil;
  if(a.messages&&name==='thread'&&k==='threads'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<a.state.threads.length)return messageRemaining?read(a,'thread',args[0]):show(a,{kind:'messagesError'});
  if(name==='inspect'&&k==='list'&&args.length===1&&Number.isInteger(args[0])&&remaining>0&&args[0]>=0&&args[0]<l.vehicles.length)return show(a,{kind:'detail',vehicle:l.vehicles[args[0]],remainingMs:remaining});
  if(args.length!==0)return;
  if(a.contacts&&(name==='contacts'&&k==='home'||name==='contactRefresh'&&['contacts','contactsError'].includes(k)))return read(a,'contacts');
  if(a.messages){
   if(name==='messages'&&k==='home'||name==='messagesRefresh'&&['threads','dialogue','messagesError'].includes(k)||name==='back'&&k==='dialogue')return read(a,'messages');
   if(name==='olderThreads'&&k==='threads'&&a.state.hasOlder||name==='olderMessages'&&k==='dialogue'&&a.state.hasOlder||name==='dialogueRefresh'&&k==='dialogue'&&a.state.refreshEnabled)return messageRemaining?read(a,name):show(a,{kind:'messagesError'});
  }
  if(name==='unlock'&&k==='lock'||name==='home'&&['list','detail','error','weather','calendar','threads','dialogue','messagesError','contacts','contactsError'].includes(k)||name==='back'&&['list','error','weather','calendar','threads','messagesError','contacts','contactsError'].includes(k)){a.list=null;a.messageUntil=null;a.contactUntil=null;return show(a,{kind:'home',weatherEnabled:true,calendarEnabled:true,...(a.messages?{messagesEnabled:true}:{}),...(a.contacts?{contactsEnabled:true}:{}),...(a.qaSettings&&qaInput()?{settingsEnabled:true}:{})});}
  if(name==='weather'&&k==='home'&&a.state.weatherEnabled===true){a.list=null;return show(a,{kind:'weather'});}
  if(name==='calendar'&&k==='home'&&a.state.calendarEnabled===true){a.list=null;return show(a,{kind:'calendar'});}
  if(name==='garage'&&k==='home'||name==='refresh'&&['list','detail','error'].includes(k))return read(a,'garage');
  if(name==='next'&&k==='list'&&remaining>0&&l.hasMore)return read(a,'next');
  if(name==='back'&&k==='detail')return remaining>0?show(a,{kind:'list',vehicles:l.vehicles,hasMore:l.hasMore,remainingMs:remaining}):read(a,'garage');
 }
 mp.keys.bind(0x26,false,()=>keyup());
 mp.events.add('playerReady',()=>{if(probed)return;probed=true;try{mp.events.callRemote(NS+'probe');}catch(_){}});
 mp.events.add(NS+'profile',(...args)=>{if(args.length===1&&args[0]===true)profile=true;});
 mp.events.add(NS+'opened',opened);mp.events.add(NS+'page',page);
 mp.events.add(UI+'action',action);
 mp.events.add('browserDomReady',b=>{owner.browserDomReady(b);});
 mp.events.add('browserLoadingFailed',b=>{owner.browserLoadingFailed(b);});
 for(const event of ['regal:auth:open','regal:characters:open','regal:appearance:open','regal:style:open'])mp.events.add(event,close);
 // A native spawn can retain the same local wrapper and selected server
 // identity. Retire its old handset/request anyway. Other actors' lifecycle
 // notifications must not close our local modal (argumentless is local).
 for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,p=>{if(!p||p===mp.players.local)close();});
 mp.events.add('regal:characters:state',raw=>{
  try{const s=typeof raw==='string'&&raw.length<=8192?JSON.parse(raw):null,id=s?.characterId;
   if(s?.status==='selected'&&typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&!/\s/.test(id)&&Number(id)<=2147483647)close();
  }catch(_){}
 });
 mp.events.add('render',()=>{
  sampleKey();const t=clock();if(request&&(t===null||t<request.at||t-request.at>=WAIT||!alive()||mp.players.local!==request.player||isMenuOpen()!==false)){
   if(t!==null&&t-request.at>=WAIT&&blocked()===null)report('timeout');request=null;
  }
  const a=active;if(!a)return;
  if(!valid(a)){close();if(a.seq===0)report('load');return;}
  if(!owner.pulse()){close();return;}
  if(a.pending&&(t<a.pending.at||t-a.pending.at>=WAIT)){close();report('timeout');return;}
  if(a.pending&&!a.pending.sent)dispatchRead(a,t);
  if(active!==a)return;
  if(a.settings&&!a.settings.pulse()){close();return;}
  refreshWorld(a);
  if(a.contactUntil!==null&&t>=a.contactUntil&&a.state?.kind==='contacts'){a.contactUntil=null;show(a,{kind:'contactsError'});}
  if(a.messageUntil!==null&&t>=a.messageUntil&&['threads','dialogue'].includes(a.state?.kind)){a.messageUntil=null;show(a,{kind:'messagesError'});}
  if(a.list&&t>=a.list.expires&&['list','detail'].includes(a.state?.kind)){a.list=null;show(a,{kind:'error'});}
 });
 return Object.freeze({close});
};
