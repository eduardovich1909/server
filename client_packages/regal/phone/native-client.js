'use strict';
// Uninstalled local owner of the approved phone CEF. Uses the same actual
// modal focus API and browser/cursor calls as the existing client entry.
// No keys, public events, network registration or claimed server authority.
const NS='regal:phoneUI:',MENU='phone',URL='http://package/regal/phone/index.html',WAIT=15000,MAX_RAW=160000;
const installed=new WeakSet();
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
const simple=new Set(['unlock','garage','back','home','close','refresh','next','messages','compose','messagesRefresh','dialogueRefresh','olderMessages','olderThreads','recoverMessage','contacts','contactNoTarget','contactDone','contactRefresh','contactApply','contactCancel']);
const kinds=new Set(['lock','home','loading','list','detail','error','routePending','routeUnknown','threads','dialogue','compose','dialoguePending','dialogueUnknown','messagesError','messagesLoading','contacts','contactsLoading','contactsError','contactConfirm','contactPending','contactRecovery','contactUnavailable','contactNoTarget']);
function validText(v){
  if(typeof v!=='string'||v.length<1||v.length>2048||!v.trim()||/[\x00-\x09\x0b-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(v))return false;
  try{if(v!==v.normalize('NFC'))return false;let bytes=0;for(const c of v){const n=c.codePointAt(0);bytes+=n<=0x7f?1:n<=0x7ff?2:n<=0xffff?3:4;if(bytes>2048)return false;}return true;}catch(_){return false;}
}
function validAction(name,args){
  if(simple.has(name))return args.length===0;
  if(name==='sendMessage')return args.length===1&&validText(args[0]);
  const max=name==='inspect'||name==='thread'?25:name==='contactRemove'?100:0;
  return max>0&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<max;
}
function createPhoneClientOwner(mp,{clientUiAccepted,focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,canUsePhone,onReady,forwardCommand,onRetire,now=Date.now}={}){
  if(clientUiAccepted!==true||!object(mp)||installed.has(mp)||typeof mp.browsers?.new!=='function'||typeof mp.gui?.cursor?.show!=='function'||
    typeof mp.game?.ui?.isPauseMenuActive!=='function'||[focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration,canUsePhone,onReady,forwardCommand,onRetire,now].some(f=>typeof f!=='function'))
    throw TypeError('Missing accepted private phone client owner contract');
  let active=null,disposed=false,last=0;
  installed.add(mp);
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<last||t>Number.MAX_SAFE_INTEGER-WAIT)return null;last=t;return t;}catch(_){return null;}}
  function selected(){try{const p=mp.players.local,g=getSelectedGeneration();return object(p)&&object(g)&&Number.isFinite(p.health)&&p.health>0&&mp.game.ui.isPauseMenuActive()===false&&canUsePhone(p,g)===true&&mp.players.local===p&&getSelectedGeneration()===g&&Number.isFinite(p.health)&&p.health>0&&mp.game.ui.isPauseMenuActive()===false?{p,g}:null;}catch(_){return null;}}
  function valid(a){
    if(disposed||active!==a)return false;
    try{const t=time(),s=selected();return t!==null&&(a.seq>0||t<a.deadline)&&s&&s.p===a.player&&s.g===a.selection&&ownsFocus()===true&&isMenuOpen()===true&&
      (!a.browser||a.browser.inputEnabled===true&&a.browser.mouseInputEnabled===true&&a.browser.active!==false)&&
      (a.cursorClaimed?mp.gui.cursor.visible===true:true);}catch(_){return false;}
  }
  function retire(a){
    if(!a||active!==a)return false;
    active=null;
    const b=a.browser;let sole=false;
    try{sole=ownsFocus()===true;}catch(_){}
    // Hide/destroy exactly the original browser. Release only the phone's
    // named modal; if another modal now owns focus never hide its cursor.
    try{if(b){try{if(a.generation)b.call(NS+'hide',a.generation);}catch(_){}b.destroy();}}catch(_){}
    try{if(a.cursorClaimed&&sole&&ownsFocus()===true&&mp.gui.cursor.visible===true)mp.gui.cursor.show(false,false);}catch(_){}
    try{if(a.claimed)focusMenu(MENU,false);}catch(_){}
    try{onRetire(a.lease,b);}catch(_){}
    return true;
  }
  function check(a){if(valid(a))return true;retire(a);return false;}
  function exact(lease,b){const a=active;return a&&a.lease===lease&&a.browser===b&&object(b)?a:null;}
  function open(...extra){
    if(extra.length||disposed||active)return null;
    const s=selected(),t=time();if(!s||t===null)return null;
    try{if(isMenuOpen()!==false||mp.gui.cursor.visible!==false)return null;}catch(_){return null;}
    const a={player:s.p,selection:s.g,lease:Object.freeze({}),browser:null,claimed:false,cursorClaimed:false,dom:false,generation:null,seq:0,sentSeq:null,deadline:t+WAIT};
    active=a;
    try{
      a.claimed=true;focusMenu(MENU,true);if(!check(a))return null;
      a.browser=mp.browsers.new(URL);if(!object(a.browser)||typeof a.browser.call!=='function'||typeof a.browser.destroy!=='function')throw Error('Phone browser unavailable');
      a.browser.inputEnabled=true;a.browser.mouseInputEnabled=true;
      if(!check(a)||mp.gui.cursor.visible!==false){retire(a);return null;}
      a.cursorClaimed=true;mp.gui.cursor.show(true,true);if(!check(a))return null;
      return Object.freeze({lease:a.lease,endpoint:a.browser});
    }catch(_){retire(a);return null;}
  }
  // Call solely from the existing owning browserDomReady/loadingFailed
  // handlers using the actual native browser reference, not payload IDs.
  function browserDomReady(b,...extra){
    const a=active;if(extra.length||!object(b)||!a||a.browser!==b||a.dom||!check(a))return false;
    a.dom=true;
    try{if(onReady(a.lease,b)!==true||!check(a)){retire(a);return false;}return true;}catch(_){retire(a);return false;}
  }
  function browserLoadingFailed(b,...extra){const a=active;return !extra.length&&object(b)&&!!a&&a.browser===b&&retire(a);}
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
        if(typeof args[1]!=='string'||args[1].length>MAX_RAW)throw Error('Invalid CEF state');
        const s=JSON.parse(args[1]);if(!s||!Number.isSafeInteger(s.seq)||s.seq<1||!kinds.has(s.kind))throw Error('Invalid CEF state');
        if(s.seq<=a.seq)return false;
        if(s.seq!==a.seq+1)throw Error('Missing CEF state');
        a.seq=s.seq;a.sentSeq=null;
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
  function pulse(){const a=active;return !!a&&check(a);}
  function close(lease,b,...extra){const a=exact(lease,b);return !extra.length&&!!a&&retire(a);}
  function dispose(){if(disposed)return false;disposed=true;retire(active);installed.delete(mp);return true;}
  return Object.freeze({open,browserDomReady,browserLoadingFailed,endpoint,isReady,deliver,command,pulse,close,dispose});
}
module.exports={createPhoneClientOwner};
