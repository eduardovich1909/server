'use strict';
// Explicit private native lifecycle only: no new remotes, NPC spawning,
// actual clock/profile, focus system, automatic payment or gameplay boot.
const {createFleecaAccess}=require('./fleeca-access');
const {createBankReadSession}=require('./fleeca-bank-read');
const {createOpeningQuotes}=require('./fleeca-opening-quotes');
const {readAccount,readPendingOpeningIntent,reserveOpeningIntent,reconcileOpeningIntent,releaseOpeningIntent,readPendingTransferIntent,recoverTransferIntent,readPendingCashMoveIntent,recoverCashMoveIntent}=require('./fleeca');
const installed=new WeakSet();
// Bounded per native event bus, retained across host disposal/reinstall in
// the same process. Never evict unresolved payments or infer failure by time.
const unresolvedByEvents=new WeakMap(),MAX_UNRESOLVED=64;
const object=p=>p!==null&&typeof p==='object';
const id=v=>Number.isSafeInteger(v)&&v>=0;
const key=v=>typeof v==='string'&&/^bank:open:[0-9a-f]{32}$/.test(v)&&v.length===42;
const scope=i=>object(i)&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
  typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&!/\s/.test(i.characterId)&&Number(i.characterId)<=2147483647;
const validPool=p=>p&&typeof p.at==='function'&&typeof p.exists==='function';
function createNativeFleecaHost(mp,config={}){
  const {db,locations,getSelectedIdentity,getAccessLease,canUseFleeca,getBranchNpc,readGameTime,getPolicy,getOpeningConsent,nativeReadAccepted}=config;
  const events=mp?.events,players=mp?.players,peds=mp?.peds;
  if(nativeReadAccepted!==true||!events||typeof events.add!=='function'||typeof events.remove!=='function'||installed.has(events)||
    !validPool(players)||!validPool(peds)||[getSelectedIdentity,getAccessLease,canUseFleeca,getBranchNpc,readGameTime,getPolicy,getOpeningConsent].some(f=>typeof f!=='function'))
    throw TypeError('Missing accepted native Fleeca contract');
  let active=true;
  let unresolved=unresolvedByEvents.get(events);
  if(!unresolved){unresolved=new Map();unresolvedByEvents.set(events,unresolved);}
  const sessions=new WeakMap(),revokedLeases=new WeakSet(),transition=new WeakSet(),dead=new WeakSet(),retired=new WeakSet();
  const pending=new WeakMap(),actors=new Set();
  function selected(p){
    try{
      if(!active||!object(p)||transition.has(p)||dead.has(p)||retired.has(p)||!id(p.id)||
        players.at(p.id)!==p||players.exists(p)!==true||!Number.isFinite(p.health)||p.health<=0)return null;
      const identity=getSelectedIdentity(p);return scope(identity)?identity:null;
    }catch(_){return null;}
  }
  function observe(p){
    try{
      const identity=selected(p);if(!identity||p.vehicle)return null;
      const lease=getAccessLease(p);
      if(!object(lease)||revokedLeases.has(lease)||lease.identity!==identity||typeof lease.siteId!=='string'||
        canUseFleeca(p,lease,identity)!==true)return null;
      return {identity,lease,owner:identity.owner,characterId:identity.characterId};
    }catch(_){return null;}
  }
  // The configured NPC registry resolves a real native entity, not supplied
  // coordinates or a client ID. Match both the server pool object and presence.
  function readBranchNpc(siteId){
    try{
      const ped=getBranchNpc(siteId);
      if(!object(ped)||!id(ped.id)||peds.at(ped.id)!==ped||peds.exists(ped)!==true)return null;
      return {entity:ped,position:ped.position,dimension:ped.dimension};
    }catch(_){return null;}
  }
  const access=createFleecaAccess({locations,getSelectedIdentity:p=>observe(p)?.identity,readGameTime,readBranchNpc});
  function clear(p,block){
    const s=sessions.get(p);
    if(block&&s){const ui=presentationLeases.get(p);if(ui)ui.revoke(s.lease);}
    if(s&&block)revokedLeases.add(s.lease);
    sessions.delete(p);access.invalidate(p);bank.invalidate(p);opening.invalidate(p);
    return !!s;
  }
  function consent(p,s){
    try{
      const proof=getOpeningConsent(p,s.quote,s.lease,s.identity);
      return object(proof)&&proof.operationKey===s.quote.operationKey?proof:null;
    }catch(_){return null;}
  }
  function current(p){
    const s=sessions.get(p);if(!s)return null;
    const a=observe(p);
    if(!a||a.identity!==s.identity||a.lease!==s.lease||a.owner!==s.owner||a.characterId!==s.characterId||
      !s.bound.current()||s.consent&&consent(p,s)!==s.consent){clear(p,true);return null;}
    return s;
  }
  const childConfig={db,locations,getSelectedIdentity:p=>current(p)?.identity,readGameTime,readBranchNpc};
  const bank=createBankReadSession(childConfig),opening=createOpeningQuotes({...childConfig,getPolicy});
  const actor=i=>JSON.stringify([i.owner,i.characterId]);
  function busy(p,i){return pending.has(p)||actors.has(actor(i))||actors.size>=4;}
  function begin(p,siteId,mode){
    // An observed stale lease is revoked permanently; deliberately switching
    // mode under the same still-current lease invalidates both old children.
    current(p);
    const a=observe(p);if(!a||a.lease.siteId!==siteId)return {code:'denied'};
    if(busy(p,a))return {code:'busy'};
    clear(p,false);
    const bound=access.bind(p,siteId,mode==='opening'?'open-card':'account-access');
    if(!bound)return {code:'denied'};
    const s={...a,bound,mode,siteId,quote:null,consent:null,outcome:null};sessions.set(p,s);
    return {code:'ready',s};
  }
  async function run(p,i,fn){
    if(busy(p,i))return {code:'busy'};
    const a=actor(i),entry={revoked:false};pending.set(p,entry);actors.add(a);
    try{return await fn(entry);}
    finally{pending.delete(p);actors.delete(a);}
  }
  async function openBank(p,siteId,...extra){
    if(extra.length||!object(p)||typeof siteId!=='string')return {code:'invalid'};
    const result=begin(p,siteId,'read');if(!result.s)return result;
    const s=result.s;
    return run(p,s,async()=>{
      const read=await bank.open(p,siteId);
      return current(p)===s?read:{code:'unknown'};
    });
  }
  async function pageBank(p,nextToken,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    const s=current(p);if(!s||s.mode!=='read')return {code:'denied'};
    return run(p,s,async()=>{
      const read=await bank.page(p,nextToken);
      return current(p)===s?read:{code:'unknown'};
    });
  }
  async function readBankReceipt(p,receiptKey,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    const s=current(p);if(!s||s.mode!=='read')return {code:'denied'};
    return run(p,s,async()=>{
      const read=await bank.receipt(p,receiptKey);
      return current(p)===s?read:{code:'unknown'};
    });
  }
  async function issueOpening(p,siteId,tariff,...extra){
    if(extra.length||!object(p)||typeof siteId!=='string'||!['standard','premium','luxury'].includes(tariff))return {code:'invalid'};
    const identity=selected(p);
    if(!identity)return {code:'denied'};
    const lock=unresolved.get(actor(identity));
    if(lock)return {code:'recoveryRequired',operationKey:lock.operationKey};
    if(unresolved.size>=MAX_UNRESOLVED)return {code:'busy'};
    const result=begin(p,siteId,'opening');if(!result.s)return result;
    const s=result.s;
    return run(p,s,async()=>{
      try{
        const durable=await readPendingOpeningIntent(db,s);
        if(current(p)!==s)return {code:'unknown'};
        if(durable)return {code:'recoveryRequired',operationKey:durable.operationKey};
        const account=await readAccount(db,s);
        if(current(p)!==s)return {code:'unknown'};
        if(!account)return {code:'denied'};
        if(account.kind==='account')return {code:'exists',accountNumber:account.accountNumber};
        const quote=opening.issue(p,siteId,tariff);
        if(current(p)!==s)return {code:'denied'};
        if(quote.code==='quoted')s.quote=quote;
        return quote;
      }catch(_){return {code:'unknown'};}
    });
  }
  async function payOpening(p,operationKey,...extra){
    if(extra.length||!object(p)||!key(operationKey))return {code:'invalid'};
    const s=current(p);
    if(!s||s.mode!=='opening'||!s.quote||s.quote.operationKey!==operationKey)return {code:'denied'};
    if(busy(p,s))return {code:'busy'};
    const a=actor(s),lock=unresolved.get(a);
    if(lock)return lock.operationKey===operationKey?{code:'unknown'}:{code:'recoveryRequired',operationKey:lock.operationKey};
    if(s.outcome)return ['opened','replayed'].includes(s.outcome.code)?{code:'replayed',receipt:s.outcome.receipt}:s.outcome;
    if(unresolved.size>=MAX_UNRESOLVED)return {code:'busy'};
    const proof=consent(p,s);if(!proof)return {code:'denied'};
    s.consent=proof;
    try{
      return await run(p,s,async()=>{
        // Reserve before the await so a replacement lease/host cannot
        // start another attempt while an outcome might be ambiguous.
        const entry={operationKey};unresolved.set(a,entry);
        try{
          const terms={owner:s.owner,characterId:s.characterId,...s.quote};
          const reserved=await reserveOpeningIntent(db,terms);
          if(reserved.code!=='reserved'){
            if(unresolved.get(a)===entry)unresolved.delete(a);
            return current(p)===s?reserved:{code:'unknown'};
          }
          const result=current(p)===s?await opening.payReserved(p,operationKey,reserved.attemptToken):{code:'denied'};
          const outcome=result.code==='denied'||current(p)===s?result:{code:'unknown'};
          if(outcome.code==='unknown'||outcome.code==='recoveryRequired')return {code:'unknown'};
          // Only definitive returned refusals can release the reservation.
          // Positive receipt reconciliation is bookkeeping, not another debit.
          const resolution=['opened','replayed'].includes(outcome.code)?
            await reconcileOpeningIntent(db,s,operationKey):await releaseOpeningIntent(db,terms,reserved.attemptToken,outcome.code);
          if(!['settled','released'].includes(resolution.code))return {code:'unknown'};
          if(unresolved.get(a)===entry)unresolved.delete(a);
          if(outcome.code!=='denied'&&current(p)!==s)return {code:'unknown'};
          if(outcome.code!=='busy')s.outcome=Object.freeze({...outcome,...(outcome.receipt?{receipt:Object.freeze({...outcome.receipt})}:{})});
          return outcome;
        }catch(_){return {code:'unknown'};}
      });
    }finally{if(sessions.get(p)===s)s.consent=null;}
  }
  // Recovery is intentionally independent of a branch/focus lease and does
  // not execute payment. It still requires the exact live selected identity.
  async function recoverOpening(p,operationKey,...extra){
    if(extra.length||!object(p)||!key(operationKey))return {code:'invalid'};
    const identity=selected(p);if(!identity)return {code:'denied'};
    const owner=identity.owner,characterId=identity.characterId,a=actor(identity),lock=unresolved.get(a);
    if(lock&&lock.operationKey!==operationKey)return {code:'recoveryRequired',operationKey:lock.operationKey};
    return run(p,identity,async entry=>{
      try{
        const resolved=await reconcileOpeningIntent(db,{owner,characterId},operationKey),after=selected(p);
        const receipt=resolved.receipt;
        if(!entry.revoked&&after===identity&&after.owner===owner&&after.characterId===characterId&&receipt){
          // Exact read-only evidence settles the lock; a missing receipt,
          // stale identity or unreadable DB never authorizes retry.
          if(lock&&unresolved.get(a)===lock)unresolved.delete(a);
          const s=sessions.get(p);
          if(s&&s.identity===identity&&s.quote?.operationKey===operationKey)
            s.outcome=Object.freeze({code:'replayed',receipt:Object.freeze({...receipt})});
          return {code:'settled',receipt};
        }
        return !entry.revoked&&after===identity&&resolved.code==='recoveryRequired'?resolved:{code:'unknown'};
      }catch(_){return {code:'unknown'};}
    });
  }
  async function pendingOpening(p,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    const identity=selected(p);if(!identity)return {code:'denied'};
    const owner=identity.owner,characterId=identity.characterId;
    return run(p,identity,async entry=>{
      try{const row=await readPendingOpeningIntent(db,{owner,characterId}),after=selected(p);
        return !entry.revoked&&after===identity&&after.owner===owner&&after.characterId===characterId?
          row?{code:'recoveryRequired',operationKey:row.operationKey}:
            unresolved.has(actor(identity))?{code:'recoveryRequired',operationKey:unresolved.get(actor(identity)).operationKey}:{code:'none'}:{code:'unknown'};
      }catch(_){return {code:'unknown'};}
    });
  }
  // Private presentation lease, independent of the bank pagination child.
  // No owner, operation key or token is returned to the browser.
  const presentationLeases=new WeakMap(),activePresentations=new Set();
  function bindPresentation(p,siteId,onInvalidated){
    const a=observe(p);
    if(!a||a.lease.siteId!==siteId||typeof onInvalidated!=='function')return null;
    const previous=presentationLeases.get(p);if(previous)previous.revoke();
    if(activePresentations.size>=64)return null;
    const gate=createFleecaAccess({locations,getSelectedIdentity:p=>observe(p)?.identity,readGameTime,readBranchNpc});
    const bound=gate.bind(p,siteId,'account-access');
    if(!bound)return null;
    let handle;
    function isCurrent(){
      const now=observe(p);
      return presentationLeases.get(p)===handle&&!!now&&now.identity===a.identity&&now.lease===a.lease&&
        now.owner===a.owner&&now.characterId===a.characterId&&bound.current();
    }
    async function pendingTransfer(accountNumber){
      if(!isCurrent())return {code:'unknown'};
      try{
        const prepared=await db.query('SELECT version FROM regal_migrations WHERE version=113');
        if(!isCurrent())return {code:'unknown'};
        if(!prepared.rows.length)return {code:'none'};
        const original=await readPendingTransferIntent(db,{owner:a.owner,characterId:a.characterId});
        if(!isCurrent())return {code:'unknown'};
        if(!original)return {code:'none'};
        if(original.senderAccountNumber!==accountNumber)return {code:'unknown'};
        // Closure retains the original exact persisted terms only, no
        // settlement path. Missing receipt never constitutes a refusal.
        const recover=async()=>recoverTransferIntent(db,original,isCurrent,original.tracking||undefined);
        return {code:'pending',recover};
      }catch(_){return {code:'unknown'};}
    }
    async function pendingCashMove(accountNumber){
      if(!isCurrent())return {code:'unknown'};
      try{
        const prepared=await db.query('SELECT version FROM regal_migrations WHERE version=119');
        if(!isCurrent())return {code:'unknown'};
        if(!prepared.rows.length)return {code:'none'};
        const original=await readPendingCashMoveIntent(db,{owner:a.owner,characterId:a.characterId});
        if(!isCurrent())return {code:'unknown'};
        if(!original)return {code:'none'};
        if(original.accountNumber!==accountNumber||!['deposit','withdraw'].includes(original.kind))return {code:'unknown'};
        return {code:'pending',operation:original.kind,recover:()=>recoverCashMoveIntent(db,original,isCurrent)};
      }catch(_){return {code:'unknown'};}
    }
    function revoke(lease){
      if(presentationLeases.get(p)!==handle||lease!==undefined&&lease!==a.lease)return;
      presentationLeases.delete(p);activePresentations.delete(handle);gate.invalidate(p);
      try{onInvalidated();}catch(_){}
    }
    function close(){
      if(presentationLeases.get(p)!==handle)return;
      presentationLeases.delete(p);activePresentations.delete(handle);gate.invalidate(p);
      const now=observe(p);
      if(now&&now.lease===a.lease&&now.identity===a.identity)invalidate(p);
    }
    handle=Object.freeze({current:isCurrent,pendingTransfer,pendingCashMove,close,revoke});
    presentationLeases.set(p,handle);activePresentations.add(handle);
    return handle;
  }
  function invalidateAccess(p,lease){
    if(!active||!object(p)||!object(lease))return false;
    const s=sessions.get(p);if(!s||s.lease!==lease)return false;
    return clear(p,true);
  }
  function invalidate(p){
    if(!active||!object(p))return;
    const ui=presentationLeases.get(p);if(ui)ui.revoke();
    const work=pending.get(p);if(work)work.revoked=true;
    try{const lease=getAccessLease(p);if(object(lease))revokedLeases.add(lease);}catch(_){}
    clear(p,true);
  }
  function start(p){if(active&&object(p)){transition.add(p);invalidate(p);}}
  function finish(p){if(active&&object(p)){transition.delete(p);invalidate(p);}}
  function death(p){if(active&&object(p)){dead.add(p);invalidate(p);}}
  function spawn(p){if(active&&object(p)){dead.delete(p);transition.delete(p);invalidate(p);}}
  function quit(p){if(active&&object(p)){retired.add(p);invalidate(p);}}
  const handlers=[['playerStartEnterVehicle',start],['playerStartExitVehicle',start],['playerEnterVehicle',finish],
    ['playerExitVehicle',finish],['playerDeath',death],['playerSpawn',spawn],['playerQuit',quit]],registered=[];
  function dispose(){if(!active)return;active=false;for(const ui of activePresentations)ui.revoke();for(const [name,fn] of registered)try{events.remove(name,fn);}catch(_){}installed.delete(events);}
  installed.add(events);
  try{for(const [name,fn] of handlers){registered.push([name,fn]);events.add(name,fn);}}catch(err){dispose();throw err;}
  return Object.freeze({bindPresentation,openBank,pageBank,readBankReceipt,issueOpening,payOpening,recoverOpening,pendingOpening,invalidateAccess,invalidate,dispose});
}
module.exports={createNativeFleecaHost};
