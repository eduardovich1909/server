'use strict';

const {testConfig}=require('../characters/domain');
const {prepareOwnership,vehicleId,listOwned,readOwned}=require('./ownership');
const {createLifecycle}=require('./lifecycle');
const {createNativeAdapter,normalizeBay,atKiosk}=require('./native');
const NS='regal:garage:';
const INTERVAL=1000;

function options(env,config){
  const raw=env?.REGAL_GARAGE_BAY;
  if(env?.REGAL_GARAGE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||
    typeof raw!=='string'||raw.length===0||raw.length>2048)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    return normalizeBay(JSON.parse(raw));
  }catch(_err){return null;}
}

function install(mp,{bay:configuredBay,getStore,getContext,getIdentity,now=Date.now,createAdapter=createNativeAdapter,prepare=prepareOwnership}){
  const bay=normalizeBay(configuredBay);
  if(!bay)throw new TypeError('Invalid garage bay');
  const requests=new WeakMap(),actors=new WeakMap(),opens=new WeakMap(),retired=new WeakSet();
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
  return {showPoint,observeDriver,observeRefuelDriver,readOwnedRegistryState};
}

module.exports={options,install};
