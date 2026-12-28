'use strict';

const {readOwned}=require('./ownership');

// One instance per dedicated world process; never recreate it while its native
// entities survive. Only a paired adapter can attest creation or removal.
function createLifecycle(store,{isCurrent,spawn,destroy,readDriver,readRefuelDriver,readOwnedLocation,readOwnedStoppedLocation,isSelected,withVehicleAccess,closedCustomsStage,limit=128}){
  if(typeof isCurrent!=='function'||typeof spawn!=='function'||typeof destroy!=='function'||
    (withVehicleAccess!==undefined&&typeof withVehicleAccess!=='function')||!Number.isSafeInteger(limit)||limit<1)throw new TypeError('Invalid vehicle lifecycle adapter');
  const entries=new Map();
  const result=code=>({code});
  const staged=closedCustomsStage;
  if(staged&&(!withVehicleAccess||['stage','resolve','discard','createRestore'].some(k=>typeof staged[k]!=='function')))throw TypeError('Missing closed Customs lifecycle');
  const currentStage=p=>{
    const entry=entries.get(p.id);
    return !!entry&&entry.state==='quarantined'&&entry.owner===p.owner&&entry.characterId===p.characterId&&entry.session===p.session&&isCurrent(p)===true?entry:null;
  };
  const restoration=staged?staged.createRestore(p=>{const e=currentStage(p);return e?staged.resolve(e.handle,p):null;}):null;
  if(staged&&typeof restoration?.apply!=='function')throw TypeError('Missing closed Customs restore');

  // Native allocation occurs under the existing durable gate. Restoration
  // intentionally begins only after an affirmative result from that transaction.
  // Never nest the separate restore transaction or release a staged handle.
  async function stageOwned(claim){
    let pinned;
    const allocation=await authorize(claim,(p,vehicle)=>{
      if(entries.size!==0)return result('busy'); // one isolated stage even on ambiguous creation
      const entry={owner:p.owner,characterId:p.characterId,model:vehicle.model,state:'creating',session:p.session};
      entries.set(vehicle.id,entry);
      try{
        const handle=staged.stage(Object.freeze(vehicle),p);
        if(handle===null){entries.delete(vehicle.id);return result('unavailable');}
        if(handle&&typeof handle==='object'){
          entry.handle=handle;entry.state='quarantined';pinned=p;return result('staged');
        }
      }catch(_err){/* unknown creation, keep reservation */}
      entry.state='uncertain';return result('unavailable');
    });
    if(allocation.code!=='staged'||!pinned||!currentStage(pinned))return allocation.code==='staged'?result('unavailable'):allocation;
    const entry=currentStage(pinned);
    try{
      const answer=await restoration.apply(pinned);
      if(entries.get(pinned.id)===entry&&answer.code==='uncertain')entry.restoreUncertain=true;
      return {...answer,releaseEnabled:false};
    }catch(_err){if(entries.get(pinned.id)===entry)entry.restoreUncertain=true;return result('unavailable');}
  }
  function discardStage(claim){return authorize(claim,(p,vehicle)=>{
    const entry=entries.get(vehicle.id);
    if(!entry||entry.owner!==p.owner||entry.characterId!==p.characterId)return result('denied');
    if(entry.state!=='quarantined')return result('unavailable');
    try{if(staged.discard(entry.handle,p)===true){entries.delete(vehicle.id);return result('discarded');}}
    catch(_err){}
    return result('unavailable');
  });}


  async function authorize(claim,action){
    if(!claim||!claim.session)return result('denied');
    const p=Object.freeze({
      owner:claim.owner,characterId:claim.characterId,id:claim.id,session:claim.session
    });
    let vehicle;
    try{
      if(isCurrent(p)!==true)return result('denied');
      vehicle=await readOwned(store,p.owner,p.characterId,p.id);
      if(!vehicle||isCurrent(p)!==true)return result('denied');
    }catch(_err){return result('unavailable');}
    // Optional closed host only. Recheck the selected session after the
    // durable lock wait, before any native side effect. Existing world
    // generations remain authoritative even when the SQL result is unknown.
    if(withVehicleAccess){
      try{return await withVehicleAccess(p,Object.freeze(vehicle),()=>isCurrent(p)===true?action(p,vehicle):result('denied'));}
      catch(_err){return result('unavailable');}
    }
    return action(p,vehicle);
  }

  function observe(player,identity,reader){
    try{
      if(typeof isSelected!=='function'||typeof reader!=='function'||!identity||!isSelected(player,identity))return null;
      let found=null;
      for(const [id,entry] of entries){
        if(entry.state!=='active'||entry.owner!==identity.owner||entry.characterId!==identity.characterId)continue;
        const state=reader(entry.handle,{owner:entry.owner,characterId:entry.characterId,id},player);
        if(!state)continue;
        if(found)return null; // contradictory adapter observations
        found=Object.freeze({identity,vehicleId:id,generation:entry.handle,position:state.position,dimension:state.dimension});
      }
      return found&&isSelected(player,identity)?found:null;
    }catch(_err){return null;}
  }

  return {
    ...(staged?{stageOwned,discardStage}:{}),
    // Internal projection for an already owner-scoped database row.
    stateForOwned(owner,characterId,id){
      const entry=entries.get(id);
      if(!entry)return 'stored';
      if(entry.owner!==owner||entry.characterId!==characterId||(entry.state==='uncertain'||entry.restoreUncertain===true))return 'unavailable';
      return entry.state==='active'?'active':'busy';
    },
    // This is private and synchronous. Ownership was confirmed on spawn;
    // no repeated DB read or kiosk/session claim is needed for observation.
    // Transfers are not implemented; a future transfer must retire the entry.
    observeDriver:(player,identity)=>observe(player,identity,readDriver),
    observeRefuelDriver:(player,identity)=>observe(player,identity,readRefuelDriver),
    // Internal generation-bearing sample, consumed only by the owner-scoped
    // garage read across its SQL await. Never project this handle to a client.
    observeOwnedLocation(player,identity,id,requireStopped=false){
      try{
        const reader=requireStopped===true?readOwnedStoppedLocation:readOwnedLocation;
        if(typeof isSelected!=='function'||typeof reader!=='function'||!identity||isSelected(player,identity)!==true)return null;
        const entry=entries.get(id);
        if(!entry||entry.state!=='active'||entry.owner!==identity.owner||entry.characterId!==identity.characterId)return null;
        const owner=entry.owner,characterId=entry.characterId,generation=entry.handle,model=entry.model;
        const state=reader(generation,{owner,characterId,id},player);
        if(!state)return null;
        const {dimension,position}=state,{x,y,z}=position||{};
        if(!Number.isSafeInteger(dimension)||dimension<0||dimension!==player?.dimension||
          ![x,y,z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||
          entries.get(id)!==entry||entry.state!=='active'||entry.owner!==owner||entry.characterId!==characterId||entry.handle!==generation||entry.model!==model||
          identity.owner!==owner||identity.characterId!==characterId||isSelected(player,identity)!==true)return null;
        return Object.freeze({generation,model,position:Object.freeze({x,y,z}),dimension});
      }catch(_err){return null;}
    },
    spawn:claim=>staged?Promise.resolve(result('unavailable')):authorize(claim,async(p,vehicle)=>{
      const entry=entries.get(vehicle.id);
      if(entry){
        if(entry.owner!==p.owner||entry.characterId!==p.characterId)return result('denied');
        if(entry.state==='active')return result('already_active');
        return result(entry.state==='uncertain'?'unavailable':'busy');
      }
      if(entries.size>=limit)return result('capacity');
      const creating={owner:p.owner,characterId:p.characterId,model:vehicle.model,state:'creating'};
      entries.set(vehicle.id,creating);
      try{
        const handle=await spawn(Object.freeze(vehicle),p);
        if(handle===null){
          entries.delete(vehicle.id);
          return result('unavailable');
        }
        // An unknown response must not be interpreted as "did not create".
        if(handle&&typeof handle==='object'){
          creating.handle=handle;
          creating.state='active';
          return result('spawned');
        }
      }catch(_err){/* adapter cannot guarantee that no entity was created */}
      creating.state='uncertain';
      return result('unavailable');
    }),
    returnVehicle:claim=>staged?Promise.resolve(result('unavailable')):authorize(claim,async(p,vehicle)=>{
      const entry=entries.get(vehicle.id);
      if(!entry)return result('stored');
      if(entry.owner!==p.owner||entry.characterId!==p.characterId)return result('denied');
      if(entry.state==='uncertain')return result('unavailable');
      if(entry.state!=='active')return result('busy');
      entry.state='removing';
      try{
        if(await destroy(entry.handle,p)===true){
          entries.delete(vehicle.id);
          return result('returned');
        }
      }catch(_err){/* keep the original handle so the adapter can reconcile */}
      entry.state='active';
      return result('unavailable');
    })
  };
}

module.exports={createLifecycle};
