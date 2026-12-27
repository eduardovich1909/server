'use strict';
// Closed server adapter. No remotes, native defaults, installation or UI.
// Explicit actual owned-driver observer + native eligibility verifier required.
const {randomBytes}=require('crypto');
const {createTypedFuelSnapshot}=require('./fuel-snapshot');
const {createTypedPaymentQuotes}=require('./typed-fuel-quotes');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const {recoverTypedStationReceipt}=require('./typed-refuel');
const {createTypedRefuelIntents}=require('./typed-refuel-intents');
const TTL=30000,MAX_PENDING=4,clock=()=>Number(process.hrtime.bigint()/1000000n);
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
const player=p=>p&&typeof p==='object';
const actor=s=>JSON.stringify([s.owner,s.characterId]);
function createTypedStationSession(config){
  const {locations,readDriver,getIdentity,canRefuel,db,now=clock,durableIntents=false}=config,stations=normalizeStationLocations(locations);
  if(!stations||typeof readDriver!=='function'||typeof getIdentity!=='function'||typeof canRefuel!=='function'||typeof now!=='function')throw new TypeError('Invalid typed station session');
  function selected(p){
    try{
      const i=getIdentity(p);
      if(!i||typeof i!=='object'||typeof i.owner!=='string'||i.owner.length<1||i.owner.length>128||
        typeof i.characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(i.characterId)||/\s/.test(i.characterId)||Number(i.characterId)>2147483647)return null;
      return {identity:i,owner:i.owner,characterId:i.characterId};
    }catch(_err){return null;}
  }
  function gatedDriver(p){
    try{
      const d=readDriver(p),i=selected(p);
      if(!d||!i||d.identity!==i.identity||canRefuel(p,d)!==true)return null;
      const after=selected(p);return after&&after.identity===i.identity&&after.owner===i.owner&&after.characterId===i.characterId?d:null;
    }catch(_err){return null;}
  }
  const intents=durableIntents===true?createTypedRefuelIntents(db):null;
  const observe=createStationObserver(stations,gatedDriver);
  const sessions=new WeakMap(),discovered=new WeakMap(),pending=new WeakSet(),actors=new Set();
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}}
  function invalidate(p){sessions.delete(p);snapshot.close(p);quotes.close(p);}
  function current(p,s,observation=observe(p)){
    const t=time();
    if(sessions.get(p)!==s||t===null||t<s.lastTime||t>=s.deadline||!sameStationDriver(observation,s)){
      if(sessions.get(p)===s)invalidate(p);
      return false;
    }
    s.lastTime=t;return true;
  }
  // All inner reads/transactions use the same additional session/native gate.
  const scopedDriver=p=>{
    const s=sessions.get(p),d=gatedDriver(p);
    return s&&current(p,s,createStationObserver(stations,()=>d)(p))?d:null;
  };
  const snapshot=createTypedFuelSnapshot({...config,readDriver:scopedDriver,now}),quotes=createTypedPaymentQuotes({...config,readDriver:scopedDriver,now});
  function busy(p,k){return pending.has(p)||actors.has(k)||actors.size>=MAX_PENDING;}
  function begin(p,k){pending.add(p);actors.add(k);}
  function finish(p,k){pending.delete(p);actors.delete(k);}
  async function open(p,...extra){
    if(extra.length||!player(p))return {code:'invalid'};
    const d=observe(p),t=time();if(!d||t===null)return {code:'denied'};
    const k=actor(d);if(busy(p,k))return {code:'busy'};
    const previous=sessions.get(p);if(previous?.unknown&&current(p,previous))return {code:'unknown'};
    invalidate(p);
    const s={...d,sessionId:randomBytes(16).toString('hex'),lastTime:t,deadline:t+TTL,quoteId:null,unknown:false};
    sessions.set(p,s);begin(p,k);
    try{
      if(intents){const gate=await intents.pending(s,()=>current(p,s));if(!current(p,s))return {code:'denied'};if(gate.code!=='clear'){invalidate(p);return gate;}}
      const result=await snapshot.read(p);
      if(!current(p,s))return {code:'denied'};
      if(result.code!=='ready'){invalidate(p);return result;}
      return {code:'opened',sessionId:s.sessionId,snapshot:result};
    }catch(_err){invalidate(p);return {code:'unavailable'};}
    finally{finish(p,k);}
  }
  function resolve(p,id){
    if(!player(p)||!token(id))return null;
    const s=sessions.get(p);return s&&s.sessionId===id&&current(p,s)?s:null;
  }
  async function run(p,id,callback,mutation=false){
    const s=resolve(p,id);if(!s)return {code:'denied'};
    const k=actor(s);if(busy(p,k))return {code:'busy'};
    begin(p,k);
    try{
      const result=await callback(s);
      return current(p,s)?result:{code:mutation?'unknown':'denied'};
    }catch(_err){return {code:mutation?'unknown':'unavailable'};}
    finally{finish(p,k);}
  }
  function refresh(p,id,...extra){
    if(extra.length)return Promise.resolve({code:'invalid'});
    return run(p,id,()=>snapshot.read(p));
  }
  function quote(p,id,type,quantityMl,...extra){
    if(extra.length)return Promise.resolve({code:'invalid'});
    return run(p,id,async s=>{
      if(s.unknown)return {code:'unknown'};
      s.quoteId=null;quotes.close(p);
      if(intents){const gate=await intents.pending(s,()=>current(p,s));if(gate.code!=='clear')return gate;}
      const q=await quotes.issue(p,type,quantityMl);
      if(q.code==='quoted'){
        s.quoteId=q.quoteId;
        // The nested quote cannot extend the original station lease.
        // Project the actual last admissible time, not the inner TTL alone.
        return {...q,expiresAt:Math.min(q.expiresAt,s.deadline)};
      }
      return q;
    });
  }
  function pay(p,id,quoteId,...extra){
    if(extra.length||!token(quoteId))return Promise.resolve({code:'invalid'});
    return run(p,id,async s=>{
      if(s.unknown)return {code:'unknown'};
      if(s.quoteId!==quoteId)return {code:'denied'};
      s.quoteId=null;s.unknown=quoteId;
      const result=await quotes.pay(p,quoteId);
      if(result.code!=='unknown')s.unknown=false;
      if(result.receipt){const {model,stationId,...receipt}=result.receipt;return {...result,receipt};}
      return result;
    },true);
  }
  // Recovery survives leaving station/reconnect; exact token and trusted
  // selected identity only. No price/model/vehicle supplied by a client.
  async function recover(p,quoteId,...extra){
    if(extra.length||!player(p)||!token(quoteId))return {code:'invalid'};
    const i=selected(p),start=time();if(!i||start===null)return {code:'denied'};
    const k=actor(i);if(busy(p,k))return {code:'busy'};begin(p,k);
    try{
      const r=await recoverTypedStationReceipt(db,i,quoteId),after=selected(p),end=time();
      if(!after||after.identity!==i.identity||after.owner!==i.owner||after.characterId!==i.characterId||end===null||end<start||end-start>=8000)return {code:'denied'};
      if(!r)return {code:'unknown'};
      const s=sessions.get(p);if(s&&s.identity===i.identity&&s.unknown===quoteId)s.unknown=false;
      const {model,stationId,...receipt}=r;
      return {code:'settled',receipt};
    }catch(_err){return {code:'unknown'};}
    finally{finish(p,k);}
  }
  async function recoveryRead(p,method,row){
    if(!intents||!player(p))return {code:'unavailable'};
    const i=selected(p),start=time();if(!i||start===null)return {code:'denied'};
    if(method!=='discover'){const cap=discovered.get(row);if(!cap||cap.player!==p||cap.identity!==i.identity)return {code:'denied'};}
    const k=actor(i);if(busy(p,k))return {code:'busy'};begin(p,k);
    let last=start,revoked=false;
    const guard=()=>{const after=selected(p),t=time();
      if(revoked||!after||after.identity!==i.identity||after.owner!==i.owner||after.characterId!==i.characterId||t===null||t<last||t-start>=8000){revoked=true;return false;}
      last=t;return true;};
    try{const r=method==='discover'?await intents.discover(i,guard):await (method==='original'?intents.recoverOriginal(i,row,guard):intents.recoverDiscovered(i,row,guard));
      if(!guard())return {code:'denied'};
      if(r.code==='discovered')discovered.set(r.recovery,{player:p,identity:i.identity});
      if(r.code==='settled'){
        const s=sessions.get(p);if(s&&s.identity===i.identity&&'typedrefuel:station:'+s.unknown===r.operationKey)s.unknown=false;
        const {model,stationId,...receipt}=r.receipt;return {code:'settled',historical:true,receipt};
      }
      if(r.code==='released'){const s=sessions.get(p);if(s&&s.identity===i.identity&&'typedrefuel:station:'+s.unknown===r.operationKey)s.unknown=false;return {code:'released'};}
      return r;
    }catch(_err){return {code:'unknown'};}finally{finish(p,k);}
  }
  function discoverRecovery(p,...extra){return extra.length?Promise.resolve({code:'invalid'}):recoveryRead(p,'discover');}
  function recoverDiscovered(p,row,...extra){return extra.length||!row||typeof row!=='object'?Promise.resolve({code:'invalid'}):recoveryRead(p,'recover',row);}
  function recoverOriginal(p,row,...extra){return extra.length||!row||typeof row!=='object'?Promise.resolve({code:'invalid'}):recoveryRead(p,'original',row);}
  function close(p,id,...extra){
    if(extra.length||!player(p)||!token(id)||sessions.get(p)?.sessionId!==id)return false;
    invalidate(p);return true;
  }
  return {open,refresh,quote,pay,recover,close,invalidate,...(intents?{discoverRecovery,recoverDiscovered,recoverOriginal}:{})};
}
module.exports={createTypedStationSession};
