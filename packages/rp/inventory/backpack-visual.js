'use strict';
// RAGE:MP clothing, not a weapon/parachute grant. Male freemode is the actor used at spawn.
const BAG_COMPONENT=5;
const APPEARANCE=Object.freeze({drawable:53,texture:9,palette:0});
const same=(a,b)=>!!a&&!!b&&a.drawable===b.drawable&&a.texture===b.texture&&a.palette===b.palette;
const within=(n,max)=>Number.isInteger(n) && n>=0 && n<=max;
function readSlot(player,info={}) {
  try {
    const value=player.getClothes(BAG_COMPONENT);
    if(!value||typeof value!=='object'){info.reason='shape';return null;}
    const {drawable,texture,palette}=value;
    // Only bounded native numbers, never arbitrary raw values, keys or exceptions.
    for(const [k,v] of Object.entries({drawable,texture,palette}))if(Number.isInteger(v)&&v>=-1&&v<=65535)info[k]=v;
    if(!within(drawable,65535)){info.reason='drawable';return null;}
    if(within(texture,255)&&within(palette,3))return {drawable,texture,palette};
    // Drawable 0 is the empty bag component; unset texture metadata isn't an accessory.
    if(drawable===0)return {drawable:0,texture:0,palette:0};
    info.reason='metadata';return null;
  } catch (_) {info.reason='exception';return null;}
}
function createBackpackVisual({getContext,read,modelHash,mode='clothes',diagnostic=()=>{},publish=()=>{},now=()=>Number(process.hrtime.bigint()/1000000n)}) {
  const states=new WeakMap();
  function owned(player,id) {
    let c;
    try {c=getContext(player);} catch (_) {return null;}
    if(!c || typeof c.owner!=='string' || typeof id!=='string' || c.characterId!==id)return null;
    let s=states.get(player);
    if(!s || s.id!==id || s.owner!==c.owner){
      s={id,owner:c.owner,revision:-1n,equipped:null,original:null,loading:false};
      states.set(player,s);
    }
    return s;
  }
  // Server-only summary, no exception text, player/character/owner or storage
  // identifiers. Deduplicated and bounded per selected native state.
  function report(s,code,slot=null,readIssue=null) {
    try {
      const t=now();if(!Number.isSafeInteger(t)||t<0)return;
      if(s.reportStart===undefined||t-s.reportStart>=60000){s.reportStart=t;s.reportCount=0;s.reportCode=null;}
      if(t<s.reportStart||s.reportCount>=8||s.reportCode===code)return;
      s.reportCode=code;s.reportCount++;
      diagnostic(Object.freeze({code,component:BAG_COMPONENT,...(slot?{slot:Object.freeze({...slot})}:{}),...(readIssue?{readIssue:Object.freeze({...readIssue})}:{})}));
    } catch (_) { /* Diagnostics must never veto an inventory commit. */ }
  }
  function visible(player,s) {
    if(!s.equipped&&!s.original)return;
    // Match the native hash in either signed or unsigned form.
    if(!Number.isInteger(modelHash)||!Number.isInteger(player.model)||(player.model>>>0)!==(modelHash>>>0)){
      s.original=null;report(s,'modelMismatch');return;
    }
    if(typeof player.getClothes!=='function'||typeof player.setClothes!=='function'){report(s,'nativeUnavailable');return;}
    const issue={},native=readSlot(player,issue);
    if(!native){report(s,'readUnavailable',null,issue);return;}
    const set=v=>player.setClothes(BAG_COMPONENT,v.drawable,v.texture,v.palette);
    if(s.equipped){
      if(same(native,APPEARANCE)){report(s,s.original?'applied':'alreadyPresent',native);return;}
      // We no longer own the native slot. Never displace another accessory.
      s.original=null;
      if(native.drawable!==0){report(s,'occupied',native);return;}
      try {set(APPEARANCE);} catch (_) {report(s,'applyException',native);return;}
      // setClothes returns no positive proof. Only exact synchronous native
      // readback grants ownership; an ambiguous late match is not ours to clear.
      const issue={},after=readSlot(player,issue);
      if(!after){report(s,'applyReadUnavailable',null,issue);return;}
      if(!same(after,APPEARANCE)){report(s,'applyMismatch',after);return;}
      s.original=native;report(s,'applied',after);
    }else{
      if(!same(native,APPEARANCE)){s.original=null;report(s,'ownershipLost',native);return;}
      try {set(s.original);} catch (_) {report(s,'restoreException',native);return;}
      const issue={},after=readSlot(player,issue);
      if(!after){report(s,'restoreReadUnavailable',null,issue);return;}
      if(same(after,s.original)){s.original=null;report(s,'restored',after);return;}
      // If the slot is still exactly ours, explicit reconcile can restore it
      // later. If another look now owns it, never overwrite that look.
      if(!same(after,APPEARANCE))s.original=null;
      report(s,'restoreMismatch',after);
    }
  }
  // The actual client may still have an empty slot even when the server
  // setter/readback says otherwise. Publish a private cosmetic intent; a
  // known foreign server accessory blocks projection, and an unavailable
  // server getter never authorizes a client write without local proof.
  function syncVisual(player,s) {
    try {
      if(states.get(player)!==s||!owned(player,s.id)||states.get(player)!==s)return;
      const modelOk=Number.isInteger(modelHash)&&Number.isInteger(player.model)&&(player.model>>>0)===(modelHash>>>0);
      const issue={},slot=mode!=='prop'&&modelOk&&s.equipped?readSlot(player,issue):null;
      const reason=!s.equipped?'stowed':mode==='prop'?'prop-equipped':!modelOk?'model-mismatch':
        slot?(slot.drawable===0?'server-empty':same(slot,APPEARANCE)?'server-matching':'server-foreign'):
        issue.drawable===APPEARANCE.drawable&&issue.texture===APPEARANCE.texture&&
        (issue.palette===undefined||issue.palette<0)?'server-candidate-partial':issue.drawable>0?'server-foreign':'server-unknown';
      if(!owned(player,s.id)||states.get(player)!==s)return;
      return publish(player,s.id,['server-empty','server-matching','server-unknown','server-candidate-partial','prop-equipped'].includes(reason),reason);
    }catch(_) {}
  }
  function observe(player,id,next) {
    const s=owned(player,id);
    if(!s || !next || typeof next.equipped!=='boolean' ||
       typeof next.version!=='string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(next.version))return;
    const revision=BigInt(next.version);
    if(revision<s.revision || (revision===s.revision && s.equipped!==next.equipped))return;
    s.equipped=next.equipped;
    s.revision=revision;
    // At equal revision this is idempotent on a stable ped, but also restores the
    // visual after a respawn resets the native outfit.
    if(mode!=='prop')try { visible(player,s); } catch (_) { /* Entity may have disappeared. */ }
    return syncVisual(player,s);
  }
  async function refresh(player,id) {
    // The character flow records the selected slot immediately after calling spawn.
    await Promise.resolve();
    const s=owned(player,id);
    if(!s || s.loading)return;
    s.loading=true;
    try {
      const current=await read(s.owner,id);
      if(states.get(player)===s)observe(player,id,current);
    } catch (_) { /* Leave the native outfit intact if storage is not ready. */ }
    finally {s.loading=false;}
  }
  function reconcile(player,id) {
    if(!states.has(player))return;
    const s=owned(player,id);
    if(!s || s.revision<0n)return;
    if(mode!=='prop')try { visible(player,s); } catch (_) { /* Entity may have disappeared. */ }
    syncVisual(player,s);
  }
  return {observe,refresh,reconcile,nativeReset:player=>{const s=states.get(player);if(s)s.original=null;},drop:player=>states.delete(player)};
}
module.exports={BAG_COMPONENT,APPEARANCE,createBackpackVisual};
