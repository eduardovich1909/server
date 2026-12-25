'use strict';
const {isScope,isPhoneId,readIdentity,lookupContact}=require('./identity');
const {createMessageSession}=require('./message-session');
const {createConversationView}=require('./conversation-view');
const MAX_PENDING=4,MAX_RATE=256,COOLDOWN=1000,READ_TTL=8000;
const object=p=>p!==null&&typeof p==='object';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const opaque=()=>Object.freeze({});
// Private host contract only, no event registration. All callbacks must read
// actual server/native-owned state; hasPresented must be trusted evidence of
// exact whole-page presentation + explicit acceptance, never a remote flag.
function createPhoneLifecycle({db,getSelectedIdentity,getPlayerGeneration,isPhoneAllowed,hasPresented,now=clock}={}){
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||[getSelectedIdentity,getPlayerGeneration,isPhoneAllowed,hasPresented,now].some(f=>typeof f!=='function'))throw TypeError('Invalid phone lifecycle configuration');
  const roots=new WeakMap(),pendingPlayers=new WeakSet(),pendingOwners=new Set(),rates=new Map();let lastTime=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<lastTime||t>Number.MAX_SAFE_INTEGER-READ_TTL)return null;lastTime=t;return t;}catch(_){return null;}}
  function observe(p){try{if(!object(p)||isPhoneAllowed(p)!==true)return null;
    const identity=getSelectedIdentity(p),generation=getPlayerGeneration(p);
    if(!isScope(identity)||!object(generation))return null;
    return {identity,generation,owner:identity.owner,characterId:identity.characterId};
  }catch(_){return null;}}
  function clear(p,s){if(roots.get(p)!==s)return; s.conversation=null;s.selection=null;messages.invalidate(p);views.invalidate(p);}
  function drop(p,s){if(roots.get(p)!==s)return false;clear(p,s);roots.delete(p);return true;}
  function live(p,s){
    if(!s||roots.get(p)!==s)return false;
    const a=observe(p);if(!a||a.identity!==s.identity||a.generation!==s.generation||a.owner!==s.owner||a.characterId!==s.characterId){drop(p,s);return false;}return true;
  }
  function scenario(p){const s=roots.get(p);return live(p,s)&&s.ready&&s.conversation?s.conversation.scenario:null;}
  const common={db,getSelectedIdentity,getScenario:scenario,now};
  const messages=createMessageSession(common),views=createConversationView(common);
  function busy(p,o){return pendingPlayers.has(p)||pendingOwners.has(o)||pendingOwners.size>=MAX_PENDING;}
  function enter(p,o){pendingPlayers.add(p);pendingOwners.add(o);}function leavePending(p,o){pendingPlayers.delete(p);pendingOwners.delete(o);}
  function rate(o,k,t){for(const [key,r] of rates)if(t-r.last>=COOLDOWN)rates.delete(key);let r=rates.get(o);
    if(!r){if(rates.size>=MAX_RATE)return false;r={last:t};rates.set(o,r);}if(r[k]!==undefined&&t-r[k]<COOLDOWN)return false;r[k]=t;r.last=t;return true;}
  function phone(p,h){const s=roots.get(p);return s&&s.handle===h&&s.ready&&live(p,s)?s:null;}
  function conversation(p,h){const s=roots.get(p);return s&&s.ready&&s.conversation&&s.conversation.handle===h&&live(p,s)?{s,c:s.conversation}:null;}
  function active(p,x){return live(p,x.s)&&x.s.conversation===x.c;}
  async function open(p,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    const a=observe(p),t=time();if(!a||t===null)return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};if(!rate(a.owner,'open',t))return {code:'rate'};
    const old=roots.get(p);if(old)drop(p,old);
    const s={...a,handle:opaque(),ready:false,conversation:null};roots.set(p,s);enter(p,s.owner);
    try{const own=await readIdentity(db,s),end=time();
      if(!live(p,s)||end===null||end>=t+READ_TTL)return {code:'denied'};
      if(!own||own.kind!=='identity')return {code:'unavailable'};
      s.phoneId=own.phoneId;s.ready=true;return {code:'opened',handle:s.handle};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,s.owner);if(!s.ready)drop(p,s);}
  }
  function close(p,h){const s=roots.get(p);return !!s&&s.handle===h&&drop(p,s);}
  function leave(p,h){const x=conversation(p,h);if(!x)return false;clear(p,x.s);return true;}
  async function select(p,h,peer,...extra){
    if(extra.length||!object(p)||!isPhoneId(peer))return {code:'invalid'};
    const s=phone(p,h);if(!s)return {code:'denied'};
    // Explicit switch cancels previous conversation even if earlier IO is
    // still in-flight; no completion from that IO may affect the new one.
    clear(p,s);
    const t=time();if(t===null)return {code:'denied'};
    if(busy(p,s.owner))return {code:'busy'};if(!rate(s.owner,'select',t))return {code:'rate'};
    const selection=opaque();s.selection=selection;enter(p,s.owner);
    try{const found=await lookupContact(db,s,peer),end=time();
      if(!live(p,s)||s.selection!==selection||end===null||end>=t+READ_TTL)return {code:'denied'};
      if(found.code!=='ready')return {code:'unavailable'};
      const c={handle:opaque(),scenario:Object.freeze({peerPhoneId:peer}),page:null};s.conversation=c;
      return {code:'selected',conversation:c.handle,contact:found.contact};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,s.owner);}
  }
  async function run(p,x,fn,mutation=false){
    if(!active(p,x))return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};
    enter(p,x.s.owner);
    try{const out=await fn();return active(p,x)?out:mutation&&out.code!=='denied'?{code:'unknown'}:{code:'denied'};}
    catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  async function readPage(p,h,older,ticket){
    const x=conversation(p,h);if(!x)return {code:'denied'};
    const old=x.c.page;if(older&&(!old||old.ticket!==ticket))return {code:'denied'};
    return run(p,x,async()=>{
      const page=older?await views.older(p,old.viewId):await views.open(p,x.c.scenario.peerPhoneId);
      if(!active(p,x))return {code:'denied'};
      if(page.code!=='view'){if(!['rate','busy','end'].includes(page.code))x.c.page=null;return page;}
      const proof=Object.freeze({messages:Object.freeze(page.messages.map(m=>Object.freeze({...m}))),peerPhoneId:x.c.scenario.peerPhoneId});
      // Opaque ticket is a server object reference, never a serializable event
      // ID. The trusted presentation verifier receives exact frozen contents.
      const next={ticket:opaque(),viewId:page.viewId,proof,claimed:false};x.c.page=next;
      return {code:'view',ticket:next.ticket,messages:page.messages.map(m=>({...m})),hasOlder:page.hasOlder,unread:{...page.unread}};
    });
  }
  async function read(p,h,...extra){if(extra.length)return {code:'invalid'};return readPage(p,h,false,null);}
  async function older(p,h,ticket,...extra){if(extra.length)return {code:'invalid'};return readPage(p,h,true,ticket);}
  async function acknowledgePresented(p,h,ticket,...extra){
    if(extra.length)return {code:'invalid'};
    const x=conversation(p,h);if(!x||!x.c.page||x.c.page.ticket!==ticket)return {code:'denied'};
    const page=x.c.page;
    return run(p,x,async()=>{
      if(page.claimed)return {code:'unknown'};
      let proof=false;try{proof=hasPresented(p,page.ticket,page.proof,x.s.identity,x.s.generation)===true;}catch(_){}
      if(!proof||!active(p,x)||x.c.page!==page)return {code:'denied'};
      const out=await views.acknowledge(p,page.viewId);if(!['rate','busy'].includes(out.code))page.claimed=true;return out;
    },true);
  }
  async function recoverView(p,h,ticket,...extra){
    if(extra.length)return {code:'invalid'};const x=conversation(p,h);
    if(!x||!x.c.page||x.c.page.ticket!==ticket)return {code:'denied'};
    return run(p,x,()=>views.recover(p,x.c.page.viewId));
  }
  function issueMessage(p,h,text,...extra){
    if(extra.length)return {code:'invalid'};const x=conversation(p,h);if(!x)return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};return messages.issue(p,x.c.scenario.peerPhoneId,text);
  }
  async function sendMessage(p,h,key,...extra){if(extra.length)return {code:'invalid'};const x=conversation(p,h);return x?run(p,x,()=>messages.send(p,key),true):{code:'denied'};}
  async function recoverMessage(p,h,key,text,...extra){if(extra.length)return {code:'invalid'};const x=conversation(p,h);return x?run(p,x,()=>messages.recover(p,key,x.c.scenario.peerPhoneId,text)):{code:'denied'};}
  return Object.freeze({open,close,select,leave,read,older,acknowledgePresented,recoverView,issueMessage,sendMessage,recoverMessage});
}
module.exports={createPhoneLifecycle};
