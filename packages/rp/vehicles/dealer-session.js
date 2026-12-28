'use strict';
// Closed internal contract only. There are deliberately no game events, default
// dealers, prices, coordinates, flags, native entities or CEF in this module.
const {randomBytes}=require('crypto');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {preparePurchase,listOffers,purchaseAt,readDealerReceipt,readPendingDealerReceipt,acknowledgeDealerReceipt}=require('./purchase');
const {readCash}=require('../economy/cash');
const ID=/^[a-z][a-z0-9_-]{0,31}$/,MODEL=/^[a-z][a-z0-9_]{0,31}$/,HEX=/^[0-9a-f]{32}$/;
const token=()=>randomBytes(16).toString('hex'),isToken=v=>typeof v==='string'&&HEX.test(v);
const TTL=30000,OPEN_INTERVAL=1000;
function normalizeLocations(raw){
  if(!Array.isArray(raw)||raw.length<1||raw.length>7)return null;
  const locations=[],ids=new Set();
  for(const entry of raw){
    if(!entry||typeof entry.id!=='string'||!ID.test(entry.id)||ids.has(entry.id)||!entry.point||entry.point.dimension!==0||
      ![entry.point.x,entry.point.y,entry.point.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||
      !Array.isArray(entry.models)||entry.models.length<1||entry.models.length>25||new Set(entry.models).size!==entry.models.length||
      [...entry.models].some(m=>typeof m!=='string'||!MODEL.test(m)))return null;
    const {x,y,z,dimension}=entry.point,point=Object.freeze({x,y,z,dimension});
    if(locations.some(d=>isWithin(point,d.point,8)))return null;
    ids.add(entry.id);locations.push(Object.freeze({id:entry.id,point,models:Object.freeze([...entry.models])}));
  }
  return Object.freeze(locations);
}
function createDealerSession({locations:raw,getStore,getContext,now=Date.now}){
  const locations=normalizeLocations(raw);
  if(!locations||typeof getStore!=='function'||typeof getContext!=='function')throw new TypeError('Invalid dealer session');
  const byId=new Map(locations.map(d=>[d.id,d])),sessions=new WeakMap(),lastOpen=new WeakMap(),inFlight=new Set();let initialization;
  function identity(p){try{const c=getContext(p);return c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647?{owner:c.owner,characterId:c.characterId,lifecycle:c.lifecycle}:null;}catch(_){return null;}}
  const same=(a,b)=>a&&b&&a.owner===b.owner&&a.characterId===b.characterId&&a.lifecycle===b.lifecycle;
  const actor=c=>JSON.stringify([c.owner,c.characterId]);
  const near=(p,d)=>isWithin(interactionOrigin(p),d.point,4);
  const current=(p,s)=>sessions.get(p)===s&&same(identity(p),s.identity)&&now()<s.expiresAt&&near(p,s.dealer)?p:null;
  async function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{await preparePurchase(s.connection);return s.connection;}).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  async function open(p,id,...extra){
    if(extra.length||typeof id!=='string'||!byId.has(id))return {code:'invalid'};
    const c=identity(p),dealer=byId.get(id);if(!c)return {code:'denied'};if(!near(p,dealer))return {code:'position'};
    const key=actor(c),previous=sessions.get(p),prior=lastOpen.get(p),time=now();
    if(inFlight.has(key)||previous?.busy)return {code:'busy'};
    if(prior&&same(prior.identity,c)&&time-prior.time<OPEN_INTERVAL)return {code:'busy'};
    // Do not create another intent implicitly while a still-live quote has an
    // unknown outcome. Reconcile its exact receipt or explicitly close it.
    if(previous&&same(previous.identity,c)&&previous.result==='unknown'&&time<previous.expiresAt)return {code:'unknown'};
    const s={identity:c,dealer,sessionId:token(),expiresAt:time+TTL,busy:true,quotes:new Map(),chosen:null,result:null};
    sessions.set(p,s);lastOpen.set(p,{identity:c,time});inFlight.add(key);
    try{
      const db=await connection();if(!current(p,s))return {code:'denied'};
      const recovery=await readPendingDealerReceipt(db,c.owner,c.characterId);if(!current(p,s))return {code:'denied'};
      if(recovery.code!=='none')return {code:recovery.code==='pendingReceipt'?'recoveryRequired':'denied'};
      const balance=await readCash(db,c.owner,c.characterId);if(balance===null||!current(p,s))return {code:'denied'};
      const rows=await listOffers(db,dealer.models);if(!current(p,s))return {code:'denied'};
      const offers=rows.map(({model,label,price})=>{const quoteId=token();s.quotes.set(quoteId,Object.freeze({model,price}));return {quoteId,model,label,price};});
      return {code:'offers',dealerId:id,sessionId:s.sessionId,expiresAt:s.expiresAt,balance,offers};
    }catch(_){if(sessions.get(p)===s)sessions.delete(p);return {code:'unavailable'};}
    finally{s.busy=false;inFlight.delete(key);}
  }
  async function settle(p,quoteId,...extra){
    if(extra.length||!isToken(quoteId))return {code:'invalid'};
    const c=identity(p);if(!c)return {code:'denied'};
    try{
      // Do not invoke lazy schema preparation here: an exact settlement is
      // SELECT-only even on a fresh process, and absence is not proof of failure.
      const store=await getStore();if(!same(identity(p),c))return {code:'denied'};
      const receipt=await readDealerReceipt(store.connection,c.owner,c.characterId,quoteId);
      if(!same(identity(p),c))return {code:'denied'};
      if(!receipt)return {code:'unknown'};
      const s=sessions.get(p);if(s&&same(s.identity,c)&&s.chosen===quoteId)s.result='purchased';
      return {code:'settled',receipt};
    }catch(_){return {code:'unknown'};}
  }
  async function recover(p,...extra){
    if(extra.length)return {code:'invalid'};const c=identity(p);if(!c)return {code:'denied'};
    try{const store=await getStore();if(!same(identity(p),c))return {code:'denied'};
      const result=await readPendingDealerReceipt(store.connection,c.owner,c.characterId);
      return same(identity(p),c)?result:{code:'denied'};
    }catch(_){return {code:'unknown'};}
  }
  async function ack(p,quoteId,...extra){
    if(extra.length||!isToken(quoteId))return {code:'invalid'};const c=identity(p);if(!c)return {code:'denied'};
    const key=actor(c);if(inFlight.has(key))return {code:'busy'};inFlight.add(key);
    try{const store=await getStore();if(!same(identity(p),c))return {code:'denied'};
      const result=await acknowledgeDealerReceipt(store.connection,c.owner,c.characterId,quoteId,()=>same(identity(p),c));
      return same(identity(p),c)?result:{code:'unknown'};
    }catch(_){return {code:'unknown'};}finally{inFlight.delete(key);}
  }
  async function buy(p,sessionId,quoteId,...extra){
    if(extra.length||!isToken(sessionId)||!isToken(quoteId))return {code:'invalid'};
    if(!identity(p))return {code:'denied'};
    const s=sessions.get(p),quote=s?.quotes.get(quoteId);
    if(!s||s.sessionId!==sessionId||!quote||!current(p,s)||s.chosen&&s.chosen!==quoteId)return {code:'denied'};
    const key=actor(s.identity);if(s.busy||inFlight.has(key))return {code:'busy'};
    // A repeat of the exact intent is a settlement read, never a second write.
    if(s.chosen){
      if(!['unknown','purchased'].includes(s.result))return {code:s.result||'unknown'};
      s.busy=true;inFlight.add(key);
      try{const result=await settle(p,quoteId);return current(p,s)&&result.code==='settled'?{code:'replayed',receipt:result.receipt}:{code:'unknown'};}
      finally{s.busy=false;inFlight.delete(key);}
    }
    s.chosen=quoteId;s.busy=true;s.result='unknown';inFlight.add(key);
    try{
      const db=await connection();if(!current(p,s))return {code:'denied'};
      const result=await purchaseAt(db,{...s.identity,orderKey:'purchase:dealer:'+quoteId,model:quote.model,expectedPrice:quote.price},s.dealer.point,()=>current(p,s));
      s.result=result.code==='purchased'||result.code==='replayed'?'purchased':result.code;
      return current(p,s)?result:{code:'unknown'};
    }catch(_){return {code:'unknown'};}
    finally{s.busy=false;inFlight.delete(key);}
  }
  return {open,buy,settle,recover,ack,close:p=>sessions.delete(p)};
}
module.exports={normalizeLocations,createDealerSession};
