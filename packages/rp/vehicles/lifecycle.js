'use strict';

const {readOwned}=require('./ownership');

// One instance per dedicated world process; never recreate it while its native
// entities survive. Only a paired adapter can attest creation or removal.
function createLifecycle(store,{isCurrent,spawn,destroy,limit=128}){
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

  return {
    // Internal projection for an already owner-scoped database row.
    stateForOwned(owner,characterId,id){
      const entry=entries.get(id);
      if(!entry)return 'stored';
      if(entry.owner!==owner||entry.characterId!==characterId||entry.state==='uncertain')return 'unavailable';
      return entry.state==='active'?'active':'busy';
    },
    spawn:claim=>authorize(claim,async(p,vehicle)=>{
      const entry=entries.get(vehicle.id);
      if(entry){
        if(entry.owner!==p.owner||entry.characterId!==p.characterId)return result('denied');
        if(entry.state==='active')return result('already_active');
        return result(entry.state==='uncertain'?'unavailable':'busy');
      }
      if(entries.size>=limit)return result('capacity');
      const creating={owner:p.owner,characterId:p.characterId,state:'creating'};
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
