'use strict';

const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {position}=require('../characters/spawns');
const {prepareCourier,activeDelivery,startDelivery,finishDelivery,validRoute}=require('./courier');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const NS='regal:courier:';
const INTERVAL=1000;
const point=({x,y,z,dimension})=>Object.freeze({x,y,z,dimension});
function normalizeRoute(r){
  if(!validRoute(r))return null;
  return Object.freeze({id:r.id,pickup:point(r.pickup),dropoff:point(r.dropoff),reward:r.reward,
    minSeconds:r.minSeconds,maxSeconds:r.maxSeconds});
}
function options(env,config){
  const raw=env?.REGAL_COURIER_ROUTE;
  if(env?.REGAL_COURIER_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    // Only an explicitly enabled, validated private test profile gets a trial route.
    // The test reward is not a production economy setting. Existing saved jobs keep their own terms.
    if(raw===undefined)return normalizeRoute({id:'airport_legion_trial',
      pickup:{...position('airport'),dimension:0},dropoff:{...position('legion'),dimension:0},
      reward:'250',minSeconds:90,maxSeconds:2700});
    if(typeof raw!=='string'||raw.length===0||raw.length>2048)return null;
    return normalizeRoute(JSON.parse(raw));
  }catch(_){return null;}
}
function install(mp,{route:configured,getStore,getContext,now=Date.now,prepare=prepareCourier}){
  const route=normalizeRoute(configured);
  if(!route)throw new TypeError('Invalid courier route');
  const requests=new WeakMap();
  let initialization;
  function connection(){
    if(!initialization){
      initialization=Promise.resolve().then(getStore).then(async s=>{
        await prepare(s.connection);
        return s.connection;
      }).catch(e=>{initialization=null;throw e;});
    }
    return initialization;
  }
  const offer=()=>({pickup:route.pickup,reward:route.reward});
  function atPickup(p){return isWithin(interactionOrigin(p),route.pickup,3);}
  async function handle(action,p,args){
    if(args.length!==(action==='finish'?2:1))return;
    const [requestId,jobId]=args;
    if(typeof requestId!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(requestId)||
      (action==='finish'&&(typeof jobId!=='string'||!/^[0-9a-f]{32}$/.test(jobId))))return;
    if(action==='start'&&!atPickup(p))return;
    const ctx=getContext(p);
    if(!ctx)return;
    const time=now(),prev=requests.get(p);
    if(prev&&(prev.busy||time-prev.time<INTERVAL))return;
    const session={busy:true,time};
    const identity={owner:ctx.owner,characterId:ctx.characterId};
    requests.set(p,session);
    const current=()=>{
      if(requests.get(p)!==session)return null;
      const c=getContext(p);
      return c&&c.owner===identity.owner&&c.characterId===identity.characterId?p:null;
    };
    let result={code:'unavailable'};
    try{
      const db=await connection();
      if(!current())return;
      if(action==='sync'){
        const job=await activeDelivery(db,identity.owner,identity.characterId);
        result=job?{code:'active',job}:{code:'ready',...offer()};
      }else if(action==='start'){
        if(!atPickup(current()))result={code:'position'};
        else result=await startDelivery(db,{...identity,jobId:randomBytes(16).toString('hex')},route,current);
      }else{
        result=await finishDelivery(db,{...identity,jobId},current);
        if(['paid','replayed','expired'].includes(result.code)){
          // A replay of an old receipt must not hide a newer active delivery.
          try{
            const job=await activeDelivery(db,identity.owner,identity.characterId);
            result=job?{...result,job}:{...result,...offer()};
          }catch(_){ /* Preserve the confirmed receipt; client can resync. */ }
        }
      }
    }catch(_){ /* Never send database or native error details. */ }
    finally{
      if(current()){
        session.busy=false;
        try{p.call(NS+'result',[requestId,JSON.stringify(result)]);}catch(_){}
      }else if(requests.get(p)===session)requests.delete(p);
    }
  }
  function announce(p){
    // Called only by the authenticated character spawn path. The client asks
    // for sync after character selection; no database read before that.
    try{p.call(NS+'available',[]);}catch(_){}
  }
  for(const action of ['sync','start','finish'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  mp.events.add('playerQuit',p=>requests.delete(p));
  function directory(p){try{return getContext(p)&&Number.isFinite(p.health)&&p.health>0&&p.dimension===route.pickup.dimension?{id:'trial-courier',pickup:point(route.pickup)}:null;}catch(_){return null;}}
  return {announce,directory};
}
module.exports={options,install};
