'use strict';
// Closed host/CEF endpoint adapter. Does not register remotes, create a browser,
// choose station data, obtain focus, migrate the DB or enable a production flag.
const {randomBytes}=require('crypto');
const {createNativeStationHost}=require('./native-station-host');
const {createRefuelBridge}=require('../../../client_packages/regal/refuel/bridge');
const NS='regal:refuelUI:',MAX=64,RAW_LIMIT=16000;
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const token=x=>typeof x==='string'&&x.length===32&&/^[0-9a-f]{32}$/.test(x);
const endpoints=new WeakSet();
function valid(action,args){
  if(action==='close'||action==='refresh')return args.length===0;
  if(action==='quote')return args.length===2&&['Regular','Plus','Premium','Diesel'].includes(args[0])&&Number.isInteger(args[1])&&args[1]>0&&args[1]<=2147483647;
  return (action==='pay'||action==='recover')&&args.length===1&&typeof args[0]==='string'&&args[0].length<=16&&/^[1-9][0-9]*$/.test(args[0]);
}
function createRefuelUiHost(mp,config={}){
  const {getSelectedIdentity,transport,uiAccepted,nativeReadAccepted,durableIntents,now=clock}=config;
  if(uiAccepted!==true||nativeReadAccepted!==true||durableIntents!==true||typeof getSelectedIdentity!=='function'||typeof now!=='function'||
    !transport||['isCurrent','isReady','emit','retire'].some(k=>typeof transport[k]!=='function')||typeof mp?.players?.at!=='function'||typeof mp.players.exists!=='function')throw TypeError('Missing accepted private refuel UI transport');
  let active=true;const bindings=new Map();
  function native(p,id){return obj(p)&&Number.isSafeInteger(id)&&id>=0&&p.id===id&&mp.players.at(id)===p&&mp.players.exists(p)===true&&p.id===id;}
  function sameIdentity(s){const i=getSelectedIdentity(s.player);return i===s.identity&&i.owner===s.owner&&i.characterId===s.characterId;}
  function live(s){
    if(!active||!s||s.closed||s.revoked||bindings.get(s.player)!==s)return false;
    try{
      const p=s.player,t=now();
      if(!Number.isSafeInteger(t)||t<s.last||!native(p,s.id)||!sameIdentity(s)||
        transport.isCurrent(p,s.lease,s.endpoint)!==true||transport.isReady(p,s.lease,s.endpoint)!==true||
        !native(p,s.id)||!sameIdentity(s)||transport.isCurrent(p,s.lease,s.endpoint)!==true||bindings.get(p)!==s||s.closed||s.revoked||!sameIdentity(s))throw Error('scope');
      s.last=t;return true;
    }catch(_err){s.revoked=true;return false;}
  }
  function retire(s){
    if(!s||s.closed)return false;s.closed=true;
    if(bindings.get(s.player)===s)bindings.delete(s.player);
    // Bridge retires only its exact server station id; durable intent survives
    // unknown payment. Transport must target this exact old endpoint/lease.
    try{s.bridge?.close();}catch(_err){}
    try{transport.retire(s.player,s.lease,s.endpoint,s.generation);}catch(_err){}
    return true;
  }
  function observed(p){const s=bindings.get(p);return live(s)?s.identity:null;}
  const host=createNativeStationHost(mp,{...config,getIdentity:observed,now,durableIntents:true,onInvalidate:p=>retire(bindings.get(p))});
  function open(p,lease,endpoint,...extra){
    if(extra.length||!active||bindings.size>=MAX||!obj(p)||!obj(lease)||!obj(endpoint)||endpoints.has(endpoint)||bindings.has(p))return null;
    let id,identity,owner,characterId,t;try{id=p.id;identity=getSelectedIdentity(p);if(!obj(identity))return null;owner=identity.owner;characterId=identity.characterId;t=now();if(typeof owner!=='string'||owner.length<1||owner.length>128||typeof characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(characterId)||/\s/.test(characterId)||Number(characterId)>2147483647||!Number.isSafeInteger(t)||t<0||!native(p,id)||transport.isCurrent(p,lease,endpoint)!==true||transport.isReady(p,lease,endpoint)!==true||getSelectedIdentity(p)!==identity||identity.owner!==owner||identity.characterId!==characterId)return null;}catch(_err){return null;}
    const s={player:p,id,identity,owner,characterId,lease,endpoint,generation:randomBytes(16).toString('hex'),last:t,busy:false,ready:false,closed:false,revoked:false};
    bindings.set(p,s);endpoints.add(endpoint);
    function emit(name,...args){if(!live(s)||transport.emit(p,lease,endpoint,NS+name,s.generation,...args)!==true||!live(s))throw Error('Stale refuel endpoint');}
    try{
      s.bridge=createRefuelBridge({station:host,player:p,identity:observed,now,durableRecovery:true,emit:state=>{
        if(s.closed)return;const raw=JSON.stringify(state);if(typeof raw!=='string'||raw.length>RAW_LIMIT)throw Error('Refuel DTO exceeds CEF bound');emit('state',raw);
      }});
      emit('bind');
    }catch(_err){retire(s);return null;}
    function exact(source,g){if(source!==endpoint||!token(g)||g!==s.generation)return false;if(!live(s)){retire(s);return false;}return true;}
    async function work(fn){if(s.busy||!live(s))return false;s.busy=true;try{const result=await fn();if(!live(s)){retire(s);return false;}return result===true;}catch(_err){retire(s);return false;}finally{s.busy=false;}}
    async function ready(source,g,...args){if(args.length||!exact(source,g)||s.ready)return false;s.ready=true;return work(()=>s.bridge.open());}
    async function command(source,g,action,...args){
      if(!valid(action,args)||!exact(source,g))return false;
      if(action==='close')return retire(s);
      if(!s.ready||s.busy)return false;
      return work(()=>s.bridge.command(action,...args));
    }
    function close(source,...args){return args.length===0&&source===endpoint&&retire(s);}
    return Object.freeze({ready,command,close});
  }
  function pulse(){for(const s of bindings.values())if(!live(s))retire(s);}
  function invalidate(player){host.invalidate(player);}
  function dispose(){if(!active)return;active=false;for(const s of bindings.values())retire(s);host.dispose();}
  return Object.freeze({open,pulse,invalidate,dispose});
}
module.exports={createRefuelUiHost};
