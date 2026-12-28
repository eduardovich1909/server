'use strict';
// Private evidence sampler, deliberately NOT a getInstalled/observeInstalled
// provider: documented indexed getMod reads do not attest compatibility or an
// ABA-safe permanent revision. No remotes, CEF, boot, setter, cash or SQL writes.
const {createCustomsCatalog}=require('./customs');
const {createStationObserver,sameStationDriver}=require('./station-context');
const {readOwned}=require('./ownership');
const {isWithin}=require('../inventory/world-proximity');
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const TTL=8000,MAX_PENDING=4;
const object=v=>v!==null&&typeof v==='object';
const nativeId=v=>Number.isSafeInteger(v)&&v>=0;
const hash=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295&&(v>>>0)!==0;
const indexed=v=>Number.isInteger(v)&&v>=-1&&v<=65535;
// The catalog's structural uint16 slot bound is NOT a native-call bound.
// Conservative ordinary indexed types from RAGE's Vehicle Mods list only;
// exclude toggles 17–22, unknown 47 and special/ambiguous property extensions.
// This whitelist is not evidence that any particular model supports a type.
const canReadSlot=s=>s.kind==='index'&&((s.nativeSlot>=0&&s.nativeSlot<=16)||(s.nativeSlot>=23&&s.nativeSlot<=46)||s.nativeSlot===48);
const samePoint=(a,b)=>a.dimension===b.dimension&&a.x===b.x&&a.y===b.y&&a.z===b.z;
const nativePoint=(position,dimension)=>{
  const {x,y,z}=position||{};
  return nativeId(dimension)&&[x,y,z].every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)?{x,y,z,dimension}:null;
};
function createCustomsNativeReadProbe({mp,catalog:raw,approved,nativeGetterAccepted,garage,getIdentity,db,now=clock}={}){
  const catalog=createCustomsCatalog(raw,approved),players=mp?.players,vehicles=mp?.vehicles;
  if(!catalog||nativeGetterAccepted!==true||typeof mp?.joaat!=='function'||
    ![players,vehicles].every(pool=>typeof pool?.at==='function'&&typeof pool?.exists==='function')||
    typeof garage?.observeDriver!=='function'||typeof getIdentity!=='function'||typeof db?.query!=='function'||typeof now!=='function')
    throw new TypeError('Missing accepted private customs indexed getter contract');
  const observe=createStationObserver(catalog.locations,p=>{
    const identity=getIdentity(p),driver=garage.observeDriver(p);
    return identity&&driver?.identity===identity&&getIdentity(p)===identity?driver:null;
  });
  const pending=new WeakMap(),actors=new Set();
  function native(p,d){
    try{
      const playerId=p.id,entity=p.vehicle,entityId=entity?.id,model=entity?.model;
      if(!nativeId(playerId)||!object(entity)||!nativeId(entityId)||!hash(model))return null;
      const present=()=>p.id===playerId&&players.at(playerId)===p&&players.exists(p)===true&&p.id===playerId&&
        entity.id===entityId&&vehicles.at(entityId)===entity&&vehicles.exists(entity)===true&&entity.id===entityId;
      if(!present()||!Number.isFinite(p.health)||p.health<=0||p.seat!==0||entity.getOccupant(0)!==p||entity.engine!==false)return null;
      const v=entity.velocity,point=nativePoint(entity.position,entity.dimension),playerPoint=nativePoint(p.position,p.dimension);
      if(!v||![v.x,v.y,v.z].every(n=>n===0)||!point||!playerPoint||!isWithin(playerPoint,point,5)||!isWithin(point,d.station.point,d.station.radius))return null;
      if(!present()||p.vehicle!==entity||p.seat!==0||entity.getOccupant(0)!==p||entity.model!==model||entity.dimension!==point.dimension||
        p.dimension!==point.dimension||!Number.isFinite(p.health)||p.health<=0||entity.engine!==false)return null;
      const after=entity.velocity,readback=nativePoint(entity.position,entity.dimension);
      if(!after||![after.x,after.y,after.z].every(n=>n===0)||!readback||!samePoint(point,readback)||!present())return null;
      return {playerId,entity,entityId,model,point};
    }catch(_err){return null;}
  }
  const sameNative=(a,b)=>!!a&&!!b&&a.playerId===b.playerId&&a.entity===b.entity&&a.entityId===b.entityId&&a.model===b.model&&samePoint(a.point,b.point);
  function scope(p){
    try{
      const d=observe(p);if(!d)return null;
      const first=native(p,d),next=observe(p);
      if(!first||!sameStationDriver(d,next)||!sameNative(first,native(p,next))||getIdentity(p)!==d.identity)return null;
      return {...d,native:first};
    }catch(_err){return null;}
  }
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}}
  function live(p,op){return pending.get(p)===op&&!op.cancelled;}
  function current(p,op){
    const t=time();if(!live(p,op)||t===null||t<op.last||t>=op.deadline)return false;
    const observed=scope(p);
    if(!live(p,op)||!sameStationDriver(op,observed)||!sameNative(op.native,observed.native))return false;
    op.last=t;return true;
  }
  function readValues(p,op,slots){
    const values=[];
    for(const slot of slots){
      if(!current(p,op))return null;
      let value;
      try{const get=op.native.entity.getMod;if(typeof get!=='function'||!current(p,op))return null;value=Reflect.apply(get,op.native.entity,[slot.nativeSlot]);}catch(_err){return null;}
      if(!current(p,op)||!indexed(value))return null;
      const option=slot.options.find(o=>o.nativeValue===value);
      // Actual bounded integer observed but not in explicitly approved model
      // options remains unknown. Never infer stock or compatibility.
      values.push(Object.freeze({slot:slot.key,nativeValue:value,option:option?.key??null}));
    }
    return values;
  }
  async function read(p,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    if(pending.has(p))return {code:'busy'};
    const d=scope(p),t=time();if(!d||t===null)return {code:'denied'};
    const actor=JSON.stringify([d.owner,d.characterId]);
    if(pending.has(p)||actors.has(actor)||actors.size>=MAX_PENDING)return {code:'busy'};
    const op={...d,last:t,deadline:t+TTL,cancelled:false};pending.set(p,op);actors.add(actor);
    try{
      if(!current(p,op))return {code:'denied'};
      const owned=await readOwned(db,op.owner,op.characterId,op.vehicleId);
      if(!current(p,op)||!owned||owned.id!==op.vehicleId)return {code:'denied'};
      const model=catalog.read(owned.model),expected=mp.joaat(owned.model);
      if(!current(p,op)||!hash(expected)||(expected>>>0)!==(op.native.model>>>0))return {code:'denied'};
      const slots=model?.slots.filter(canReadSlot)||[];if(!slots.length)return {code:'unavailable'};
      const before=readValues(p,op,slots),after=before&&readValues(p,op,slots);
      if(!current(p,op))return {code:'denied'};
      if(!before||!after||before.some((row,i)=>row.nativeValue!==after[i].nativeValue))return {code:'unavailable'};
      // Distinct shape from accepted revision and permanent journal contracts:
      // neither can consume this as a quote or installation attestation.
      return {code:'sampled',sample:Object.freeze({kind:'indexed-sample',model:model.model,catalogVersion:catalog.version,catalogDigest:catalog.digest,
        values:Object.freeze(after),unread:Object.freeze(model.slots.filter(s=>!canReadSlot(s)).map(s=>s.key))})};
    }catch(_err){return {code:current(p,op)?'unavailable':'denied'};}
    finally{pending.delete(p);actors.delete(actor);}
  }
  // The actual owning lifecycle must invalidate on quit/death/spawn, seat
  // transitions, selected character, teleport, station/focus loss. This
  // cancels the current sample; it does not assert no invisible ABA occurred.
  function invalidate(p){const op=object(p)?pending.get(p):null;if(op)op.cancelled=true;}
  return Object.freeze({read,invalidate});
}
module.exports={createCustomsNativeReadProbe};
