'use strict';
// Closed adapter contract, deliberately not installed by production boot until
// the native client, focus, mixed topology and in-game acceptance are ready.
const {testConfig}=require('../characters/domain');
const {normalizeLocations,createDealerSession}=require('./dealer-session');
const {isWithin}=require('../inventory/world-proximity');
const spawns=require('../characters/spawns');
const NS='regal:dealer:',INTERVAL=1000;
const incompatible=['REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_CONSTRUCTION_ENABLED'];
function options(env,config){
  const raw=env?.REGAL_DEALER_LOCATIONS;
  if(env?.REGAL_DEALER_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||
    incompatible.some(k=>env[k]==='1')||typeof raw!=='string'||raw.length===0||raw.length>16384)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    const locations=normalizeLocations(JSON.parse(raw));if(!locations)return null;
    const points=spawns.publicPoints().map(p=>({...spawns.position(p.id),dimension:0})),slots=[];
    if(env.REGAL_GARAGE_ENABLED==='1'){
      const bay=require('./session').options(env,config);if(!bay)return null;
      points.push({...bay.kiosk,dimension:bay.dimension});slots.push({...bay.slot,dimension:bay.dimension});
    }
    if(env.REGAL_COURIER_ENABLED==='1'){
      const route=require('../jobs/session').options(env,config);if(!route)return null;
      points.push(route.pickup,route.dropoff);
    }
    if(locations.some(d=>points.some(p=>isWithin(p,d.point,8))||slots.some(p=>isWithin(p,d.point,10))))return null;
    return locations;
  }catch(_){return null;}
}
const requestId=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(v);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
const dealerId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const same=(a,b)=>a&&b&&a.owner===b.owner&&a.characterId===b.characterId;
function install(mp,{env,config,getStore,getContext,now=Date.now}){
  const locations=options(env,config);if(!locations)return null;
  if(typeof getContext!=='function'||typeof getStore!=='function')throw new TypeError('Invalid dealer adapter');
  const states=new WeakMap(),retired=new WeakSet(),active=new Set();
  const identity=p=>{try{const c=retired.has(p)?null:getContext(p);return c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647?{owner:c.owner,characterId:c.characterId}:null;}catch(_){return null;}};
  const session=createDealerSession({locations,getStore,getContext:identity,now});
  const keyOf=c=>JSON.stringify([c.owner,c.characterId]);
  const shape=(action,args)=>requestId(args[0])&&(action==='open'?args.length===2&&dealerId(args[1]):action==='buy'?args.length===3&&hex(args[1])&&hex(args[2]):args.length===2&&hex(args[1]));
  async function handle(action,p,args){
    if(!shape(action,args))return;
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
      try{p.call(NS+'result',[args[0],JSON.stringify(result)]);}catch(_){}
    }finally{
      active.delete(key);state.pending=false;
      if(!same(c,identity(p))&&states.get(p)===state){session.close(p);states.delete(p);}
    }
  }
  for(const action of ['open','buy','settle'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  // The client must send the exact open request id, even before its response.
  // An old close cannot close a new generation; close is never a DB action.
  mp.events.add(NS+'close',(p,...args)=>{
    if(args.length!==1||!requestId(args[0]))return;
    const state=states.get(p);if(!state||!same(state.identity,identity(p))||state.generation!==args[0])return;
    session.close(p);states.set(p,{identity:state.identity,time:state.time,pending:false,generation:null});
  });
  mp.events.add('playerQuit',p=>{retired.add(p);session.close(p);states.delete(p);});
  return Object.freeze({announce(p){if(!identity(p))return;try{p.call(NS+'points',[JSON.stringify(locations.map(d=>({id:d.id,point:d.point})))]);}catch(_){}}});
}
module.exports={options,install};
