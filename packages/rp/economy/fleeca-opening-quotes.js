'use strict';
// Private server-only bridge. No remotes, clock defaults, schema preparation,
// public account provisioning or automatic payment.
const {randomBytes}=require('crypto');
const {createFleecaAccess}=require('./fleeca-access');
const {quoteOpening,openWithCardAt,readCardOpeningReceipt}=require('./fleeca');
const key=v=>typeof v==='string'&&/^bank:open:[0-9a-f]{32}$/.test(v)&&v.length===42;
const object=p=>p&&typeof p==='object';
function createOpeningQuotes(config){
  const {db,getPolicy,getSelectedIdentity}=config||{};
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||typeof getPolicy!=='function')throw new TypeError('Invalid opening quotes');
  const access=createFleecaAccess(config),sessions=new WeakMap(),pendingPlayers=new WeakSet(),pendingActors=new Set();
  function policy(){try{return getPolicy();}catch(_){return null;}}
  function identity(player){
    try{
      const i=getSelectedIdentity(player);
      return object(i)&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
        typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&!/\s/.test(i.characterId)&&Number(i.characterId)<=2147483647?i:null;
    }catch(_){return null;}
  }
  const actor=t=>JSON.stringify([t.owner,t.characterId]);
  function issue(player,siteId,tariff,...extra){
    if(extra.length||!object(player)||!['standard','premium','luxury'].includes(tariff))return {code:'invalid'};
    if(pendingPlayers.has(player))return {code:'busy'};
    const p=policy(),quote=quoteOpening(p,tariff);
    if(!quote)return {code:'denied'};
    const bound=access.bind(player,siteId,'open-card');
    if(!bound||bound.terms.kind!=='branch')return {code:'denied'};
    if(pendingActors.has(actor(bound.terms)))return {code:'busy'};
    const operationKey='bank:open:'+randomBytes(16).toString('hex');
    const terms=Object.freeze({owner:bound.terms.owner,characterId:bound.terms.characterId,branchId:bound.terms.siteId,operationKey,...quote});
    sessions.set(player,{terms,policy:p,bound,claimed:false,revoked:false});
    return Object.freeze({code:'quoted',operationKey,branchId:terms.branchId,...quote});
  }
  function current(player,s){
    if(sessions.get(player)!==s||s.revoked)return false;
    if(policy()!==s.policy||!s.bound.current()){s.revoked=true;return false;}
    return true;
  }
  async function payInternal(player,operationKey,attemptToken,...extra){
    if(extra.length||!object(player)||!key(operationKey))return {code:'invalid'};
    const s=sessions.get(player);
    if(!s||s.terms.operationKey!==operationKey)return {code:'denied'};
    const owner=actor(s.terms);
    if(pendingPlayers.has(player)||pendingActors.has(owner)||pendingActors.size>=4)return {code:'busy'};
    if(s.claimed)return {code:'unknown'};
    if(!current(player,s))return {code:'denied'};
    s.claimed=true;pendingPlayers.add(player);pendingActors.add(owner);
    try{return await openWithCardAt(db,s.policy,s.terms,()=>current(player,s),attemptToken);}
    catch(_){return {code:'unknown'};}
    finally{pendingPlayers.delete(player);pendingActors.delete(owner);}
  }
  function pay(player,operationKey,...extra){return payInternal(player,operationKey,undefined,...extra);}
  function payReserved(player,operationKey,attemptToken,...extra){
    if(typeof attemptToken!=='string'||!/^[0-9a-f]{32}$/.test(attemptToken)||attemptToken.length!==32)return {code:'invalid'};
    return payInternal(player,operationKey,attemptToken,...extra);
  }
  async function recover(player,operationKey,...extra){
    if(extra.length||!object(player)||!key(operationKey))return {code:'invalid'};
    const i=identity(player);
    if(!i)return {code:'denied'};
    const owner=i.owner,characterId=i.characterId;
    try{
      const receipt=await readCardOpeningReceipt(db,{owner,characterId,operationKey}),after=identity(player);
      return after===i&&after.owner===owner&&after.characterId===characterId&&receipt?{code:'settled',receipt}:{code:'unknown'};
    }catch(_){return {code:'unknown'};}
  }
  function invalidate(player){if(object(player)){sessions.delete(player);access.invalidate(player);}}
  return Object.freeze({available:access.available,issue,pay,payReserved,recover,invalidate});
}
module.exports={createOpeningQuotes};
