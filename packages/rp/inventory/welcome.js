'use strict';
const {position}=require('../characters/spawns');
const {migrateGrants,grantFirstAvailable}=require('./grants');
const {x,y,z}=position('airport');
const POINT=Object.freeze({x,y,z});
const RADIUS=3;
const REWARD=Object.freeze({eventKey:'system:welcome-supply:v1',item:'water',quantity:1});
const NS='regal:welcome:';
function atPickup(p) {
  const v=p.position;
  return p.dimension===0 && !p.vehicle && Number.isFinite(p.health) && p.health>0 &&
    v && [v.x,v.y,v.z].every(Number.isFinite) &&
    (v.x-POINT.x)**2+(v.y-POINT.y)**2+(v.z-POINT.z)**2<=RADIUS**2;
}
function install(mp,{getContext,getStore,now=Date.now,prepare=migrateGrants,grant=grantFirstAvailable}) {
  const pending=new WeakMap(), ready=new WeakMap();
  function connectionFor(store) {
    if(!ready.has(store)){
      const initialized=Promise.resolve().then(()=>prepare(store.connection)).then(()=>store.connection)
        .catch(e=>{ready.delete(store);throw e;});
      ready.set(store,initialized);
    }
    return ready.get(store);
  }
  function showPoint(p) {
    try { p.call(NS+'point',[JSON.stringify(POINT)]); } catch (_) { /* Optional gameplay hint. */ }
  }
  mp.events.add(NS+'claim',async (p,...args)=>{
    if(args.length) return;
    let ctx,s;
    try {
      ctx=getContext(p);
      if(!ctx || !atPickup(p))return;
      const previous=pending.get(p);
      const time=now();
      if(previous && (previous.busy || time-previous.last<1000))return;
      s={busy:true,last:time};pending.set(p,s);
      const active=()=>{
        const c=getContext(p);
        return pending.get(p)===s && c && c.owner===ctx.owner && c.characterId===ctx.characterId;
      };
      const answer=msg=>{if(active())p.outputChatBox(msg);};
      let result;
      try {
        const store=await getStore();
        if(!active() || !atPickup(p))return;
        const connection=await connectionFor(store);
        if(!active() || !atPickup(p))return;
        result=await grant(connection,{owner:ctx.owner,characterId:ctx.characterId,...REWARD});
      } catch(_) {
        answer('Пункт прибытия недоступен. Попробуйте ещё раз.');
        return;
      }
      if(!active())return;
      if(result.code==='granted' || result.code==='replayed'){
        try { p.call(NS+'point',['null']); } catch (_) { /* Still tell the player what the database committed. */ }
        answer(result.code==='granted'?'Пункт прибытия: добавлено в инвентарь — Вода ×1. Открыть: /inv.':'Этот персонаж уже получил воду в пункте прибытия.');
      } else if(result.code==='full') answer('Инвентарь заполнен. Нужна одна свободная ячейка.');
      else answer('Не удалось получить воду. Попробуйте ещё раз.');
    } catch(_) { /* A stale native entity/chat failure must not undo the committed reward. */ }
    finally { if(s && pending.get(p)===s)s.busy=false; }
  });
  mp.events.add('playerQuit',p=>pending.delete(p));
  return {showPoint};
}
module.exports={install,POINT};
