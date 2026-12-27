'use strict';
// Uninstalled local owner of the approved phone CEF. Uses the same actual
// modal focus API and browser/cursor calls as the existing client entry.
// No keys, public events, network registration or claimed server authority.
const NS='regal:phoneUI:',MENU='phone',URL='http://package/regal/phone/index.html',WAIT=15000,NATIVE_WAIT=2000;
const installed=new WeakSet();
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const {parse,parseWorld,token,validDraft}=require('./state-wire');
const {parseSettings}=require('./settings-view');
const simple=new Set(['unlock','garage','back','home','close','refresh','next','messages','compose','messagesRefresh','dialogueRefresh','olderMessages','olderThreads','recoverMessage','contacts','contactNoTarget','contactDone','contactRefresh','contactApply','contactCancel']);
// Client RAGE entities use getHealth()/isDead(); the server-only .health
// property is not an accepted substitute (raw GTA health differs).
// https://wiki.rage.mp/wiki/Entity%3A%3AgetHealth
// https://wiki.rage.mp/wiki/Player%3A%3AisDead
function isLocalPlayerAlive(p){
  try{if(!object(p)||typeof p.getHealth!=='function'||typeof p.isDead!=='function')return false;
    const health=p.getHealth();return Number.isInteger(health)&&health>0&&p.isDead()===false;
  }catch(_){return false;}
}
function validAction(name,args){
  if(simple.has(name))return args.length===0;
  if(name==='sendMessage')return args.length===1&&validDraft(args[0]);
  const max=name==='inspect'||name==='thread'?25:name==='contactRemove'?100:0;
  return max>0&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<max;
}
function createPhoneClientOwner(mp,{clientUiAccepted,settingsAccepted=false,focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,canUsePhone,onReady,forwardCommand,onRetire,now=Date.now}={}){
  if(clientUiAccepted!==true||!object(mp)||installed.has(mp)||typeof mp.browsers?.new!=='function'||typeof mp.gui?.cursor?.show!=='function'||
    typeof mp.game?.ui?.isPauseMenuActive!=='function'||[focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,canUsePhone,onReady,forwardCommand,onRetire,now].some(f=>typeof f!=='function'))
    throw TypeError('Missing accepted private phone client owner contract');
  let active=null,disposed=false,last=0;
  installed.add(mp);
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<last||t>Number.MAX_SAFE_INTEGER-WAIT)return null;last=t;return t;}catch(_){return null;}}
  function selected(){try{const p=mp.players.local,g=getSelectedGeneration();return object(p)&&object(g)&&isLocalPlayerAlive(p)&&mp.game.ui.isPauseMenuActive()===false&&canUsePhone(p,g)===true&&mp.players.local===p&&getSelectedGeneration()===g&&isLocalPlayerAlive(p)&&mp.game.ui.isPauseMenuActive()===false?{p,g}:null;}catch(_){return null;}}
  function scope(a){
    if(disposed||active!==a)return false;
    try{const s=selected();return !!s&&s.p===a.player&&s.g===a.selection&&ownsFocus()===true&&isMenuOpen()===true;}catch(_){return false;}
  }
  // Fixed diagnostic vocabulary only: never stringify native getter values or errors.
  function nativePending(a){
    try{
      if(!a.browser)return 'native-getter';
      const input=a.browser.inputEnabled;if(input!==true)return input===undefined?'native-getter':'native-input';
      const mouse=a.browser.mouseInputEnabled;if(mouse!==true)return mouse===undefined?'native-getter':'native-mouse';
      if(a.browser.active===false)return 'native-inactive';
      if(!a.cursorClaimed)return 'native-cursor';
      const cursor=mp.gui.cursor.visible;if(cursor!==true)return cursor===undefined?'native-getter':'native-cursor';
      return null;
    }catch(_){return 'native-getter';}
  }
  function nativeReady(a){return nativePending(a)===null;}
  function retire(a,reason){
    if(!a||active!==a)return false;
    active=null;
    const b=a.browser;let sole=false;
    try{sole=ownsFocus()===true;}catch(_){}
    // Hide/destroy exactly the original browser. Release only the phone's
    // named modal; if another modal now owns focus never hide its cursor.
    try{if(b){try{if(a.generation)b.call(NS+'hide',a.generation);}catch(_){}b.destroy();}}catch(_){}
    try{if(a.cursorClaimed&&sole&&ownsFocus()===true)mp.gui.cursor.show(false,false);}catch(_){}
    try{if(a.claimed)focusMenu(MENU,false);}catch(_){}
    try{onRetire(a.lease,b,reason);}catch(_){}
    return true;
  }
  function progress(a){
    if(!scope(a)){retire(a,'focus');return false;}
    const t=time();if(t===null){retire(a,'focus');return false;}
    const pending=nativePending(a),confirmed=pending===null;
    if(a.nativeConfirmed&&!confirmed){retire(a,'native-lost');return false;}
    if(!a.nativeConfirmed&&t>=a.nativeDeadline){retire(a,pending||'native-timeout');return false;}
    if(!confirmed)return true;
    a.nativeConfirmed=true;
    if(a.seq===0&&t>=a.deadline){retire(a,'dom-timeout');return false;}
    if(a.domSeen&&!a.dom){
      a.dom=true;
      try{if(onReady(a.lease,a.browser)!==true||!check(a)){retire(a,'dom-bind');return false;}}catch(_){retire(a,'dom-bind');return false;}
    }
    return active===a;
  }
  function check(a){
    if(!scope(a)){retire(a,'focus');return false;}
    if(!a.nativeConfirmed)return false;
    if(!nativeReady(a)){retire(a,'native-lost');return false;}
    const t=time();if(t===null||a.seq===0&&t>=a.deadline){retire(a,'dom-timeout');return false;}
    return true;
  }
  function exact(lease,b){const a=active;return a&&a.lease===lease&&a.browser===b&&object(b)?a:null;}
  function open(...extra){
    if(extra.length||disposed||active)return null;
    const s=selected(),t=time();if(!s||t===null)return null;
    try{if(isMenuOpen()!==false||mp.gui.cursor.visible!==false)return null;}catch(_){return null;}
    const a={player:s.p,selection:s.g,lease:Object.freeze({}),browser:null,claimed:false,cursorClaimed:false,dom:false,domSeen:false,nativeConfirmed:false,nativeDeadline:t+NATIVE_WAIT,generation:null,seq:0,sentSeq:null,deadline:t+WAIT};
    active=a;
    try{
      a.claimed=true;focusMenu(MENU,true);if(!scope(a)){retire(a,'focus');return null;}
      a.browser=mp.browsers.new(URL);if(!object(a.browser)||typeof a.browser.call!=='function'||typeof a.browser.destroy!=='function')throw Error('Phone browser unavailable');
      a.browser.inputEnabled=true;a.browser.mouseInputEnabled=true;
      if(!scope(a)||mp.gui.cursor.visible!==false){retire(a,'focus');return null;}
      a.cursorClaimed=true;mp.gui.cursor.show(true,true);if(!progress(a))return null;
      return Object.freeze({lease:a.lease,endpoint:a.browser});
    }catch(_){retire(a,'browser-create');return null;}
  }
  // Call solely from the existing owning browserDomReady/loadingFailed
  // handlers using the actual native browser reference, not payload IDs.
  function browserDomReady(b,...extra){
    const a=active;if(extra.length||!object(b)||!a||a.browser!==b||a.domSeen)return false;
    a.domSeen=true;return progress(a);
  }
  function browserLoadingFailed(b,...extra){const a=active;return !extra.length&&object(b)&&!!a&&a.browser===b&&retire(a,'dom-load');}
  function endpoint(lease){const a=active;return a&&a.lease===lease&&a.dom&&check(a)?a.browser:null;}
  function isReady(lease,b){return endpoint(lease)===b&&object(b);}
  // The accepted external transport invokes this privately with its actual
  // correlated local endpoint. Never register these as raw remote events.
  function deliver(lease,b,event,...args){
    const a=exact(lease,b);if(!a)return false;
    if(event===NS+'hide'){
      if(args.length!==1||!a.generation||args[0]!==a.generation)return false;
      return retire(a);
    }
    if(!a.dom||!check(a))return false;
    try{
      if(event===NS+'bind'){
        if(args.length!==1||!token(args[0])||a.generation!==null)return false;
        a.generation=args[0];
      }else if(event===NS+'state'){
        if(args.length!==2||!a.generation||args[0]!==a.generation)return false;
        const s=parse(args[1]);if(!s||'appearanceBrightness' in s&&settingsAccepted!==true)throw Error('Invalid CEF state');
        if(s.seq<=a.seq)return false;
        if(s.seq!==a.seq+1)throw Error('Missing CEF state');
        a.seq=s.seq;a.kind=s.kind;a.settingsEnabled=s.kind==='home'&&s.settingsEnabled===true;a.settings=null;a.sentSeq=null;
      }else if(event===NS+'world'){
        if(args.length!==2||!a.generation||args[0]!==a.generation||a.seq<1||!parseWorld(args[1]))return false;
      }else return false;
      b.call(event,...args);return check(a);
    }catch(_){retire(a);return false;}
  }
  // Source must be the actual browser object supplied by a trusted owning
  // dispatcher. Global mp.trigger args do not establish source provenance.
  function command(lease,b,g,s,name,...args){
    const a=exact(lease,b);
    if(!a||!a.dom||!a.generation||g!==a.generation||!Number.isSafeInteger(s)||s!==a.seq||s<1||!validAction(name,args)||!check(a))return false;
    if(name!=='close'&&a.sentSeq===s)return false;
    a.sentSeq=s;
    try{
      // This only confirms accepted dispatch to the external transport,
      // never server persistence or UI proof; do not automatically resend.
      if(forwardCommand(lease,b,g,s,name,...args)!==true){retire(a);return false;}
      if(name==='close'){retire(a);return true;}
      return check(a);
    }catch(_){retire(a);return false;}
  }
  // No global event supplies this exact native lease/browser capability.
  function openSettingsChannel(lease,b,g,seq){
    const a=exact(lease,b);if(settingsAccepted!==true||!a||!a.dom||a.generation!==g||a.seq!==seq||a.kind!=='home'||a.settingsEnabled!==true||a.settings||!check(a))return null;
    const c={id:(a.settingsCount||0)+1,seq:0};a.settingsCount=c.id;a.settings=c;
    function current(){return active===a&&a.settings===c&&a.generation===g&&a.seq===seq&&a.kind==='home'&&a.settingsEnabled===true&&check(a);}
    function present(raw){
      if(!current())return false;
      const v=parseSettings(raw);if(!v||v.seq!==c.seq+1)return false;c.seq=v.seq;
      try{b.call(NS+'settingsFrame',g,seq,c.id,raw);return current();}catch(_){retire(a);return false;}
    }
    function close(){
      if(!current())return false;a.settings=null;
      try{b.call(NS+'settingsClose',g,seq,c.id);return check(a);}catch(_){retire(a);return false;}
    }
    return Object.freeze({id:c.id,current,present,close});
  }
  function pulse(){const a=active;return !!a&&progress(a);}
  function close(lease,b,...extra){const a=exact(lease,b);return !extra.length&&!!a&&retire(a);}
  function dispose(){if(disposed)return false;disposed=true;retire(active);installed.delete(mp);return true;}
  return Object.freeze({open,browserDomReady,browserLoadingFailed,endpoint,isReady,deliver,command,openSettingsChannel,pulse,close,dispose});
}
module.exports={createPhoneClientOwner,isLocalPlayerAlive};
