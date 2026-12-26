'use strict';

const {createExamRegistry,normalizeRoute,hasLicense}=require('./licenses');
const {isWithin}=require('../inventory/world-proximity');
const {hasCourierWork,hasConstructionShift}=require('../jobs/active-work');
const identity=c=>c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&
  typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647;
const result=code=>({code});

// Private school controller. Its route IDs must be dedicated entries in the
// shared temporary fleet's server-only catalog. No client events or timers are
// registered here; a future closed-profile installer owns their lifecycle.
function createNativeSchool(c,{routes,fleet,getContext,now=Date.now,limit=32}){
  if(!['allocate','owns','revoke','sweep'].every(k=>typeof fleet?.[k]==='function')||
    typeof getContext!=='function'||typeof now!=='function'||!Number.isSafeInteger(limit)||limit<1||limit>64||
    !Array.isArray(routes)||routes.length<1||routes.length>8)throw new TypeError('Invalid native school');
  const catalog=new Map();
  for(const entry of routes){
    const route=normalizeRoute(entry);
    if(!route||catalog.has(route.id))throw new TypeError('Invalid native school route');
    catalog.set(route.id,route);
  }
  const players=new Map(),characters=new Map();
  function context(p){try{const ctx=getContext(p);return identity(ctx)?ctx:null;}catch(_){return null;}}
  function current(s){
    const ctx=context(s.player);
    return players.get(s.player)===s&&characters.get(s.characterId)===s&&ctx&&ctx.owner===s.owner&&ctx.characterId===s.characterId;
  }
  const exams=createExamRegistry(c,{routes:[...catalog.values()],getContext,now,limit,
    ownsExamVehicle:(p,v,r)=>{
      const s=players.get(p);
      return !!s&&s.vehicle===v&&s.route.id===r.id&&!!current(s)&&fleet.owns(p,v,r.id);
    }});
  function cancel(p){
    const s=players.get(p);if(!s)return;
    players.delete(p);if(characters.get(s.characterId)===s)characters.delete(s.characterId);
    exams.cancel(p);
    if(s.vehicle)fleet.revoke(p,s.vehicle,s.route.id);
  }
  function finish(s,code){
    if(players.get(s.player)!==s)return null;
    cancel(s.player);return code;
  }
  async function request(p,routeId,attempt=null){
    const route=catalog.get(routeId),ctx=context(p);
    if(!route||!ctx)return result('denied');
    if(players.has(p)||characters.has(ctx.characterId))return result('busy');
    if(players.size>=limit)return result('capacity');
    const s={player:p,owner:ctx.owner,characterId:ctx.characterId,route,attempt,state:'checking',pending:false};
    players.set(p,s);characters.set(s.characterId,s);
    try{
      const owner=await c.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2',[s.owner,s.characterId]);
      if(!owner.rows.length||!current(s))return finish(s,result('denied'))||result('denied');
      const licensed=await hasLicense(c,s.owner,s.characterId,route.category);
      if(!current(s))return finish(s,result('denied'))||result('denied');
      if(licensed)return finish(s,result('already_licensed'));
      // A profile switch never clears durable work. Existing migration-aware
      // read guards also cover trial work without initializing those systems.
      const busy=await hasCourierWork(c,s.characterId)||await hasConstructionShift(c,s.characterId);
      if(!current(s))return finish(s,result('denied'))||result('denied');
      if(busy)return finish(s,result('activeShift'));
      const time=now();if(!Number.isFinite(time))return finish(s,result('unavailable'));
      const assigned=fleet.allocate(p,routeId);
      if(assigned.code!=='spawned')return finish(s,result(assigned.code));
      s.vehicle=assigned.vehicle;
      // Do not allow a mismatched catalog entry to begin an exam.
      const v=s.vehicle;
      if(!current(s)||!fleet.owns(p,v,routeId)||!Number.isInteger(v.model)||(v.model>>>0)!==(route.modelHash>>>0)||
        !isWithin({x:v.position.x,y:v.position.y,z:v.position.z,dimension:v.dimension},route.points[0],5)){
        if(players.get(p)!==s){fleet.revoke(p,v,route.id);return result('denied');}
        return finish(s,result('unavailable'));
      }
      s.readyAt=time;s.state='ready';
      return {code:'ready',category:route.category,point:route.points[0],seconds:60};
    }catch(_){return finish(s,result('unavailable'))||result('denied');}
  }
  async function advance(s){
    if(s.pending||s.state==='checking')return null;
    s.pending=true;
    try{
      const p=s.player,v=s.vehicle,t=now();
      if(!current(s)||!fleet.owns(p,v,s.route.id)||!Number.isFinite(t))return finish(s,result('failed'));
      if(s.state==='ready'){
        if(t<s.readyAt||t-s.readyAt>=60000)return finish(s,result('failed'));
        if(!p.vehicle)return null;
        if(p.vehicle!==v||p.seat!==0||v.getOccupant(0)!==p)return finish(s,result('failed'));
        const r=await exams.begin(p,v,s.route.id);
        if(players.get(p)!==s)return null;
        if(r.code!=='started')return finish(s,r);
        s.state='running';return r;
      }
      const r=await exams.pulse(p);
      if(players.get(p)!==s)return null;
      if(r.code==='active'||r.code==='busy')return r;
      return finish(s,r);
    }catch(_){return finish(s,result('failed'));}
    finally{s.pending=false;}
  }
  async function tick(onResult){
    // The future installer calls every 250ms without waiting for a slow
    // different player's database operation. A record's pending guard prevents
    // overlapping calls; the exam itself detects stale native observations.
    fleet.sweep();
    const out=await Promise.all([...players.values()].map(async s=>{
      const r=await advance(s);if(!r)return null;
      const message={player:s.player,attempt:s.attempt,result:r};
      if(typeof onResult==='function')onResult(message);
      return message;
    }));
    return out.filter(Boolean);
  }
  return {request,tick,cancel};
}
module.exports={createNativeSchool};
