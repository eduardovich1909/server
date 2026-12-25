'use strict';
const {randomBytes}=require('crypto');
const {isScope,isPhoneId}=require('./identity');
const {sendMessageAt,readMessageReceipt,isMessageKey,isMessageText}=require('./messages');
const {createMessageIntents}=require('./message-intents');
const TTL=30000,COOLDOWN=1000,MAX_PENDING=4,MAX_RATE_OWNERS=256;
const object=p=>p!==null&&typeof p==='object';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function newKey(){
  const b=randomBytes(16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=b.toString('hex');return 'message:'+h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
// Private bridge, not a remote installer. getScenario returns an opaque
// server-controlled reference only while the live phone scenario is allowed;
// getSelectedIdentity is characters/session.selectedIdentity. Both references
// must be fresh for each lifetime. Neither is obtained from client arguments.
function createMessageSession({db,getSelectedIdentity,getScenario,now=clock,durableMessages=false}={}){
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||typeof getSelectedIdentity!=='function'||typeof getScenario!=='function'||typeof now!=='function')throw TypeError('Invalid message session configuration');
  const durable=durableMessages===true?createMessageIntents(db):null;
  const intents=new WeakMap(),epochs=new WeakMap(),players=new WeakSet(),owners=new Set(),rates=new Map();
  let lastTime=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<lastTime||t>Number.MAX_SAFE_INTEGER-TTL)return null;lastTime=t;return t;}catch(_){return null;}}
  function observe(p){
    try{if(!object(p))return null;const identity=getSelectedIdentity(p),scenario=getScenario(p);
      if(!isScope(identity)||!object(scenario))return null;
      return {identity,scenario,owner:identity.owner,characterId:identity.characterId,epoch:epochs.get(p)};
    }catch(_){return null;}
  }
  function same(p,s){const a=observe(p);return !!a&&a.identity===s.identity&&a.scenario===s.scenario&&a.owner===s.owner&&a.characterId===s.characterId&&a.epoch===s.epoch;}
  function current(p,s){
    if(s.revoked||intents.get(p)!==s)return false;
    const t=time();if(t===null||t>=s.expiresAt||!same(p,s)){s.revoked=true;return false;}return true;
  }
  function busy(p,owner){return players.has(p)||owners.has(owner)||owners.size>=MAX_PENDING;}
  function rate(owner,kind,t){
    for(const [k,v] of rates)if(t-v.last>=COOLDOWN)rates.delete(k);
    let r=rates.get(owner);
    if(!r){if(rates.size>=MAX_RATE_OWNERS)return false;r={last:t};rates.set(owner,r);}
    if(r[kind]!==undefined&&t-r[kind]<COOLDOWN)return false;
    r[kind]=t;r.last=t;return true;
  }
  function enter(p,owner){players.add(p);owners.add(owner);}
  function leave(p,owner){players.delete(p);owners.delete(owner);}
  function issue(p,recipientPhoneId,text,...extra){
    if(extra.length||!object(p)||!isPhoneId(recipientPhoneId)||!isMessageText(text))return {code:'invalid'};
    const a=observe(p),t=time();if(!a||t===null||durable&&(a.scenario.peerPhoneId!==recipientPhoneId||!['thread','contact'].includes(a.scenario.source)))return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};
    if(!rate(a.owner,'issue',t))return {code:'rate'};
    const operationKey=newKey(),terms=Object.freeze({owner:a.owner,characterId:a.characterId,recipientPhoneId,text,operationKey});
    intents.set(p,{...a,terms,expiresAt:t+TTL,claimed:false,revoked:false});
    return {code:'issued',operationKey};
  }
  async function send(p,operationKey,...extra){
    if(extra.length||!object(p)||!isMessageKey(operationKey))return {code:'invalid'};
    const s=intents.get(p);if(!s||s.terms.operationKey!==operationKey)return {code:'denied'};
    if(busy(p,s.owner))return {code:'busy'};
    if(s.claimed)return {code:'unknown'};
    if(!current(p,s))return {code:'denied'};
    const t=time();if(t===null)return {code:'denied'};
    if(!rate(s.owner,'send',t))return {code:'rate'};
    s.claimed=true;enter(p,s.owner);
    try{if(!durable)return await sendMessageAt(db,s.terms,()=>current(p,s));
      const reserved=await durable.reserve({...s.terms,source:s.scenario.source},()=>current(p,s));
      if(reserved.code!=='reserved')return reserved;
      return await durable.send(reserved.attempt,()=>current(p,s));}
    catch(_){return {code:'unknown'};}
    finally{leave(p,s.owner);}
  }
  async function recover(p,operationKey,recipientPhoneId,text,...extra){
    if(extra.length||!object(p)||!isMessageKey(operationKey)||!isPhoneId(recipientPhoneId)||!isMessageText(text))return {code:'invalid'};
    const a=observe(p),t=time();if(!a||t===null||durable&&a.scenario.peerPhoneId!==recipientPhoneId)return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};
    if(!rate(a.owner,'recover',t))return {code:'rate'};
    enter(p,a.owner);
    try{
      const receipt=await readMessageReceipt(db,{owner:a.owner,characterId:a.characterId,operationKey,recipientPhoneId,text});
      const end=time();return end!==null&&end<t+TTL&&same(p,a)&&receipt?{code:'settled',receipt}:{code:'unknown'};
    }catch(_){return {code:'unknown'};}
    finally{leave(p,a.owner);}
  }
  // Fresh host-only reconciliation; exact current selected relationship,
  // never takes client-supplied peer/text/key. No write or retry.
  async function recoverPending(p,...extra){
    if(extra.length||!durable)return {code:'denied'};
    const a=observe(p),t=time();if(!a||t===null||!isPhoneId(a.scenario.peerPhoneId)||!['thread','contact'].includes(a.scenario.source))return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};if(!rate(a.owner,'pendingRecovery',t))return {code:'rate'};enter(p,a.owner);
    try{return await durable.recover({owner:a.owner,characterId:a.characterId,recipientPhoneId:a.scenario.peerPhoneId,source:a.scenario.source},()=>same(p,a)&&time()!==null&&lastTime<t+TTL);}
    finally{leave(p,a.owner);}
  }
  function invalidate(p){if(object(p)){epochs.set(p,{});intents.delete(p);}}
  return Object.freeze({issue,send,recover,recoverPending,invalidate});
}
module.exports={createMessageSession};
