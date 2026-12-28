'use strict';
const fs = require('fs');
const path = require('path');
const NS = 'regal:inventory:';
const services = new WeakMap();

// The parent Store has completed the character migration before exposing connection.
async function migrateInventory(connection) {
  const file = fs.readFileSync(path.join(__dirname, '040_personal_slots.sql'), 'utf8');
  await connection.tx(async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(756721, 1)');
    if ((await tx.query('SELECT version FROM regal_migrations WHERE version=40')).rows.length) return;
    for (const stmt of file.split(';').map(x => x.trim()).filter(Boolean)) await tx.query(stmt);
    await tx.query('INSERT INTO regal_migrations(version) VALUES (40)');
  });
}
async function listSlots(connection, owner, characterId) {
  const { rows } = await connection.query(
    'SELECT s.slot,s.item_key AS item,k.label,s.quantity,to_jsonb(s)->>\'parcel_job_id\' AS "parcelJobId" FROM regal_characters c ' +
    'LEFT JOIN regal_inventory_slots s ON s.character_id=c.id ' +
    'LEFT JOIN regal_inventory_catalog k ON k.item_key=s.item_key ' +
    'WHERE c.id=$1 AND c.owner_id=$2 ORDER BY s.slot', [characterId, owner]);
  return rows.length ? rows.filter(row => row.slot !== null).map(({parcelJobId,...row})=>parcelJobId?{...row,parcelJobId}:row) : null;
}
const movement=require('./move');
const water=require('./water');
const backpack=require('./backpack');
async function forStore(getStore,allowMove,allowDrink,allowBackpack,allowGround) {
  const store = await getStore();
  if (!services.has(store)) services.set(store,new Map());
  const byMode=services.get(store), mode=Number(allowMove)+2*Number(allowDrink)+4*Number(allowBackpack)+8*Number(allowGround);
  if (!byMode.has(mode)) {
    const ready = migrateInventory(store.connection)
      .then(async() => {
        if(allowMove || allowDrink || allowGround) await movement.migrateMovement(store.connection);
        if(allowDrink) await water.migrateWater(store.connection);
        if(allowBackpack) await backpack.prepareBackpacks(store.connection);
        return {list:(owner,id)=>listSlots(store.connection,owner,id),
          snapshot:(owner,id)=>movement.snapshot(store.connection,owner,id,allowDrink,allowBackpack),
          move:(owner,id,...args)=>movement.moveStack(store.connection,owner,id,...args),
          drink:(owner,id,...args)=>water.drink(store.connection,owner,id,...args),
          bag:(owner,id,...args)=>backpack.mutate(store.connection,owner,id,...args),
          claimBag:(owner,id)=>backpack.claim(store.connection,owner,id),
          backpackEquipped:(owner,id)=>backpack.readEquipped(store.connection,owner,id),
          thirst:(owner,id)=>water.readThirst(store.connection,owner,id),
          advanceThirst:(owner,id,active)=>water.advanceThirst(store.connection,owner,id,active),
          withEmptyThirst:(owner,id,revision,active,apply)=>water.withEmptyThirst(store.connection,owner,id,revision,active,apply)};
      }).catch(error=>{byMode.delete(mode);throw error;});
    byMode.set(mode,ready);
  }
  return byMode.get(mode);
}
function install(mp, {getContext, getIdentity, getStore, canGround=()=>true, canGroundPreview=()=>false, allowMove=false, allowDrink=false, allowDamage=false, allowBackpack=false, allowGround=false, allowGroundPreview=false, onThirst=()=>{}, onBackpack=()=>{},
  getInventory = () => forStore(getStore,allowMove,allowDrink,allowBackpack,allowGround),
  getGround = () => require('./ground').forStore(getStore), now = Date.now, onNotSelected = () => {}}) {
  if(allowGroundPreview===true&&(allowGround||typeof getIdentity!=='function'||typeof canGroundPreview!=='function'||typeof getStore!=='function'||
    typeof mp?.players?.exists!=='function'||typeof mp.players.at!=='function'))
    throw TypeError('Invalid ground preview profile');
  const sessions = new Map();
  // Server lifecycle, not the untrusted browser close event, retires a
  // ground capability. An epoch also covers native callbacks during open.
  const groundEpochs=new WeakMap(),groundRetired=new WeakSet();
  function groundEpoch(player){
    if(!player||typeof player!=='object')return null;
    if(!groundEpochs.has(player))groundEpochs.set(player,{});
    return groundEpochs.get(player);
  }
  function retireGround(player,quit=false){
    if(!allowGround||!player||typeof player!=='object')return;
    groundEpochs.set(player,{});
    if(quit)groundRetired.add(player);
    const s=sessions.get(player);
    if(s?.groundOpen){s.groundRevoked=true;s.groundActorLost=true;}
  }
  function valid(player) {
    try{const c = getContext(player);
      return c && typeof c.owner === 'string' && c.owner.length > 0 &&
        typeof c.characterId === 'string' && /^[1-9][0-9]{0,9}$/.test(c.characterId) ? c : null;
    }catch(_){return null;}
  }
  function identityFor(player,c){
    if(typeof getIdentity!=='function')return null; // legacy ordinary callers
    try{const i=getIdentity(player);return i&&typeof i==='object'&&i.owner===c.owner&&i.characterId===c.characterId?i:null;}catch(_){return null;}
  }
  function groundPermitted(player,c){
    try{return allowGround&&typeof canGround==='function'&&canGround(player,c)===true;}catch(_){return false;}
  }
  function exactPreviewPlayer(player,id){
    try{
      if(!player||!Number.isSafeInteger(id)||id<0||player.id!==id||mp.players.at(id)!==player)return false;
      let exists=false;try{exists=mp.players.exists(player)===true;}catch(_){}
      return (exists||mp.players.exists(id)===true)&&player.id===id&&mp.players.at(id)===player;
    }catch(_){return false;}
  }
  // Pin the exact numeric native ID, pool wrapper and selected generation.
  // Recheck the identity after native getters and finish with a local
  // lifecycle barrier. These observations are bounded, not atomic: native
  // lifecycle invalidation must be synchronously delivered by the host.
  function exactGroundScope(player,id,owner,characterId,identity,epoch){
    if(!epoch||!identity||groundRetired.has(player)||groundEpochs.get(player)!==epoch)return false;
    try{
      const reference=()=>Number.isSafeInteger(id)&&id>=0&&player.id===id&&mp.players.at(id)===player&&player.id===id;
      const member=()=>{
        if(!reference())return false;
        let exists=false;try{exists=mp.players.exists(player)===true;}catch(_){}
        return (exists||mp.players.exists(id)===true)&&reference();
      };
      const same=()=>{const c=valid(player);return !!c&&c.owner===owner&&c.characterId===characterId&&identityFor(player,c)===identity;};
      return same()&&member()&&same()&&member()&&same()&&!groundRetired.has(player)&&groundEpochs.get(player)===epoch;
    }catch(_){return false;}
  }
  function captureCall(player){try{const call=player.call;return typeof call==='function'?call:null;}catch(_){return null;}}
  function previewPermitted(player,c){
    try{return allowGroundPreview===true&&!allowGround&&canGroundPreview(player,c)===true;}catch(_){return false;}
  }
  function open(player) {
    const epoch=allowGround?groundEpoch(player):null;
    const c=valid(player); if (!c) { onNotSelected(player); return; }
    const owner=c.owner,id=c.characterId,identity=identityFor(player,c);if(typeof getIdentity==='function'&&!identity)return;
    let nativeId;if(allowGroundPreview===true){try{nativeId=player.id;}catch(_){return;}if(!exactPreviewPlayer(player,nativeId))return;}
    const prev=sessions.get(player);
    if(prev && !prev.groundActorLost && prev.owner===c.owner && prev.characterId===c.characterId&&prev.identity===identity && (prev.busy || now()-prev.opened < 700)) return;
    let groundNativeId,groundOpen=false;
    if(groundPermitted(player,c)){
      try{groundNativeId=player.id;groundOpen=exactGroundScope(player,groundNativeId,owner,id,identity,epoch);}catch(_){}
    }
    const previewOpen=!groundOpen&&previewPermitted(player,c);
    if(allowGroundPreview===true){const latest=valid(player);if(!latest||latest.owner!==owner||latest.characterId!==id||identityFor(player,latest)!==identity||!exactPreviewPlayer(player,nativeId))return;}
    let drinkScope=null;
    if(allowDrink)try{drinkScope=require('./hydration-session').selectedScope(mp,player,player.id,getIdentity,owner,id);}catch(_){}
    // Bind immediately at inventory admission, not on the first later drink.
    const canDrink=drinkScope?.()===true;
    let moveScope=null;
    if(allowMove)try{
      const originalId=player.id,selected=require('./hydration-session').selectedScope(mp,player,originalId,getIdentity,owner,id);
      let retired=false;
      moveScope=()=>{
        if(retired)return false;
        try{
          // The final exists() in the strict scope can overlap a pool
          // replacement. Reprove the exact original native reference.
          if(selected()===true&&mp.players.at(originalId)===player&&player.id===originalId)return true;
        }catch(_){}
        retired=true;return false;
      };
    }catch(_){}
    const canMove=moveScope?.()===true;
    const opened=now();
    let groundCall;
    if(groundOpen){
      // Capture the exact native callable before the last scope check. A
      // property getter can synchronously replace the actor or close.
      groundCall=captureCall(player);
      if(!groundCall||!groundPermitted(player,valid(player))||!exactGroundScope(player,groundNativeId,owner,id,identity,epoch)||sessions.get(player)!==prev)return;
    }
    if(allowGround&&(groundRetired.has(player)||groundEpochs.get(player)!==epoch))return;
    sessions.set(player,{moveScope:canMove?moveScope:null,moveEpoch:0,drinkScope:canDrink?drinkScope:null,drinkEpoch:0,owner:groundOpen||allowGroundPreview===true?owner:c.owner, characterId:groundOpen||allowGroundPreview===true?id:c.characterId,identity,nativeId,groundNativeId,groundEpoch:epoch,groundOpen,groundRevoked:false,groundActorLost:false,previewOpen,previewRevoked:false,opened,lastRead:-Infinity,lastMove:-Infinity,lastDrink:-Infinity,lastBag:-Infinity,lastBagWear:-Infinity,lastBagStow:-Infinity,lastBagClaim:-Infinity,lastGround:-Infinity,busy:false});
    if(groundOpen)Reflect.apply(groundCall,player,[NS+'open',[true]]);
    else player.call(NS+'open',previewOpen?['preview']:[]);
  }
  mp.events.add(NS+'requestOpen',(p,...args)=>{if(!args.length)open(p);});
  async function handle(action,player,args) {
    const moving=action==='move', drinking=action==='drink', claim=action==='claimBag';
    const bagging=action==='wear'||action==='stow'||action==='bagMove';
    const grounding=action==='groundDrop'||action==='groundPick';
    const expectedArgs=moving?4:drinking?3:action==='bagMove'?6:bagging?3:action==='groundPick'?4:grounding?3:1;
    if(args.length!==expectedArgs || typeof args[0]!=='string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(args[0]))return;
    let groundOp;
    if(grounding){
      if(!allowGround)return;
      groundOp={action:action==='groundDrop'?'drop':'pick',req:args[0],version:args[1],slot:args[2],dropId:args[3]};
      if(!require('./ground').valid(groundOp))return;
    }
    if((claim||bagging) && !allowBackpack)return;
    if(bagging && !backpack.valid(action,args[0],args[1],args.slice(2)))return;
    if(drinking && (!allowDrink || !water.validDrink(args[0],args[1],args[2])))return;
    if(moving && (!allowMove || !movement.validMove(args[0],args[1],args[2],args[3])))return;
    const requestId=args[0], s=sessions.get(player);
    const drinkEpoch=s?.drinkEpoch,moveEpoch=s?.moveEpoch;
    const moveOwner=s?.owner,moveCharacter=s?.characterId,moveIdentity=s?.identity;
    let drinkLost=false,moveLost=false;
    // Session map/epoch/immutable captured terms are internal data, not
    // native or selected-context callbacks. Keep this barrier last.
    const moveBarrier=()=>!!s&&sessions.get(player)===s&&s.moveEpoch===moveEpoch&&
      s.owner===moveOwner&&s.characterId===moveCharacter&&s.identity===moveIdentity;
    const sameMoveIdentity=()=>{
      const c=valid(player);
      return !!c&&c.owner===moveOwner&&c.characterId===moveCharacter&&moveIdentity!=null&&identityFor(player,c)===moveIdentity;
    };
    const moveCurrent=()=>{
      if(moveLost)return false;
      try{
        // A native getter may synchronously deliver quit/close or replace
        // selection while returning the old wrapper. Reprove identity after
        // the native callbacks, then apply the callback-free session barrier.
        if(moveBarrier()&&sameMoveIdentity()&&(!s.previewOpen||exactPreviewPlayer(player,s.nativeId))&&
          s.moveScope?.()===true&&sameMoveIdentity()&&moveBarrier())return true;
      }catch(_){}
      moveLost=true;return false;
    };
    function groundActorCurrent(){
      if(!s?.groundOpen||s.groundActorLost)return false;
      if(sessions.get(player)===s&&exactGroundScope(player,s.groundNativeId,s.owner,s.characterId,s.identity,s.groundEpoch)&&sessions.get(player)===s&&!s.groundActorLost)return true;
      s.groundActorLost=true;s.groundRevoked=true;return false;
    }
    const current=() => {
      if(s?.groundOpen){
        if(!groundActorCurrent())return false;
        if(moving)return moveCurrent()&&groundActorCurrent();
        if(drinking)return s.drinkScope?.()===true&&groundActorCurrent();
        return true;
      }
      if(moving)return moveCurrent();
      const c=valid(player);
      return sessions.get(player)===s && s && c && c.owner===s.owner && c.characterId===s.characterId&&
        (typeof getIdentity!=='function'||identityFor(player,c)===s.identity)&&(!s.previewOpen||exactPreviewPlayer(player,s.nativeId))&&(!drinking||s.drinkScope?.()===true);
    };
    function groundCurrent(){
      if(!s?.groundOpen||s.groundRevoked)return false;
      if(!current()||!groundPermitted(player,valid(player))||!current()){s.groundRevoked=true;return false;}
      return true;
    }
    function previewCurrent(){
      if(!s?.previewOpen||s.previewRevoked)return false;
      if(!current()||!previewPermitted(player,valid(player))||!current()){s.previewRevoked=true;return false;}
      return true;
    }
    let previewPoint=null;
    const samePoint=(a,b)=>!!a&&!!b&&a.dimension===b.dimension&&a.x===b.x&&a.y===b.y&&a.z===b.z;
    function previewOrigin(){
      const p=previewCurrent()?require('./world-proximity').interactionOrigin(player):null;
      return p&&previewCurrent()?p:null;
    }
    async function addPreview(extra){
      if(!s.previewOpen)return;
      extra.ground={mode:'preview',status:'unavailable'};
      let observed=null;
      const sample=()=>{
        observed=previewOrigin();return observed;
      };
      if(!sample())return;
      try{
        // Only existing store connection and SELECT-only projection. Never
        // use the transfer adapter or prepare migration 45 from preview.
        const store=await getStore();
        if(!sample())return;
        const data=await require('./ground-preview').readNearbyPreview(store.connection,s.owner,s.characterId,sample);
        const before=observed,after=sample();
        if(samePoint(before,after)){extra.ground=data;previewPoint=after;}
      }catch(_) { /* Preview failure must not hide ordinary personal items. */ }
    }
    if(grounding&&!groundCurrent())return;
    const last=moving?'lastMove':drinking?'lastDrink':action==='wear'?'lastBagWear':
      action==='stow'?'lastBagStow':action==='bagMove'?'lastBag':claim?'lastBagClaim':grounding?'lastGround':'lastRead';
    if (!current() || s.busy || now()-s[last]<(grounding?250:120)) return;
    s[last]=now(); s.busy=true;
    const send=(status,extra) => {
      if(!current())return;
      // A queued native transition after the SELECT helper returned must
      // not make the previously sampled position look current to the CEF.
      if(s.previewOpen&&extra.ground?.mode==='preview'&&extra.ground.status==='ready'){
        if(!samePoint(previewPoint,previewOrigin()))extra.ground={mode:'preview',status:'unavailable'};
        if(!current())return;
      }
      if(s.groundOpen){
        const call=captureCall(player);
        if(!call||!current())return;
        if(extra.ground?.status==='ready'&&!groundCurrent())extra.ground={status:'unavailable'};
        if(grounding&&extra.outcome&&!groundCurrent())extra.outcome='unknown';
        const raw=JSON.stringify({requestId,status,...extra});
        if(!current())return;
        try{Reflect.apply(call,player,[NS+'state',[raw]]);}catch(_){}
      }else player.call(NS+'state',[JSON.stringify({requestId,status,...extra})]);
    };
    try {
      const service=await getInventory(); if (!current()) return;
      if (allowMove || allowDrink || allowBackpack || allowGround) {
        const active=()=>{
          if(moving){
            if(moveLost)return false;
            try{
              if(s.moveScope?.()===true&&moveCurrent()&&Number.isFinite(player.health)&&player.health>0&&s.moveScope()&&moveCurrent()&&moveBarrier())return true;
            }catch(_){}
            moveLost=true;return false;
          }
          if(drinking){
            if(drinkLost)return false;
            try{
              if(s.drinkScope?.()===true&&current()&&s.drinkEpoch===drinkEpoch&&Number.isFinite(player.health)&&player.health>0&&s.drinkScope()&&current()&&s.drinkEpoch===drinkEpoch)return true;
            }catch(_){}
            drinkLost=true;return false;
          }
          if(!current())return false;
          const health=player.health;
          return Number.isFinite(health) && health>0;
        };
        const sample=()=>{
          if(!groundCurrent())return null;
          const point=require('./world-proximity').interactionOrigin(player);
          // position/health/vehicle/dimension are native getters too.
          return groundCurrent()?point:null;
        };
        let groundLoading;
        const groundService=()=>groundLoading??(groundLoading=Promise.resolve().then(getGround));
        let op;
        if(grounding){
          op={code:'unavailable'};
          if(sample()){
            try{
              const ground=await groundService();
              if(sample())op=await ground.transfer(s.owner,s.characterId,groundOp,sample);
            }catch(_) { /* Ground failures must not hide the rest of inventory. */ }
          }
        }
        else if(moving){
          // A known pre-mutation liveness refusal is not an ambiguous move.
          // Reply only while the exact window/selected scope still holds;
          // the transaction path keeps its irreversible revocation latch.
          let living=false;try{const health=player.health;living=Number.isFinite(health)&&health>0;}catch(_){}
          if(!current())return;
          op=living&&active()?await service.move(s.owner,s.characterId,...args,active):{code:'unavailable'};
        }
        else if(drinking||bagging||claim){
          if(!active())op={code:'unavailable'};
          else if(drinking)op=await service.drink(s.owner,s.characterId,...args,active);
          else if(claim)op=await service.claimBag(s.owner,s.characterId);
          else op=await service.bag(s.owner,s.characterId,action,requestId,args[1],args.slice(2),active);
        }
        if(!current())return;
        const view=await service.snapshot(s.owner,s.characterId);
        if(!current())return;
        if(!view){send('error',{});return;}
        const extra={items:view.items,version:view.version};
        if(allowMove&&s.moveScope?.()===true)extra.canMove=true;
        if(allowBackpack){
          extra.canBackpack=true; extra.backpack=view.backpack;
          // Rendering is derivative: a native appearance problem cannot mask a saved operation.
          try {
            const visual=onBackpack(player,s.characterId,{version:view.version,equipped:view.backpack.equipped});
            if(visual&&typeof visual==='object'&&Object.keys(visual).sort().join(',')==='epoch,reason,sequence,show')extra.backpackVisual=visual;
          } catch (_) {}
        }
        if(allowDrink){
          if(s.drinkScope?.()===true)extra.canDrink=true;
          extra.thirst=onThirst(player,s.characterId,{thirst:view.thirst,revision:view.thirstRevision}) ?? view.thirst;
        }
        if(s.groundOpen){
          extra.ground={status:'unavailable'};
          if(sample()){
            try{
              const ground=await groundService();
              if(sample()){
                const items=await ground.nearby(s.owner,s.characterId,sample);
                if(sample())extra.ground={status:'ready',items};
              }
            }catch(_) { /* Keep the ordinary inventory recoverable. */ }
          }
        }
        if(s.previewOpen)await addPreview(extra);
        if(op)extra.outcome=grounding&&!groundCurrent()?'unknown':op.code;
        send('ready',extra);
      } else {
        const items=await service.list(s.owner,s.characterId);
        if (items === null) send('error',{}); else {const extra={items};if(s.previewOpen)await addPreview(extra);send('ready',extra);}
      }
    } catch { send('error',{}); }
    finally { s.busy=false; }
  }
  mp.events.add(NS+'read',(p,...args)=>handle('read',p,args));
  if(allowMove)mp.events.add(NS+'move',(p,...args)=>handle('move',p,args));
  if(allowDrink)mp.events.add(NS+'drink',(p,...args)=>handle('drink',p,args));
  if(allowBackpack)for(const action of ['claimBag','wear','stow','bagMove'])
    mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  if(allowGround){
    for(const action of ['groundDrop','groundPick'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  }
  if(allowMove||allowGround||allowGroundPreview===true)mp.events.add(NS+'close',(p,...args)=>{if(!args.length){retireGround(p);sessions.delete(p);}});
  if(allowGroundPreview===true){
    const retirePreview=p=>{if(sessions.get(p)?.previewOpen)sessions.delete(p);};
    mp.events.add('playerDeath',retirePreview);mp.events.add('playerSpawn',retirePreview);
  }
  if(allowDrink||allowMove||allowGround)for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,p=>{
    retireGround(p);const s=sessions.get(p);if(s&&(allowDrink||allowMove)){s.drinkEpoch++;s.moveEpoch++;}
  });
  mp.events.add('playerQuit',player=>{retireGround(player,true);sessions.delete(player);});
  return {
    async readBackpack(owner,id) { return allowBackpack ? (await getInventory()).backpackEquipped(owner,id) : null; },
    async readThirst(owner,id) { return (await getInventory()).thirst(owner,id); },
    async advanceThirst(owner,id,active) {
      const inventory=await getInventory();
      return active() ? inventory.advanceThirst(owner,id,active) : null;
    },
    // Private HUD timer only, never registered as a remote.
    async withEmptyThirst(owner,id,revision,active,apply) {
      if(allowDamage!==true||allowDrink!==true||typeof active!=='function'||typeof apply!=='function'||active()!==true)return null;
      const inventory=await getInventory();
      return active()===true?inventory.withEmptyThirst(owner,id,revision,active,apply):null;
    }
  };
}
module.exports={install,migrateInventory,listSlots};
