'use strict';

const {readOwned}=require('./ownership');

// One instance per dedicated world process; never recreate it while its native
// entities survive. Only a paired adapter can attest creation or removal.
function createLifecycle(store,{isCurrent,spawn,destroy,readDriver,readRefuelDriver,readOwnedLocation,readOwnedStoppedLocation,isSelected,limit=128}){
  if(typeof isCurrent!=='function'||typeof spawn!=='function'||typeof destroy!=='function'||
    !Number.isSafeInteger(limit)||limit<1)throw new TypeError('Invalid vehicle lifecycle adapter');
  const entries=new Map();
  const result=code=>({code});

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
    // Internal projection for an already owner-scoped database row.
    stateForOwned(owner,characterId,id){
      const entry=entries.get(id);
      if(!entry)return 'stored';
      if(entry.owner!==owner||entry.characterId!==characterId||entry.state==='uncertain')return 'unavailable';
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
    spawn:claim=>authorize(claim,async(p,vehicle)=>{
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
    returnVehicle:claim=>authorize(claim,async(p,vehicle)=>{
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
