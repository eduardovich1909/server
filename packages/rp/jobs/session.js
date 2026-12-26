'use strict';

const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {position}=require('../characters/spawns');
const {prepareCourier,activeDelivery,startDelivery,finishDelivery,readDeliveryReceipt,validRoute}=require('./courier');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const NS='regal:courier:';
const INTERVAL=1000;
const point=({x,y,z,dimension})=>Object.freeze({x,y,z,dimension});
function normalizeRoute(r){
  if(!validRoute(r))return null;
  return Object.freeze({id:r.id,pickup:point(r.pickup),dropoff:point(r.dropoff),reward:r.reward,
    minSeconds:r.minSeconds,maxSeconds:r.maxSeconds});
}
const standardTrial=()=>normalizeRoute({id:'airport_legion_trial',
  pickup:{...position('airport'),dimension:0},dropoff:{...position('legion'),dimension:0},
  reward:'250',minSeconds:90,maxSeconds:2700});
function options(env,config){
  const raw=env?.REGAL_COURIER_ROUTE;
  if(env?.REGAL_COURIER_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    // Only an explicitly enabled, validated private test profile gets a trial route.
    // The test reward is not a production economy setting. Existing saved jobs keep their own terms.
    if(raw===undefined)return standardTrial();
    if(typeof raw!=='string'||raw.length===0||raw.length>2048)return null;
    return normalizeRoute(JSON.parse(raw));
  }catch(_){return null;}
}
// QA is a separate, branded server profile; the ordinary options() deny QA
// unchanged. No client route or custom QA prices, no external Pulse profile.
const qaProfiles=new WeakMap(),qaInstalled=new WeakSet();
function qaOptions(env,config){
  try{
    const grant=require('../qa/features').options(env,config,'courierTrial');
    if(!grant)return null;
    const role=testConfig(env.REGAL_QA_DATABASE_URL,config,true).user;
    const profile=Object.freeze({route:standardTrial()});
    qaProfiles.set(profile,{grant,role});return profile;
  }catch(_){return null;}
}
async function verifyQaDatabase(db,role){
  const result=await db.query("SELECT current_database() AS database,current_user AS role,session_user AS \"sessionRole\", "+
    "(NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) "+
    "AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) "+
    "AND NOT EXISTS (SELECT 1 FROM pg_database d WHERE d.datname='regal_test' AND has_database_privilege(current_user,d.oid,'CONNECT'))) AS isolated "+
    "FROM pg_roles r WHERE r.rolname=current_user");
  const row=result?.rows?.length===1?result.rows[0]:null;
  if(!row||row.database!=='regal_qa'||row.role!==role||row.sessionRole!==role||row.isolated!==true)throw Error('QA courier database unavailable');
}
function installQa(mp,{profile,getStore,getIdentity,now=Date.now}){
  const qa=qaProfiles.get(profile);
  if(!qa||!mp||qaInstalled.has(mp))throw TypeError('Invalid isolated QA courier profile');
  qaInstalled.add(mp);
  return install(mp,{route:profile.route,getStore,getIdentity,now,allowOwner:qa.grant.allows,
    prepare:async db=>{await verifyQaDatabase(db,qa.role);await prepareCourier(db);}});
}
function install(mp,{route:configured,getStore,getIdentity,now=Date.now,prepare=prepareCourier,allowOwner=()=>true}){
  const route=normalizeRoute(configured);
  if(!route||typeof getIdentity!=='function'||typeof mp?.players?.at!=='function'||typeof mp.players.exists!=='function')throw new TypeError('Invalid courier route or native identity');
  const requests=new WeakMap(),retired=new WeakSet();
  function selected(p,nativeId){
    try{
      if(!p||retired.has(p)||!Number.isSafeInteger(nativeId)||nativeId<0||p.id!==nativeId||
        mp.players.at(nativeId)!==p||mp.players.exists(p)!==true||!Number.isFinite(p.health)||p.health<=0)return null;
      const i=getIdentity(p);
      return i&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&allowOwner(i.owner)===true&&
        typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&!/[\r\n]/.test(i.characterId)&&Number(i.characterId)<=2147483647&&
        p.id===nativeId&&mp.players.at(nativeId)===p&&mp.players.exists(p)===true&&
        // exists() can still return true while the original pool ID is
        // recycled during the native observation. Reprove the exact wrapper.
        mp.players.at(nativeId)===p&&p.id===nativeId?i:null;
    }catch(_){return null;}
  }
  function nativeId(p){try{return p?.id;}catch(_){return null;}}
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
    const needsJob=action==='finish'||action==='recover';
    if(args.length!==(needsJob?2:1))return;
    const [requestId,jobId]=args;
    if(typeof requestId!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(requestId)||
      (needsJob&&(typeof jobId!=='string'||!/^[0-9a-f]{32}$/.test(jobId))))return;
    if(action==='start'&&!atPickup(p))return;
    const id=nativeId(p),ctx=selected(p,id);
    if(!ctx)return;
    const time=now(),prev=requests.get(p);
    if(prev&&(prev.busy||time-prev.time<INTERVAL))return;
    const session={busy:true,time,revoked:false};
    const identity={owner:ctx.owner,characterId:ctx.characterId};
    requests.set(p,session);
    const current=()=>{
      if(session.revoked||requests.get(p)!==session)return null;
      const c=selected(p,id);
      if(!c||c!==ctx||c.owner!==identity.owner||c.characterId!==identity.characterId){session.revoked=true;return null;}
      // Native pool callbacks can overlap quit or selected scope replacement.
      let latest;try{latest=getIdentity(p);}catch(_){}
      if(latest!==ctx||latest.owner!==identity.owner||latest.characterId!==identity.characterId||
        session.revoked||requests.get(p)!==session||retired.has(p)){session.revoked=true;return null;}
      return p;
    };
    let result={code:'unavailable'};
    try{
      const db=await connection();
      if(!current())return;
      if(action==='sync'){
        const job=await activeDelivery(db,identity.owner,identity.characterId);
        result=job?{code:'active',job}:{code:'ready',...offer()};
      }else if(action==='recover'){
        const receipt=await readDeliveryReceipt(db,{...identity,jobId});
        if(!current())return;
        if(!receipt)result={code:'unknown'};
        else{
          result={code:'recovered',receipt};
          try{
            const job=await activeDelivery(db,identity.owner,identity.characterId);
            result=job?{...result,job}:{...result,...offer()};
          }catch(_){ /* Exact recovered receipt is independent of fresh route read. */ }
        }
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
    if(selected(p,nativeId(p)))try{p.call(NS+'available',[]);}catch(_){}
  }
  for(const action of ['sync','start','finish','recover'])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  mp.events.add('playerQuit',p=>{retired.add(p);requests.delete(p);});
  for(const event of ['playerDeath','playerSpawn','playerStartEnterVehicle','playerStartExitVehicle','playerEnterVehicle','playerExitVehicle'])mp.events.add(event,p=>requests.delete(p));
  function directory(p){try{return selected(p,nativeId(p))&&p.dimension===route.pickup.dimension?{id:'trial-courier',pickup:point(route.pickup)}:null;}catch(_){return null;}}
  return {announce,directory};
}
module.exports={options,install,qaOptions,installQa};
