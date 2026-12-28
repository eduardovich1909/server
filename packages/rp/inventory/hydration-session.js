'use strict';
const {MINUTE}=require('./water');
const RETRY_DELAY=10000;
// Native scope uses the same server-selected identity reference and original
// numeric pool ID throughout a session; a contradictory observation retires it.
function selectedScope(mp,p,nativeId,getIdentity,owner,id,{deferInitialPool=false}={}){
  // Only the read-only HUD initialization may await first native pool
  // availability. Drink admission keeps the original strict scope below.
  if(deferInitialPool===true)return initialHudScope(mp,p,nativeId,getIdentity,owner,id);
  let selected,retired=false;
  return ()=>{
    if(retired)return false;
    try{
      const native=()=>Number.isSafeInteger(nativeId)&&nativeId>=0&&p.id===nativeId&&mp.players.at(nativeId)===p&&mp.players.exists(p)===true;
      if(native()){
        const current=getIdentity(p);
        if(current&&current.owner===owner&&current.characterId===id&&(!selected||selected===current)&&native()){
          selected=current;return true;
        }
      }
    }catch(_){}
    retired=true;return false;
  };
}
// Three-state scope: true is exact authorization, null is an unqualified
// initial observation (wait without reads), false permanently retires it.
// RAGE documents pool.at(id) as possibly undefined and exists(id/entity)
// as a boolean. Unknown initial membership is not proof of any other actor.
function initialHudScope(mp,p,nativeId,getIdentity,owner,id){
  let selected,bound=false,retired=false;
  const retire=()=>{retired=true;return false;};
  const unknown=()=>bound?retire():null;
  const reference=()=>{
    try{
      const currentId=p.id;
      if(Number.isSafeInteger(currentId)&&currentId>=0&&currentId!==nativeId)return false;
      if(currentId!==nativeId)return null;
      const pooled=mp.players.at(nativeId);
      if(pooled!=null&&pooled!==p)return false;
      const latestId=p.id;
      if(Number.isSafeInteger(latestId)&&latestId>=0&&latestId!==nativeId)return false;
      return pooled===p&&latestId===nativeId?true:null;
    }catch(_){return null;}
  };
  const native=()=>{
    const before=reference();if(before!==true)return before;
    let exists;try{exists=mp.players.exists(p);}catch(_){}
    // An existence getter can overlap an entity transition. A positively
    // observed foreign replacement must retire even when exists is false.
    const after=reference();if(after!==true)return after;
    return exists===true?true:null;
  };
  const identity=()=>{
    try{
      const current=getIdentity(p);
      if(current==null)return selected?false:null;
      if(current.owner!==owner||current.characterId!==id||selected&&current!==selected)return false;
      selected=current;return true;
    }catch(_){return selected?false:null;}
  };
  return ()=>{
    if(retired)return false;
    if(!Number.isSafeInteger(nativeId)||nativeId<0)return retire();
    const firstIdentity=identity();if(firstIdentity===false)return retire();
    const first=native();if(first===false)return retire();
    // Pin the first selected generation even while pool readiness is unknown.
    // Recheck identity after native callbacks before deferring or authorizing.
    const secondIdentity=identity();if(secondIdentity===false)return retire();
    if(firstIdentity!==true||first!==true||secondIdentity!==true)return unknown();
    const second=native();if(second===false)return retire();
    if(identity()!==true)return retire();
    const final=reference();if(final===false)return retire();
    if(second!==true||final!==true)return unknown();
    bound=true;return true;
  };
}
function tracker(service,getContext,p,owner,id,now=Date.now,onChange=()=>{},selected=()=>true) {
  let value, revision=-1n, due=now(), pending=false, closed=false, bound=false, contextSeen=false, epoch=0, resumeOnLiving=false;
  const active=()=>{
    if(closed)return false;
    try{
      const c=getContext(p);
      // Spawn can construct the tracker before character selection commits.
      // Only this initial unbound absence may be retried.
      if(!contextSeen&&c==null)return false;
      if(c&&c.owner===owner&&c.characterId===id){
        contextSeen=true;
        const scope=selected();
        if(scope===true){bound=true;return true;}
        if(!bound&&scope===null)return false;
      }
    }catch(_){}
    // A bound minute cannot survive observed scope loss or contradicting
    // identity, even if the same wrapper/identity returns on the next pulse.
    // Do not publish the old character's hydration value to a changed scope.
    closed=true;epoch++;value=undefined;return false;
  };
  const living=()=>{
    if(!active())return false;
    try {const health=p.health;return Number.isFinite(health) && health>0 && active();}
    catch (_) {return false;}
  };
  function accept(next) {
    if(!next || !Number.isInteger(next.thirst) || next.thirst<0 || next.thirst>100 ||
      typeof next.revision!=='string' || !/^[0-9]{1,19}$/.test(next.revision))return;
    const r=BigInt(next.revision);
    if(r<=revision)return;
    const initial=value===undefined, changed=next.thirst!==value;
    value=next.thirst; revision=r;
    if(initial)due=now()+MINUTE;
    if(changed)onChange();
  }
  async function pulse() {
    if(!active())return;
    const first=value===undefined;
    if(!living()){
      if(!active())return;
      resumeOnLiving=true;
      if(!first){
        // An idle observation also revokes any pending decrement, even if
        // native health recovers before the transaction's next guard.
        if(pending)epoch++;
        due=now()+MINUTE;return;
      }
    }
    if(pending)return;
    if(!first&&resumeOnLiving){
      // No completed living interval can be inferred after unknown health.
      // Begin it at the first renewed living observation.
      resumeOnLiving=false;due=now()+MINUTE;return;
    }
    if(now()<due || value===0)return;
    pending=true;
    const span=epoch;let lost=false;
    const current=()=>{
      if(lost||span!==epoch){lost=true;return false;}
      if(!living()){resumeOnLiving=true;lost=true;return false;}
      return true;
    };
    try {
      const next=first ? await service.readThirst(owner,id) : await service.advanceThirst(owner,id,current);
      if(!active()||span!==epoch)return;
      // A rollback after losing health starts a new full minute only when
      // living state is observed again. A definite null passive result is
      // also never eligible for the short initial-read retry interval.
      resumeOnLiving=!living();
      if(!active()||span!==epoch)return;
      accept(next);
      due=now()+(first&&!next?RETRY_DELAY:MINUTE);
    } catch (_) {
      // A transport failure can also mean the debit committed. Never retry
      // that minute early; only the initial read may be freely retried.
      // An error is still an observed native completion boundary, not
      // permission to preserve an invalid scope or an unobserved live minute.
      if(!active()||span!==epoch)return;
      resumeOnLiving=!living();
      if(!active()||span!==epoch)return;
      due=now()+(first?RETRY_DELAY:MINUTE);
    }
    finally { pending=false; }
  }
  return {
    pulse,
    observe(characterId,next) {
      if(characterId!==id || !active())return;
      // Coming back from 0 starts a fresh interval rather than charging old time.
      if(value===0 && next && next.thirst>0 && typeof next.revision==='string' &&
        /^[0-9]{1,19}$/.test(next.revision) && BigInt(next.revision)>revision)due=now()+MINUTE;
      accept(next);
    },
    interrupt(){
      epoch++;resumeOnLiving=true;
      // Spawn can notify after the tracker is created but before its first
      // confirmed read. Revoke an in-flight observation, not the initial-read
      // schedule (including its existing retry backoff). Only an initialized
      // hydration value has a living minute to restart.
      if(value!==undefined)due=now()+MINUTE;
    },
    close(){closed=true;},
    get value(){return value;},
    get sample(){return value===undefined?null:Object.freeze({thirst:value,revision:revision.toString()});}
  };
}
module.exports={tracker,selectedScope};
