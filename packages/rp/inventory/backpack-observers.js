'use strict';
// Closed server-side publication only: no events, inventory mutation, or
// native object creation. The exact selected actor and a fresh durable read
// authorize short-lived cosmetic metadata, not ownership or visible geometry.
const {randomBytes}=require('crypto');
const KEY='regal:backpack:observer',TTL=10000,RENEW=5000;
const version=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,18})$/.test(v)&&(v.length<19||v<='9223372036854775807');
const identity=i=>i&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
  typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&Number(i.characterId)<=2147483647;
const hash=n=>Number.isInteger(n)&&n>=-2147483648&&n<=4294967295?n>>>0:null;
function createBackpackObservers(mp,{getIdentity,read,modelHash,now=()=>Number(process.hrtime.bigint()/1000000n),limit=128}={}){
  if(typeof getIdentity!=='function'||typeof read!=='function'||typeof now!=='function'||
    hash(modelHash)===null||hash(modelHash)===0||!Number.isInteger(limit)||limit<1||limit>256||
    typeof mp?.players?.exists!=='function'||typeof mp.players.at!=='function')throw TypeError('Invalid backpack observer profile');
  const records=new Map();let last=-Infinity;
  function time(){
    try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-TTL)return null;last=t;return t;}
    catch(_){return null;}
  }
  function exact(p,nativeId){
    try{
      if(!p||!Number.isSafeInteger(p.id)||p.id<0)return null;
      if(nativeId!==undefined&&p.id!==nativeId)return false;
      const exists=mp.players.exists(p);
      if(exists===false)return false;
      if(exists!==true)return null;
      const same=mp.players.at(p.id);return same===p?true:same?false:null;
    }catch(_){return null;}
  }
  function eligible(p,i,dimension){
    try{return identity(i)&&exact(p)===true&&getIdentity(p)===i&&hash(p.model)===hash(modelHash)&&
      Number.isFinite(p.health)&&p.health>0&&Number.isSafeInteger(p.dimension)&&p.dimension>=0&&
      (dimension===undefined||p.dimension===dimension)&&[p.position.x,p.position.y,p.position.z].every(Number.isFinite);}
    catch(_){return false;}
  }
  function write(p,value,nativeId){
    try{
      if(exact(p,nativeId)!==true||typeof p.setVariable!=='function'||typeof p.getVariable!=='function')return false;
      if(p.getVariable(KEY)===value)return exact(p,nativeId)===true;
      if(exact(p,nativeId)!==true)return false;
      return p.setVariable(KEY,value)!==false&&exact(p,nativeId)===true&&p.getVariable(KEY)===value;
    }catch(_){return false;}
  }
  function clear(p,r){
    // Never touch a replacement entity, even when it reuses a numeric ID.
    const e=exact(p,r.nativeId);
    const cleared=e===false||e===true&&write(p,'',r.nativeId);
    if(cleared&&!r.pending&&records.get(p)===r)records.delete(p);
    return cleared?'inactive':'unavailable';
  }
  function revoke(p,expected){
    const r=records.get(p);if(!r)return 'inactive';
    if(expected!==undefined&&r.identity!==expected)return 'denied';
    r.revoked=true;r.queued=false;return clear(p,r);
  }
  function current(p,r){
    try{return records.get(p)===r&&!r.revoked&&r.identity.owner===r.owner&&r.identity.characterId===r.characterId&&
      exact(p,r.nativeId)===true&&eligible(p,r.identity,r.dimension);}
    catch(_){return false;}
  }
  async function refresh(p,i){
    let r=records.get(p);
    const t=time();
    if(t===null||!eligible(p,i)){
      if(r&&(t===null||!current(p,r)))revoke(p,r.identity);return 'denied';
    }
    if(r&&(r.identity!==i||!current(p,r))){
      revoke(p);
      if(records.has(p))return 'unavailable';r=null;
    }
    if(r?.pending){
      // Bound overlapping host requests. Superseded reads cannot publish;
      // the next pulse takes one fresh read, never an unbounded read queue.
      r.queued=true;return 'busy';
    }
    if(!r){
      // A durable character cannot have two observer publications even if
      // another native entity claims its selected scope during replacement.
      for(const [other,old] of records){
        if(other===p||old.characterId!==i.characterId)continue;
        if(!current(other,old))revoke(other,old.identity);
        if(records.has(other))return 'busy';
      }
      if(records.size>=limit)return 'capacity';
      // Reserve before reading; a failed cleanup remains quarantined.
      r={identity:i,owner:i.owner,characterId:i.characterId,nativeId:p.id,dimension:p.dimension,revision:null,generation:null,heartbeat:0,
        until:null,nextRead:t,pending:null,queued:false,revoked:false};
      records.set(p,r);
    }
    if(r.until!==null&&t>=r.until){revoke(p);return 'unavailable';}
    const pending={deadline:Math.min(t+TTL,r.until??Infinity)};
    r.pending=pending;r.queued=false;
    try{
      const next=await read(r.owner,r.characterId),at=time();
      if(!current(p,r)||at===null||at>=pending.deadline){revoke(p);return 'denied';}
      if(r.queued)return 'busy';
      if(!next||typeof next.equipped!=='boolean'||!version(next.version)||
        r.revision!==null&&BigInt(next.version)<r.revision){revoke(p);return 'unavailable';}
      if(!next.equipped){revoke(p);return 'inactive';}
      r.revision=BigInt(next.version);
      if(r.generation&&at<r.nextRead)return 'published';
      if(!r.generation)r.generation=randomBytes(16).toString('hex');
      if(r.heartbeat>=Number.MAX_SAFE_INTEGER){revoke(p);return 'unavailable';}
      const raw=JSON.stringify({version:1,generation:r.generation,heartbeat:++r.heartbeat,ttlMs:TTL});
      if(!current(p,r)||!write(p,raw,r.nativeId)||!current(p,r)){revoke(p);return 'unavailable';}
      r.until=at+TTL;r.nextRead=at+RENEW;return 'published';
    }catch(_){revoke(p);return 'unavailable';}
    finally{
      if(r.pending===pending)r.pending=null;
      if(r.revoked&&records.get(p)===r)clear(p,r);
    }
  }
  async function pulse(){
    const t=time(),waiting=[];
    for(const [p,r] of records){
      if(r.revoked){clear(p,r);continue;}
      if(t===null||!current(p,r)||r.until!==null&&t>=r.until||r.pending&&t>=r.pending.deadline){revoke(p);continue;}
      if(!r.pending&&(r.queued||t>=r.nextRead))waiting.push(refresh(p,r.identity));
    }
    await Promise.all(waiting);
  }
  return Object.freeze({refresh,pulse,revoke,quit:p=>revoke(p)});
}
module.exports={KEY,createBackpackObservers};
