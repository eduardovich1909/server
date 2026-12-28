'use strict';
const {testConfig}=require('../characters/domain');
const {rankOptions,readRank,normalizeThresholds,DEFAULT_THRESHOLDS}=require('./progression');
const {randomBytes}=require('crypto');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {selectedScope}=require('../inventory/hydration-session');
const {prepareShifts,activeShift,startShift,endShift,readShiftReport}=require('./shifts');
const ns='regal:jobs:';
const listings=new WeakSet();
function position(p){if(!p||![p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||!Number.isSafeInteger(p.dimension)||p.dimension<0)return null;return {x:p.x,y:p.y,z:p.z,dimension:p.dimension};}
function normalize(raw){const p=position(raw);return p&&Number.isFinite(raw.heading)&&raw.heading>=0&&raw.heading<360?Object.freeze({...p,heading:raw.heading}):null;}
function options(env,config){
  if(env?.REGAL_DELIVERY_OFFICE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||!rankOptions(env))return null;
  const raw=env.REGAL_DELIVERY_OFFICE_POINT;if(typeof raw!=='string'||raw.length===0||raw.length>512)return null;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return normalize(JSON.parse(raw));}catch(_){return null;}
}
// One listing handler can serve courier + construction + school, or standalone
// construction. Providers expose confirmed public points, never mutation rights.
function installListing(mp,{getContext,getJobs,getSchools=()=>[],embeddedMap=false,roadLayer=null,now=Date.now}){
  if(listings.has(mp))return false;
  const requests=new WeakMap();
  mp.events.add(ns+'request',(p,...args)=>{
    const [key]=args;if(args.length!==1||typeof key!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)||!Number.isFinite(p.health)||p.health<=0)return;
    try{if(!getContext(p))return;}catch(_){return;}
    const t=now();if(t-(requests.get(p)??-Infinity)<1000)return;requests.set(p,t);
    try{
      const jobs=getJobs(p),schools=getSchools(p);
      if(Array.isArray(jobs)&&jobs.length||Array.isArray(schools)&&schools.length)
        p.call(ns+'result',[key,JSON.stringify({status:'ready',jobs,...(embeddedMap===true?{embeddedMap:true,...(roadLayer?{roadLayer}:{})}:{}),...(Array.isArray(schools)&&schools.length?{schools}: {})})]);
    }catch(_){}
  });
  mp.events.add('playerQuit',p=>requests.delete(p));listings.add(mp);return true;
}
function install(mp,{office:configured,getContext,getIdentity,getStore,ordersAvailable=()=>false,uniformKit=null,getService=()=>null,now=Date.now,coordinator=null,getSchools=()=>[],getConstruction=()=>null,embeddedMap=false,roadLayer=null,thresholds=DEFAULT_THRESHOLDS}){
  const office=normalize(configured),cfg=normalizeThresholds(thresholds);if(!cfg||!office||typeof getContext!=='function')throw new Error('Invalid delivery office');
  // The actual dispatcher is a native static ped; no fake workplace is
  // advertised if it could not be instantiated. Verified coordinates required.
  const npc=mp.peds.new(mp.joaat('s_m_m_postal_01'),new mp.Vector3(office.x,office.y,office.z),{dynamic:false,frozen:true,invincible:true,heading:office.heading,dimension:office.dimension});
  if(!npc||typeof mp.peds.exists!=='function'||!mp.peds.exists(npc)){try{npc?.destroy?.();}catch(_){}throw new Error('Dispatcher unavailable');}
  const allowed=p=>{try{return !!getContext(p)&&p.dimension===office.dimension&&mp.peds.exists(npc);}catch(_){return false;}};
  const officeRequests=new WeakMap();let initialization;
  const near=p=>allowed(p)&&isWithin(interactionOrigin(p),office,3);
  function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{
      await prepareShifts(s.connection);return s.connection;
    }).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  const uniform=uniformKit?require('./uniform').createUniform({kit:uniformKit,modelHash:mp.joaat('mp_m_freemode_01'),getContext,read:async(owner,id)=>activeShift(await connection(),owner,id)}):null;
  async function handle(action,p,args){
    if(args.length!==(action==='officeOpen'?1:2))return;
    const [key,choice]=args;
    if(typeof key!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)||!near(p))return;
    if((action==='officeEnd'||action==='officeRestore')&&(typeof choice!=='string'||!/^[0-9a-f]{32}$/.test(choice)))return;
    const ctx=getContext(p);if(!ctx)return;
    const identity={owner:ctx.owner,characterId:ctx.characterId};
    const scope=typeof getIdentity==='function'?selectedScope(mp,p,p.id,getIdentity,identity.owner,identity.characterId):()=>true;
    if(!scope())return;
    const t=now(),previous=officeRequests.get(p);
    const field=action==='officeOpen'?'readAt':'mutationAt';
    if(previous&&(previous.busy||t-(previous[field]??-Infinity)<1000))return;
    const request={...previous,busy:true,[field]:t};officeRequests.set(p,request);
    const current=()=>{try{
      const c=getContext(p);return officeRequests.get(p)===request&&!!c&&c.owner===identity.owner&&c.characterId===identity.characterId&&scope();
    }catch(_){return false;}};
    const authorize=()=>current()&&near(p)&&(!lease||coordinator.current(lease));
    let result={code:'unavailable'},uniformShift,lease;
    try{
      const service=ordersAvailable()?getService():null;
      if((action==='officeStart'&&choice!=='walk'&&(!service||!['scooter','van'].includes(choice)))||(action==='officeRestore'&&!service))result={code:'invalid'};
      else{
        if(coordinator&&action!=='officeOpen'){
          lease=coordinator.acquire(p,'work');
          if(!lease){result={code:'activityBusy'};return;}
        }
        const db=await connection();
        if(!authorize())return;
        if(action==='officeOpen')result={code:'ready',shift:await activeShift(db,identity.owner,identity.characterId)};
        else if(action==='officeStart')result=choice==='walk'?await startShift(db,{...identity,shiftId:randomBytes(16).toString('hex'),transport:'walk'},authorize):await service.start(p,choice,lease);
        else if(action==='officeRestore')result=await service.restore(p,choice,lease);
        else{
          const active=service?await activeShift(db,identity.owner,identity.characterId):null;
          if(!authorize())return;
          result=active?.shiftId===choice&&active.transport!=='walk'?await service.end(p,choice,lease):await endShift(db,{...identity,shiftId:choice},authorize);
        }
        if(authorize()){
          // Rank is durable even when native transport is disabled or fails.
          // An optional snapshot failure must not undo the result of a shift
          // mutation or grant a license/assignment on the rank-only fallback.
          let snapshot=null;
          try{snapshot=service?await service.describe(p):null;}catch(_){}
          if(!authorize())return;
          if(!snapshot)try{
            const progress=await readRank(db,identity.owner,identity.characterId,cfg);
            if(progress)snapshot={...progress,scooter:false,van:false,assigned:false,transportAvailable:false};
          }catch(_){}
          if(authorize()&&snapshot)result={...result,service:snapshot};
        }
        if(uniform&&(result.code==='ready'||result.shift)){
          // A replay of an old ended shift must not remove a newer active uniform.
          uniformShift=result.code==='replayed'?await activeShift(db,identity.owner,identity.characterId):result.shift?.state==='active'?result.shift:null;
        }
      }
    }catch(_){/* no database details in client responses */}
    finally{
      try{if(current()){
        if(uniform&&uniformShift!==undefined){
          const uniformStatus=uniform.observe(p,identity,uniformShift);
          result={...result,uniformStatus};
        }
        if(near(p))try{const call=p.call,payload=JSON.stringify(ordersAvailable()?{...result,ordersReady:true}:result);if(current()&&near(p)&&current())Reflect.apply(call,p,[ns+'officeResult',[key,payload]]);}catch(_){}
      }}finally{coordinator?.release(lease);if(officeRequests.get(p)===request)request.busy=false;}
    }
  }
  function announce(p){if(allowed(p))try{
    p.call(ns+'available',[]);
    if(typeof getStore==='function')p.call(ns+'officeLocation',[JSON.stringify(position(office))]);
  }catch(_){};}
  installListing(mp,{getContext,getSchools,embeddedMap,roadLayer,now,getJobs:p=>{
    const jobs=allowed(p)?[{id:'courier',office:position(office)}]:[],builder=getConstruction(p);
    if(builder)jobs.push(builder);return jobs;
  }});
  if(typeof getStore==='function')for(const action of ['officeOpen','officeStart','officeEnd','officeRestore'])mp.events.add(ns+action,(p,...args)=>handle(action,p,args));
  // Exact historical report lookup is SELECT-only; never run the end
  // mutation, transport return, uniform changes or lazy migrations.
  if(typeof getStore==='function'&&typeof getIdentity==='function'&&typeof mp.players?.at==='function'&&typeof mp.players?.exists==='function')
    mp.events.add(ns+'officeReport',async(p,...args)=>{
      const [key,shiftId]=args;
      if(args.length!==2||typeof key!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)||typeof shiftId!=='string'||!/^[0-9a-f]{32}$/.test(shiftId))return;
      let identity,id;
      try{identity=getIdentity(p);id=p.id;}catch(_){return;}
      if(!identity||!Number.isSafeInteger(id)||id<0)return;
      const owner=identity.owner,characterId=identity.characterId;
      const previous=officeRequests.get(p),time=now();
      if(previous&&(previous.busy||time-(previous.readAt??-Infinity)<1000))return;
      const request={...previous,busy:true,readAt:time};
      let lost=false;
      const current=()=>{
        if(lost)return false;
        try{
          if(officeRequests.get(p)===request&&near(p)&&p.id===id&&mp.players.at(id)===p&&mp.players.exists(p)===true&&
            mp.players.at(id)===p&&p.id===id&&getIdentity(p)===identity&&mp.players.at(id)===p&&p.id===id&&
            getIdentity(p)===identity&&identity.owner===owner&&identity.characterId===characterId&&officeRequests.get(p)===request)return true;
        }catch(_){}
        lost=true;return false;
      };
      officeRequests.set(p,request);
      try{
        if(!current())return;
        let result={code:'unavailable'};
        try{const store=await getStore();if(!current())return;result=await readShiftReport(store.connection,{owner,characterId,shiftId});}catch(_){}
        if(current())try{const call=p.call,payload=JSON.stringify(result);if(current())Reflect.apply(call,p,[ns+'officeResult',[key,payload]]);}catch(_){}
      }finally{if(officeRequests.get(p)===request)request.busy=false;}
    });
  if(uniform)mp.events.add('playerSpawn',p=>{if(getContext(p))void uniform.refresh(p);});
  mp.events.add('playerQuit',p=>{officeRequests.delete(p);uniform?.drop(p);});
  return {announce,isNear:near,refreshUniform:p=>uniform?.refresh(p),uniformBaseApplied:(p,id,complete)=>uniform?.baseApplied(p,id,complete)};
}
// Coordinator installs this only as the sole fallback listing, never beside
// the full directory, school or construction listing. Actual installed trial
// session provides current pickup; no fake dispatcher or office.
function installTrialListing(mp,{courier,getContext,now=Date.now,embeddedMap=false}={}){
  if(typeof courier?.directory!=='function'||typeof getContext!=='function')return null;
  const getJobs=p=>{const entry=courier.directory(p);return entry?.id==='trial-courier'?[entry]:[];};
  if(!installListing(mp,{getContext,getJobs,now,embeddedMap:embeddedMap===true}))return null;
  return {announce(p){try{if(getJobs(p).length)p.call(ns+'available',[]);}catch(_){}}};
}
module.exports={options,install,installListing,installTrialListing};
