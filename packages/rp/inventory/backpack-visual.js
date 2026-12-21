'use strict';
// RAGE:MP clothing, not a weapon/parachute grant. Male freemode is the actor used at spawn.
const BAG_COMPONENT=5;
const APPEARANCE=Object.freeze({drawable:53,texture:9,palette:0});
const same=(a,b)=>a?.drawable===b.drawable && a.texture===b.texture && a.palette===b.palette;
const within=(n,max)=>Number.isInteger(n) && n>=0 && n<=max;
function readSlot(player) {
  try {
    const value=player.getClothes(BAG_COMPONENT);
    if(!value || !within(value.drawable,65535))return null;
    const {drawable,texture,palette}=value;
    if(within(texture,255) && within(palette,3))return {drawable,texture,palette};
    // Drawable 0 is the empty bag component; unset texture metadata isn't an accessory.
    return drawable===0?{drawable:0,texture:0,palette:0}:null;
  } catch (_) { return null; }
}
function createBackpackVisual({getContext,read,modelHash}) {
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
  function visible(player,s) {
    // Match the native hash in either signed or unsigned form.
    if(!Number.isInteger(modelHash) || !Number.isInteger(player.model) ||
      (player.model>>>0)!==(modelHash>>>0) || typeof player.setClothes!=='function')return;
    const native=readSlot(player);
    if(!native)return;
    const set=(v)=>player.setClothes(BAG_COMPONENT,v.drawable,v.texture,v.palette);
    try {
      if(s.equipped){
        if(same(native,APPEARANCE))return;
        // Never displace a parachute, outfit accessory, or another provider's bag.
        if(native.drawable!==0){s.original=null;return;}
        set(APPEARANCE);
        s.original=native;
      }else if(s.original){
        if(same(native,APPEARANCE))set(s.original);
        s.original=null;
      }
    } catch (_) { /* Rendering failures cannot veto commits or a valid spawn. */ }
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
    try { visible(player,s); } catch (_) { /* Entity may have disappeared. */ }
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
    try { visible(player,s); } catch (_) { /* Entity may have disappeared. */ }
  }
  return {observe,refresh,reconcile,drop:player=>states.delete(player)};
}
module.exports={BAG_COMPONENT,APPEARANCE,createBackpackVisual};
