'use strict';
const {randomBytes}=require('crypto');
const {isScope,isPhoneId}=require('./identity');
const {listHistory}=require('./messages');
const {provePresentedBoundary,markSeenAt,readUnread}=require('./message-read');
const TTL=30000,COOLDOWN=1000,MAX_PENDING=4,MAX_RATE_OWNERS=256;
const object=p=>p!==null&&typeof p==='object';
const validToken=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
const clock=()=>Number(process.hrtime.bigint()/1000000n);
// Server-only. getScenario must be a unique, live trusted conversation
// reference with peerPhoneId, not a CEF field. ACK means the trusted caller
// explicitly confirms every incoming bubble of this exact page was presented
// and accepted; fetching a page is never evidence of that acknowledgement.
function createConversationView({db,getSelectedIdentity,getScenario,now=clock}={}){
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||typeof getSelectedIdentity!=='function'||typeof getScenario!=='function'||typeof now!=='function')throw TypeError('Invalid conversation view configuration');
  const views=new WeakMap(),players=new WeakSet(),owners=new Set(),rates=new Map();let lastTime=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<lastTime||t>Number.MAX_SAFE_INTEGER-TTL)return null;lastTime=t;return t;}catch(_){return null;}}
  function observe(p){try{if(!object(p))return null;const identity=getSelectedIdentity(p),scenario=getScenario(p);
    if(!isScope(identity)||!object(scenario)||!isPhoneId(scenario.peerPhoneId))return null;
    return {identity,scenario,owner:identity.owner,characterId:identity.characterId,peer:scenario.peerPhoneId};
  }catch(_){return null;}}
  function current(p,s){
    if(s.revoked||views.get(p)!==s)return false;
    const t=time(),a=observe(p);
    if(t===null||t>=s.expiresAt||!a||a.identity!==s.identity||a.scenario!==s.scenario||a.owner!==s.owner||a.characterId!==s.characterId||a.peer!==s.peer){s.revoked=true;return false;}return true;
  }
  function busy(p,owner){return players.has(p)||owners.has(owner)||owners.size>=MAX_PENDING;}
  function rate(owner,kind,t){
    for(const [k,v] of rates)if(t-v.last>=COOLDOWN)rates.delete(k);
    let r=rates.get(owner);if(!r){if(rates.size>=MAX_RATE_OWNERS)return false;r={last:t};rates.set(owner,r);}
    if(r[kind]!==undefined&&t-r[kind]<COOLDOWN)return false;r[kind]=t;r.last=t;return true;
  }
  function enter(p,o){players.add(p);owners.add(o);}function leave(p,o){players.delete(p);owners.delete(o);}
  async function load(p,a,before){
    const t=time();if(t===null)return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};if(!rate(a.owner,'read',t))return {code:'rate'};
    const s={...a,viewId:randomBytes(16).toString('hex'),expiresAt:t+TTL,incoming:null,nextCursor:null,claimed:false,boundary:null,revoked:false};
    views.set(p,s);enter(p,s.owner);
    try{
      if(!current(p,s))return {code:'denied'};
      const page=await listHistory(db,s,s.peer,before);
      if(!current(p,s))return {code:'denied'};
      if(!page||!page.messages.length)return {code:'unavailable'};
      const unread=await readUnread(db,s,s.peer);
      if(!current(p,s))return {code:'denied'};
      if(!unread)return {code:'unavailable'};
      s.incoming=Object.freeze(page.messages.filter(m=>m.direction==='incoming').map(m=>m.id));s.nextCursor=page.nextCursor;
      return {code:'view',viewId:s.viewId,messages:page.messages.map(m=>({...m})),hasOlder:s.nextCursor!==null,unread};
    }catch(_){return {code:'unknown'};}
    finally{leave(p,s.owner);if(s.incoming===null&&views.get(p)===s)views.delete(p);}
  }
  async function open(p,peer,...extra){
    if(extra.length||!object(p)||!isPhoneId(peer))return {code:'invalid'};
    const a=observe(p);if(!a||a.peer!==peer)return {code:'denied'};return load(p,a,null);
  }
  function view(p,token){const s=views.get(p);return s&&s.viewId===token&&s.incoming!==null&&current(p,s)?s:null;}
  async function older(p,token,...extra){
    if(extra.length||!object(p)||!validToken(token))return {code:'invalid'};
    const s=view(p,token);if(!s)return {code:'denied'};if(s.nextCursor===null)return {code:'end'};
    const {identity,scenario,owner,characterId,peer}=s;return load(p,{identity,scenario,owner,characterId,peer},s.nextCursor);
  }
  async function acknowledge(p,token,...extra){
    if(extra.length||!object(p)||!validToken(token))return {code:'invalid'};
    return acknowledgeAt(p,token,()=>true);
  }
  // The private lifecycle adds the exact accepted presentation/focus guard.
  // Never use this with a browser boolean. A lost guard during SQL rolls back;
  // lost post-COMMIT proof remains unknown and only read-only recovery applies.
  async function acknowledgeAt(p,token,presented,...extra){
    if(extra.length||!object(p)||!validToken(token)||typeof presented!=='function')return {code:'invalid'};
    const s=view(p,token);if(!s)return {code:'denied'};
    const live=()=>{try{return current(p,s)&&presented()===true&&current(p,s);}catch(_){return false;}};
    if(!live())return {code:'denied'};
    if(busy(p,s.owner))return {code:'busy'};if(s.claimed)return {code:'unknown'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(s.owner,'ack',t))return {code:'rate'};
    s.claimed=true;enter(p,s.owner);
    try{
      if(!live())return {code:'denied'};
      if(!s.incoming.length)return {code:'no-incoming'};
      const proof=await provePresentedBoundary(db,s,s.peer,s.incoming);
      if(!live())return {code:'denied'};
      if(proof.code!=='proved')return proof;
      s.boundary=proof.boundary;
      return await markSeenAt(db,{owner:s.owner,characterId:s.characterId,peerPhoneId:s.peer,messageId:s.boundary},live);
    }catch(_){return {code:'unknown'};}
    finally{leave(p,s.owner);}
  }
  async function recover(p,token,...extra){
    if(extra.length||!object(p)||!validToken(token))return {code:'invalid'};
    const s=view(p,token);if(!s)return {code:'denied'};if(busy(p,s.owner))return {code:'busy'};
    if(s.boundary===null)return {code:'unknown'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(s.owner,'recover',t))return {code:'rate'};
    enter(p,s.owner);
    try{const state=await readUnread(db,s,s.peer);
      return current(p,s)&&state&&state.seenThrough!==null&&BigInt(state.seenThrough)>=BigInt(s.boundary)?{code:'settled',state}:{code:'unknown'};
    }catch(_){return {code:'unknown'};}finally{leave(p,s.owner);}
  }
  function invalidate(p){if(object(p))views.delete(p);}
  return Object.freeze({open,older,acknowledge,acknowledgeAt,recover,invalidate});
}
module.exports={createConversationView};
