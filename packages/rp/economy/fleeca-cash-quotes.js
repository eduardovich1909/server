'use strict';
// Closed trusted server adapter. Existing ledgers represent principal only;
// intentionally refuse any nonzero or unknown fee, cumulative limit, card
// assessment or unapproved authority. No native/public caller or defaults.
const {randomBytes}=require('crypto');
const {createFleecaAccess}=require('./fleeca-access');
const {readCashMoveAccount,readCardOpeningReceipt,readPendingCashMoveIntent,settleCashMoveIntent,recoverCashMoveIntent}=require('./fleeca');
const object=p=>p&&typeof p==='object';
const amount=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&BigInt(v)<=9007199254740991n;
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v);
const operation=v=>typeof v==='string'&&/^bank:cash:[0-9a-f]{32}$/.test(v);
const fields=['owner','characterId','accountNumber','tariff','openingOperationKey','openingPolicyVersion','initialFee','policyVersion','entitlementProofId',
  'siteId','siteKind','kind','amount','fee','maxAmount','limitBasis','currentAccess','settlementAllowed'];
function approved(p,request){
  return object(p)&&Object.isFrozen(p)&&p.currentAccess===true&&p.settlementAllowed===true&&p.fee==='0'&&
    p.limitBasis==='single-operation'&&amount(p.maxAmount)&&BigInt(request.amount)<=BigInt(p.maxAmount)&&
    id(p.policyVersion)&&id(p.entitlementProofId)&&id(p.openingPolicyVersion)&&amount(p.initialFee)&&
    typeof p.openingOperationKey==='string'&&/^bank:open:[a-zA-Z0-9_.:-]{1,86}$/.test(p.openingOperationKey)&&
    Object.keys(request).every(k=>p[k]===request[k]);
}
function createCashMoveQuotes(config={}){
  const {db,getAuthorization,getConsent,getSelectedIdentity}=config;
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||[getAuthorization,getConsent,getSelectedIdentity].some(x=>typeof x!=='function'))
    throw TypeError('Invalid closed cash movement contract');
  const access=createFleecaAccess(config),sessions=new WeakMap(),busyPlayers=new WeakSet(),actors=new Set();
  function policy(player,request){try{return getAuthorization(player,Object.freeze({...request}));}catch(_){return null;}}
  function consent(player,s){try{const p=getConsent(player,s.quote);return object(p)&&p.operationKey===s.terms.operationKey?p:null;}catch(_){return null;}}
  const actor=p=>JSON.stringify([p.owner,p.characterId]);
  function current(player,s){
    if(sessions.get(player)!==s||s.revoked||!s.bound.current()||s.authorization&&(policy(player,s.request)!==s.authorization||!fields.every(k=>s.authorization[k]===s.approved[k]))||s.consent&&consent(player,s)!==s.consent){
      s.revoked=true;return false;
    }
    return true;
  }
  async function issue(player,siteId,kind,value,...extra){
    if(extra.length||!object(player)||typeof siteId!=='string'||!['deposit','withdraw'].includes(kind)||!amount(value))return {code:'invalid'};
    if(busyPlayers.has(player))return {code:'busy'};
    const bound=access.bind(player,siteId,'account-access');if(!bound)return {code:'denied'};
    const {owner,characterId,kind:siteKind}=bound.terms,a=actor(bound.terms);
    if(actors.has(a)||actors.size>=4)return {code:'busy'};
    const s={bound,claimed:false,revoked:false};sessions.set(player,s);busyPlayers.add(player);actors.add(a);
    try{
      const row=await readCashMoveAccount(db,{owner,characterId});
      if(!current(player,s)||!row||row.code!=='card_access_unverified')return {code:'denied'};
      const pending=await readPendingCashMoveIntent(db,{owner,characterId});
      if(!current(player,s))return {code:'denied'};
      if(pending)return {code:'recoveryRequired',operationKey:pending.operationKey};
      const request={owner,characterId,accountNumber:row.accountNumber,tariff:row.tariff,siteId,siteKind,kind,amount:value};
      const authorization=policy(player,request);
      if(!approved(authorization,request))return {code:'denied'};
      s.request=request;s.authorization=authorization;s.approved=Object.freeze(Object.fromEntries(fields.map(k=>[k,authorization[k]])));
      const card=await readCardOpeningReceipt(db,{owner,characterId,operationKey:authorization.openingOperationKey});
      if(!current(player,s)||!card||card.accountNumber!==row.accountNumber||card.tariff!==row.tariff||
        card.policyVersion!==authorization.openingPolicyVersion||card.initialFee!==authorization.initialFee)return {code:'denied'};
      const operationKey='bank:cash:'+randomBytes(16).toString('hex');
      s.terms=Object.freeze({...s.approved,operationKey});
      s.quote=Object.freeze({code:'quoted',operationKey,siteId,siteKind,kind,amount:value,fee:'0',policyVersion:authorization.policyVersion});
      return s.quote;
    }catch(_){return {code:'unavailable'};}finally{busyPlayers.delete(player);actors.delete(a);}
  }
  async function pay(player,k,...extra){
    if(extra.length||!object(player)||!operation(k))return {code:'invalid'};
    const s=sessions.get(player);
    if(!s||!s.terms||s.terms.operationKey!==k)return {code:'denied'};
    if(s.claimed)return {code:'recoveryRequired'};
    const a=actor(s.terms);
    if(busyPlayers.has(player)||actors.has(a)||actors.size>=4)return {code:'busy'};
    if(!current(player,s))return {code:'denied'};
    const proof=consent(player,s);if(!proof)return {code:'denied'};
    s.consent=proof;s.claimed=true;busyPlayers.add(player);actors.add(a);
    try{return await settleCashMoveIntent(db,s.terms,()=>current(player,s));}
    catch(_){return {code:'unknown'};}finally{busyPlayers.delete(player);actors.delete(a);}
  }
  async function recover(player,k,...extra){
    if(extra.length||!object(player)||!operation(k))return {code:'invalid'};
    let i;try{i=getSelectedIdentity(player);}catch(_){return {code:'denied'};}
    if(!object(i))return {code:'denied'};
    const owner=i.owner,characterId=i.characterId;
    return recoverCashMoveIntent(db,{owner,characterId,operationKey:k},()=>{
      const now=getSelectedIdentity(player);return now===i&&now.owner===owner&&now.characterId===characterId;
    });
  }
  function invalidate(player){if(object(player)){sessions.delete(player);access.invalidate(player);}}
  return Object.freeze({issue,pay,recover,invalidate});
}
module.exports={createCashMoveQuotes};
