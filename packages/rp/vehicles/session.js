'use strict';

const {testConfig}=require('../characters/domain');
const {prepareOwnership,vehicleId,listOwned,readOwned}=require('./ownership');
const {createLifecycle}=require('./lifecycle');
const {createNativeAdapter,normalizeBay,atKiosk}=require('./native');
const NS='regal:garage:';
const INTERVAL=1000;
const LOCATION_TTL=8000,MAX_LOCATION_PENDING=4;
const monotonic=()=>Number(process.hrtime.bigint()/1000000n);

function options(env,config){
  const raw=env?.REGAL_GARAGE_BAY;
  if(env?.REGAL_GARAGE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||
    typeof raw!=='string'||raw.length===0||raw.length>2048)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    return normalizeBay(JSON.parse(raw));
  }catch(_err){return null;}
}

function install(mp,{bay:configuredBay,getStore,getContext,getIdentity,now=Date.now,createAdapter=createNativeAdapter,prepare=prepareOwnership,nativeLocationAccepted=false,locationNow=monotonic}){
  const bay=normalizeBay(configuredBay);
  if(!bay)throw new TypeError('Invalid garage bay');
  const requests=new WeakMap(),actors=new WeakMap(),opens=new WeakMap(),retired=new WeakSet();
  const locationPending=new WeakSet(),locationActors=new Set();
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
  function resolvePlayer(claim){
    const player=actors.get(claim.session);
    if(!player||requests.get(player)!==claim.session)return null;
    const c=getContext(player);
    return c&&c.owner===claim.owner&&c.characterId===claim.characterId?player:null;
  }

  const adapter=createAdapter(mp,{bay,resolvePlayer});
  const lifecycle=createLifecycle({
    // handle() gets past lazy initialization before handing a claim here.
    query:async(...a)=>(await connection()).query(...a)
  },{...adapter,isCurrent:claim=>!!resolvePlayer(claim),
    isSelected:(player,identity)=>typeof getIdentity==='function'&&getIdentity(player)===identity});

  async function handle(action,player,args){
    if(args.length!==2)return;
    const [requestId,id]=args;
    if(typeof requestId!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(requestId)||!vehicleId(id,action==='list'))return;
    if(!atKiosk(player,bay))return;
    const c=getContext(player);
    if(!c)return;
    const time=now(),previous=requests.get(player);
    if(previous&&(previous.active||time-previous.time<INTERVAL))return;
    const session={active:true,time};
    const claim={owner:c.owner,characterId:c.characterId,id,session};
    requests.set(player,session);
    actors.set(session,player);
    let code='unavailable',snapshot={status:'unavailable'};
    try{
      const db=await connection();
      if(!resolvePlayer(claim)||!atKiosk(player,bay))return;
      if(action==='list'){
        const result=await listOwned(db,claim.owner,claim.characterId,id);
        if(result)snapshot={status:'ready',vehicles:result.vehicles.map(v=>({
          ...v,state:lifecycle.stateForOwned(claim.owner,claim.characterId,v.id)
        })),nextCursor:result.nextCursor};
      }else code=(await lifecycle[action](claim)).code;
    } catch(_err){ /* Generic status only; no PostgreSQL or native details. */ }
    finally{
      if(resolvePlayer(claim)){
        session.active=false;
        if(atKiosk(player,bay))try{
          if(action==='list')player.call(NS+'snapshot',[requestId,JSON.stringify(snapshot)]);
          else player.call(NS+'result',[requestId,code]);
        }catch(_err){}
      }else if(requests.get(player)===session)requests.delete(player);
      actors.delete(session);
    }
  }

  function showPoint(player){
    try{player.call(NS+'point',[JSON.stringify({...bay.kiosk,dimension:bay.dimension})]);}catch(_err){}
  }
  mp.events.add(NS+'requestOpen',(p,...args)=>{
    if(args.length||!getContext(p)||!atKiosk(p,bay))return;
    const time=now(),previous=opens.get(p);
    if(previous!==undefined&&time-previous<INTERVAL)return;
    opens.set(p,time);try{p.call(NS+'open',[]);}catch(_err){}
  });
  mp.events.add(NS+'list',(p,...args)=>handle('list',p,args));
  mp.events.add(NS+'spawn',(p,...args)=>handle('spawn',p,args));
  mp.events.add(NS+'return',(p,...args)=>handle('returnVehicle',p,args));
  mp.events.add('playerQuit',p=>{requests.delete(p);opens.delete(p);if(p&&typeof p==='object')retired.add(p);});
  // Private API only, not a remote, timer or player-visible field.
  function observeDriver(player){
    try{
      const identity=typeof getIdentity==='function'?getIdentity(player):null;
      return identity?lifecycle.observeDriver(player,identity):null;
    }catch(_err){return null;}
  }
  function observeRefuelDriver(player){
    try{
      const identity=typeof getIdentity==='function'?getIdentity(player):null;
      return identity?lifecycle.observeRefuelDriver(player,identity):null;
    }catch(_err){return null;}
  }
  // Private read-only view of the SAME world registry. Never initializes
  // storage or grants a vehicle action. Verify exact current selected owner
  // and actual existing ownership again; no arbitrary registry ID projection.
  async function readOwnedRegistryState(player,identity,id){
    if(!player||typeof player!=='object'||!identity||typeof identity!=='object'||!vehicleId(id)||/\s/.test(id))return null;
    const owner=identity.owner,characterId=identity.characterId,ready=initialization;
    function current(){try{const c=getContext(player);return !retired.has(player)&&typeof getIdentity==='function'&&getIdentity(player)===identity&&
      identity.owner===owner&&identity.characterId===characterId&&c&&c.owner===owner&&c.characterId===characterId&&initialization===ready;}catch(_){return false;}}
    try{
      if(!ready||!current())return null;
      const db=await ready;if(!current())return null;
      const record=await readOwned(db,owner,characterId,id);if(!record||record.id!==id||!current())return null;
      const state=lifecycle.stateForOwned(owner,characterId,id);
      return current()&&state===lifecycle.stateForOwned(owner,characterId,id)?state:null;
    }catch(_){return null;}
  }
  // Separate accepted native-location read, not the registry status above.
  // No default acceptance, no lazy DB preparation, no player/client position
  // claim, no route/remotes. Only an exact current existing owned entity.
  async function ownedLocationRead(player,identity,id,expectedModel,apply){
    if(nativeLocationAccepted!==true||typeof (apply?adapter.readOwnedStoppedLocation:adapter.readOwnedLocation)!=='function'||typeof locationNow!=='function'||
      !player||typeof player!=='object'||!identity||typeof identity!=='object'||!vehicleId(id)||/\s/.test(id))return null;
    let owner,characterId,ready;
    try{owner=identity.owner;characterId=identity.characterId;ready=initialization;}catch(_err){return null;}
    if(typeof owner!=='string'||owner.length<1||owner.length>128||typeof characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(characterId)||
      /\s/.test(characterId)||Number(characterId)>2147483647||!ready)return null;
    let start,dimension,last;
    try{start=locationNow();dimension=player.dimension;last=start;}catch(_err){return null;}
    if(!Number.isSafeInteger(start)||start<0||start>Number.MAX_SAFE_INTEGER-LOCATION_TTL||!Number.isSafeInteger(dimension)||dimension<0)return null;
    const k=JSON.stringify([owner,characterId]);
    if(locationPending.has(player)||locationActors.has(k)||locationActors.size>=MAX_LOCATION_PENDING)return null;
    function current(){
      try{const c=getContext(player),t=locationNow();
        if(!Number.isSafeInteger(t)||t<last||t-start>=LOCATION_TTL||retired.has(player)||initialization!==ready||
          player.dimension!==dimension||!Number.isFinite(player.health)||player.health<=0||typeof getIdentity!=='function'||getIdentity(player)!==identity||
          identity.owner!==owner||identity.characterId!==characterId||!c||c.owner!==owner||c.characterId!==characterId)return false;
        last=t;return true;
      }catch(_err){return false;}
    }
    locationPending.add(player);locationActors.add(k);
    try{
      if(!current())return null;
      const before=lifecycle.observeOwnedLocation(player,identity,id,!!apply);if(!before||before.dimension!==dimension||expectedModel!==null&&before.model!==expectedModel||!current())return null;
      const db=await ready;if(!current())return null;
      const record=await readOwned(db,owner,characterId,id);if(!record||record.id!==id||record.model!==before.model||!current())return null;
      const after=lifecycle.observeOwnedLocation(player,identity,id,!!apply);
      if(!after||after.generation!==before.generation||after.model!==record.model||after.dimension!==dimension||!current())return null;
      // Only the latest stable native sample in the same entity generation,
      // with no opaque handle, owner, vehicle ID or historical location.
      const point=Object.freeze({position:after.position,dimension:after.dimension});
      if(!apply)return point;
      // Route requires a stopped sample before/after SQL and at each guard.
      // Retain exact native generation/position only within the trusted
      // callback lifetime. A moving target or retired owner cannot attest
      // an old waypoint. Never expose the handle or permit later use.
      let proofLive=true;
      function guard(){
        if(!proofLive||!current()){proofLive=false;return false;}
        const sample=lifecycle.observeOwnedLocation(player,identity,id,true);
        proofLive=!!sample&&sample.generation===after.generation&&sample.model===record.model&&sample.dimension===dimension&&
          ['x','y','z'].every(k=>sample.position[k]===point.position[k])&&current();
        return proofLive;
      }
      try{
        if(!guard())return null;const result=await apply(point,guard);
        return guard()?result:null;
      }finally{proofLive=false;}
    }catch(_err){return null;}finally{locationPending.delete(player);locationActors.delete(k);}
  }
  function readOwnedNativeLocation(player,identity,id,...extra){
    return extra.length?Promise.resolve(null):ownedLocationRead(player,identity,id,null,null);
  }
  // PRIVATE server-only closure; caller must resolve a current observed row,
  // obtain explicit accepted waypoint authority, and never expose it remotely.
  function withOwnedNativeLocation(player,identity,id,model,apply,...extra){
    if(extra.length||typeof model!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(model)||/\s/.test(model)||typeof apply!=='function')return Promise.resolve(null);
    return ownedLocationRead(player,identity,id,model,apply);
  }
  return {showPoint,observeDriver,observeRefuelDriver,readOwnedRegistryState,readOwnedNativeLocation,withOwnedNativeLocation};
}

module.exports={options,install};
