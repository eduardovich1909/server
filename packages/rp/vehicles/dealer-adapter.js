'use strict';
// Closed adapter contract: boot is opt-in only on a validated private test
// profile with installed neighbours. Released flags remain disabled.
const {createDealerSession}=require('./dealer-session');
const {options,resolveProfile}=require('./dealer-profile');
const NS='regal:dealer:',INTERVAL=1000;
const requestId=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(v);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const dealerId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const same=(a,b)=>a&&b&&a.owner===b.owner&&a.characterId===b.characterId&&a.lifecycle===b.lifecycle;
function install(mp,{env,config,getStore,getContext,now=Date.now}){
  const profile=resolveProfile(env,config);if(!profile)return null;
  const {locations,scenes}=profile,sceneById=new Map(scenes.map(s=>[s.id,s]));
  if(typeof getContext!=='function'||typeof getStore!=='function')throw new TypeError('Invalid dealer adapter');
  const states=new WeakMap(),retired=new WeakSet(),active=new Set(),epochs=new WeakMap(),dead=new WeakSet(),transition=new WeakSet();
  const validPlayer=p=>p&&typeof p==='object';
  const blocked=p=>dead.has(p)||transition.has(p);
  const identity=p=>{try{const c=retired.has(p)?null:getContext(p);return c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647?{owner:c.owner,characterId:c.characterId,lifecycle:epochs.get(p)}:null;}catch(_){return null;}};
  const session=createDealerSession({locations,getStore,getContext:identity,now});
  const keyOf=c=>JSON.stringify([c.owner,c.characterId]);
  const shape=(action,args)=>requestId(args[0])&&(action==='open'?args.length===2&&dealerId(args[1]):action==='buy'?args.length===3&&hex(args[1])&&hex(args[2]):action==='recover'?args.length===1:args.length===2&&hex(args[1]));
  async function handle(action,p,args){
    if(!shape(action,args)||!validPlayer(p)||(['open','buy','ack'].includes(action)&&blocked(p)))return;
    const c=identity(p);if(!c)return;
    const key=keyOf(c),time=now(),previous=states.get(p);
    if(previous&&!same(c,previous.identity))session.close(p);
    if(active.has(key)||previous?.pending||previous&&same(c,previous.identity)&&time-previous.time<INTERVAL)return;
    // Buy only from an explicitly opened generation. Settlement can happen
    // without an open generation, including after reconnect or closing UI.
    const generation=previous&&same(c,previous.identity)?previous.generation:null;
    if(action==='buy'&&!generation)return;
    // A live/unknown generation requires explicit close before a new offer.
    if(action==='open'&&generation)return;
    const state={identity:c,time,pending:true,generation:action==='open'?args[0]:generation};
    states.set(p,state);active.add(key);
    const current=()=>states.get(p)===state&&same(c,identity(p));
    try{
      let result;
      try{result=await session[action](p,...args.slice(1));}catch(_){result={code:action==='open'?'unavailable':'unknown'};}
      if(!current())return;
      if(action==='open'&&result.code!=='offers'){
        // A failed new open must not leave the preceding quote reachable.
        session.close(p);state.generation=null;
      }
      // Native-only scene metadata is tied to this authenticated, current
      // confirmed nonempty offer. Never announce scene coordinates globally.
      if(action==='open'&&result.code==='offers'&&result.offers.length&&sceneById.has(result.dealerId))result={...result,scene:sceneById.get(result.dealerId)};
      try{p.call(NS+'result',[args[0],JSON.stringify(result)]);}catch(_){}
    }finally{
      active.delete(key);state.pending=false;
      if(!same(c,identity(p))&&states.get(p)===state){session.close(p);states.delete(p);}
    }
  }
  for(const action of ['open','buy','settle','recover','ack'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  // The client must send the exact open request id, even before its response.
  // An old close cannot close a new generation; close is never a DB action.
  mp.events.add(NS+'close',(p,...args)=>{
    if(args.length!==1||!requestId(args[0]))return;
    const state=states.get(p);if(!state||!same(state.identity,identity(p))||state.generation!==args[0])return;
    session.close(p);states.set(p,{identity:state.identity,time:state.time,pending:false,generation:null});
  });
  // Observe actual server lifecycle events. Merely sampling health/position
  // after SQL cannot distinguish an intervening death/respawn or seat ABA.
  // Retire the exact generation synchronously, including any pending ACK.
  function invalidate(p){
    const prior=states.get(p);epochs.set(p,{});session.close(p);
    const c=identity(p);
    if(prior&&c)states.set(p,{identity:c,time:prior.time,pending:false,generation:null});
    else states.delete(p);
  }
  function start(p){if(validPlayer(p)){transition.add(p);invalidate(p);}}
  function finish(p){if(validPlayer(p)){transition.delete(p);invalidate(p);}}
  function death(p){if(validPlayer(p)){dead.add(p);invalidate(p);}}
  function spawn(p){if(validPlayer(p)){dead.delete(p);transition.delete(p);invalidate(p);}}
  for(const name of ['playerStartEnterVehicle','playerStartExitVehicle'])mp.events.add(name,start);
  for(const name of ['playerEnterVehicle','playerExitVehicle'])mp.events.add(name,finish);
  mp.events.add('playerDeath',death);mp.events.add('playerSpawn',spawn);
  mp.events.add('playerQuit',p=>{if(validPlayer(p)){retired.add(p);invalidate(p);}});
  return Object.freeze({announce(p){if(!identity(p))return;try{p.call(NS+'points',[JSON.stringify(locations.map(d=>({id:d.id,point:d.point})))]);}catch(_){}}});
}
module.exports={options,install};
