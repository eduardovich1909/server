'use strict';
// Private nonredeemable assessment only. An initial paid issuance is real
// payment evidence, not proof of current card access. No renewal pay source,
// game clock, actual entitlement duration, default policy or money writes.
const {readCardOpeningReceipt,readCardBillingState}=require('./fleeca');
const MAX=9007199254740991n,LONG_MAX=9223372036854775807n;
const policies=new WeakSet(),evidencePolicies=new WeakMap();
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const integer=(v,max,zero=false)=>typeof v==='string'&&
  (zero&&v==='0'||/^[1-9][0-9]{0,18}$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=max);
const tick=v=>integer(v,LONG_MAX,true);
const identity=v=>object(v)&&typeof v.owner==='string'&&v.owner.length>=1&&v.owner.length<=128&&integer(v.characterId,2147483647n);
const openingKey=v=>typeof v==='string'&&/^bank:open:[a-zA-Z0-9_.:-]{1,86}$/.test(v)&&!/\s/.test(v);
const operations=Object.freeze([]);
function createCardEntitlementPolicy(input){
  if(!object(input)||!id(input.version)||!id(input.timeBasis)||!id(input.evidenceSource)||
    input.initialCoverage!=='explicit-window'||input.renewalCoverage!=='unsupported')return null;
  const p=Object.freeze({version:input.version,timeBasis:input.timeBasis,evidenceSource:input.evidenceSource,
    initialCoverage:input.initialCoverage,renewalCoverage:input.renewalCoverage});
  policies.add(p);return p;
}
// A trusted source explicitly declares a candidate initial window. This is
// shape validation, not entitlement provenance or actual time verification.
function createInitialCardEvidence(policy,input){
  if(!policies.has(policy)||!identity(input)||input.policyVersion!==policy.version||input.timeBasis!==policy.timeBasis||
    input.evidenceSource!==policy.evidenceSource||input.source!=='paid-initial'||!integer(input.accountNumber,LONG_MAX)||
    !openingKey(input.operationKey)||!['standard','premium','luxury'].includes(input.tariff)||!id(input.openingPolicyVersion)||
    !integer(input.initialFee,MAX)||!id(input.windowId)||!tick(input.startTick)||!tick(input.endTick)||
    BigInt(input.startTick)>=BigInt(input.endTick))return null;
  const e=Object.freeze({owner:input.owner,characterId:input.characterId,policyVersion:input.policyVersion,timeBasis:input.timeBasis,
    evidenceSource:input.evidenceSource,source:input.source,accountNumber:input.accountNumber,operationKey:input.operationKey,
    tariff:input.tariff,openingPolicyVersion:input.openingPolicyVersion,initialFee:input.initialFee,
    windowId:input.windowId,startTick:input.startTick,endTick:input.endTick});
  evidencePolicies.set(e,policy);return e;
}
function createCardAccessAssessment(config){
  const {db,getSelectedIdentity,getPolicy,readEvidence,readClock}=config||{};
  if(!db||typeof db.query!=='function'||[getSelectedIdentity,getPolicy,readEvidence,readClock].some(f=>typeof f!=='function'))
    throw new TypeError('Invalid card access assessment');
  const pending=new WeakMap(),actors=new Set();
  function observe(player){
    try{
      const i=getSelectedIdentity(player),p=getPolicy();
      if(!identity(i)||!policies.has(p))return null;
      const e=readEvidence(player,i),clock=readClock();
      if(evidencePolicies.get(e)!==p||e.owner!==i.owner||e.characterId!==i.characterId||
        !clock||clock.timeBasis!==p.timeBasis||!tick(clock.tick))return null;
      return {identity:i,policy:p,evidence:e,tick:clock.tick,owner:i.owner,characterId:i.characterId};
    }catch(_){return null;}
  }
  function current(player,s){
    if(pending.get(player)!==s||s.revoked)return false;
    const d=observe(player);
    if(!d||d.identity!==s.identity||d.policy!==s.policy||d.evidence!==s.evidence||
      d.owner!==s.owner||d.characterId!==s.characterId||BigInt(d.tick)<BigInt(s.tick)){
      s.revoked=true;return false;
    }
    s.tick=d.tick;return true;
  }
  async function inspect(player,...extra){
    if(extra.length||!object(player))return {code:'invalid'};
    if(pending.has(player))return {code:'busy'};
    const s=observe(player);
    if(!s)return {code:'unverified'};
    const actor=JSON.stringify([s.owner,s.characterId]);
    if(actors.has(actor)||actors.size>=4)return {code:'busy'};
    actors.add(actor);pending.set(player,s);
    try{
      const e=s.evidence,p={owner:s.owner,characterId:s.characterId};
      if(!current(player,s))return {code:'denied'};
      const receipt=await readCardOpeningReceipt(db,{...p,operationKey:e.operationKey});
      if(!current(player,s))return {code:'denied'};
      if(!receipt||receipt.accountNumber!==e.accountNumber||receipt.tariff!==e.tariff||
        receipt.policyVersion!==e.openingPolicyVersion||receipt.initialFee!==e.initialFee)return {code:'unverified'};
      const billing=await readCardBillingState(db,p);
      if(!current(player,s))return {code:'denied'};
      if(!billing||billing.accountNumber!==e.accountNumber||
        billing.kind==='quoted'&&billing.tariff!==e.tariff)return {code:'unverified'};
      const inside=BigInt(s.tick)>=BigInt(e.startTick)&&BigInt(s.tick)<BigInt(e.endTick);
      return Object.freeze({code:'assessed',accountNumber:e.accountNumber,tariff:e.tariff,paidInitialVerified:true,
        renewalPaidVerified:false,currentCardAccess:'unverified',clockVerified:false,settlementAllowed:false,active:false,
        policyVersion:e.policyVersion,timeBasis:e.timeBasis,evidenceSource:e.evidenceSource,windowId:e.windowId,
        startTick:e.startTick,endTick:e.endTick,observedTick:s.tick,declaredWindowStatus:inside?'inside':'outside',
        billingQuoteStatus:billing.kind,operations});
    }catch(_){return {code:'unavailable'};}
    finally{pending.delete(player);actors.delete(actor);}
  }
  function invalidate(player){const s=object(player)?pending.get(player):null;if(s)s.revoked=true;}
  return Object.freeze({inspect,invalidate});
}
module.exports={createCardEntitlementPolicy,createInitialCardEvidence,createCardAccessAssessment};
