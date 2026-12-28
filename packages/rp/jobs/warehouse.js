'use strict';
// Closed test profile only; no default locations, prices, or public launch.
const {randomBytes}=require('crypto');
const {options:officeOptions}=require('./directory');
const {validRoute}=require('./courier');
const {normalizeRates,quoteSingle,quoteBatch}=require('./pricing');
const {activeShift}=require('./shifts');
const {routeScope,cityDenial,readProgression,rankOptions,normalizeThresholds,DEFAULT_THRESHOLDS}=require('./progression');
const {prepareParcels,activeParcel,startParcel,prepareHandoff,finishParcel,markFragileDamaged,startBatch,activeBatch,prepareBatchHandoff,finishBatchParcel,readSettlement}=require('./parcels');
const {createFragileMonitor}=require('./fragile-monitor');
const {recipientPoints,createRecipients}=require('./recipients');
const {selectedScope}=require('../inventory/hydration-session');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const HANDOFF_MS=1400,HANDOFF_TICK=100;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const NS='regal:delivery:',TYPES=new Set(['documents','food','parcel']);
const point=({x,y,z,dimension})=>Object.freeze({x,y,z,dimension});
const same=(a,b)=>a&&b&&a.x===b.x&&a.y===b.y&&a.z===b.z&&a.dimension===b.dimension;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const routeId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const validAddress=v=>typeof v==='string'&&v===v.trim()&&v.length>=1&&v.length<=64&&!/[\u0000-\u001f\u007f]/.test(v);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
function normalizeBatches(groups,pickup,normalIds,rates){
  if(!Array.isArray(groups)||groups.length<1||groups.length>2)return null;
  const ids=new Set(normalIds),groupIds=new Set(),result=[];
  for(const g of groups){
    if(!g||!routeId(g.id)||groupIds.has(g.id)||!Array.isArray(g.routes)||g.routes.length<3||g.routes.length>5)return null;
    groupIds.add(g.id);const routes=[];
    const quote=rates?quoteBatch(g.routes,rates):null;
    if(rates&&!quote)return null;
    const prices=new Map((quote?.lines||[]).map(line=>[line.id,line.reward]));
    let reward=0n,xp=0;
    for(const raw of g.routes){
      const r=rates?{...raw,reward:prices.get(raw.id)}:raw;
      if(!validRoute(r)||r.type!=='parcel'||ids.has(r.id)||!validAddress(r.address)||!same(r.pickup,pickup)||
        !Number.isInteger(r.xp)||r.xp<1||r.xp>100000||!routeScope(r,true)||routes.some(x=>distance(x.dropoff,r.dropoff)<=6))return null;
      ids.add(r.id);reward+=BigInt(r.reward);xp+=r.xp;
      routes.push(Object.freeze({id:r.id,type:'parcel',address:r.address,pickup,dropoff:point(r.dropoff),reward:r.reward,xp:r.xp,minSeconds:r.minSeconds,maxSeconds:r.maxSeconds}));
    }
    if(reward>9007199254740991n)return null;
    result.push(Object.freeze({id:g.id,routes:Object.freeze(routes),reward:String(reward),xp}));
  }
  return Object.freeze(result);
}
function normalize(routes,office,cityEnabled=false,fragileEnabled=false,batchEnabled=false,groups=[],pricingEnabled=false,rawRates=null){
  const rates=pricingEnabled?normalizeRates(rawRates):null;if(pricingEnabled&&!rates)return null;
  if(!Array.isArray(routes)||routes.length<1||routes.length>(fragileEnabled?4:3))return null;
  const ids=new Set(),types=new Set(),result=[];
  let pickup;
  for(const raw of routes){
    const quote=rates?quoteSingle(raw,rates):null;if(rates&&!quote)return null;
    const r=rates?{...raw,reward:quote.reward}:raw;
    if(!validRoute(r)||(!TYPES.has(r.type)&&!(fragileEnabled&&r.type==='fragile'))||types.has(r.type)||ids.has(r.id)||
      !validAddress(r.address)||
      !Number.isInteger(r.xp)||r.xp<1||r.xp>100000||!routeScope(r,cityEnabled))return null;
    if(!pickup)pickup=point(r.pickup);
    if(!same(pickup,r.pickup)||office&&(pickup.dimension!==office.dimension||distance(pickup,office)<6||distance(pickup,office)>200))return null;
    ids.add(r.id);types.add(r.type);
    result.push(Object.freeze({id:r.id,type:r.type,address:r.address,scope:routeScope(r,cityEnabled),pickup,dropoff:point(r.dropoff),reward:r.reward,xp:r.xp,minSeconds:r.minSeconds,maxSeconds:r.maxSeconds}));
  }
  if(!result.some(r=>r.scope==='local'&&r.type!=='fragile'))return null;
  const batches=batchEnabled?normalizeBatches(groups,pickup,ids,rates):Object.freeze([]);
  return batches?Object.freeze({pickup,cityEnabled,fragileEnabled,batchEnabled,batches,pricingEnabled,rates,routes:Object.freeze(result)}):null;
}
function options(env,config,office){
  if(env?.REGAL_DELIVERY_ORDERS_ENABLED!=='1'||env.REGAL_INVENTORY_ENABLED!=='1'||env.REGAL_COURIER_ENABLED==='1'||!office)return null;
  const configured=officeOptions(env,config),thresholds=rankOptions(env);
  if(!thresholds||!configured||!same(configured,office))return null;
  const raw=env.REGAL_DELIVERY_WAREHOUSE_ROUTES;
  if(typeof raw!=='string'||raw.length===0||raw.length>6144)return null;
  const cityEnabled=env.REGAL_DELIVERY_CITY_ENABLED==='1',fragileEnabled=env.REGAL_DELIVERY_FRAGILE_ENABLED==='1',batchEnabled=env.REGAL_DELIVERY_BATCH_ENABLED==='1',pricingEnabled=env.REGAL_DELIVERY_PRICING_ENABLED==='1';
  if((cityEnabled||fragileEnabled||batchEnabled)&&env.REGAL_DELIVERY_TRANSPORT_ENABLED!=='1')return null;
  const groups=env.REGAL_DELIVERY_BATCH_ROUTES;
  if(batchEnabled&&(typeof groups!=='string'||groups.length===0||groups.length>16384))return null;
  const rateConfig=env.REGAL_DELIVERY_RATES;
  if(pricingEnabled&&(typeof rateConfig!=='string'||rateConfig.length===0||rateConfig.length>2048))return null;
  try{
    const settings=normalize(JSON.parse(raw),configured,cityEnabled,fragileEnabled,batchEnabled,batchEnabled?JSON.parse(groups):[],pricingEnabled,pricingEnabled?JSON.parse(rateConfig):null);
    const recipientEnabled=env.REGAL_DELIVERY_RECIPIENT_NPC_ENABLED==='1';
    return settings&&(!recipientEnabled||recipientPoints(settings,configured))?Object.freeze({...settings,thresholds,recipientEnabled,embeddedMap:env.REGAL_DELIVERY_EMBEDDED_MAP_ENABLED==='1'}):null;
  }catch(_){return null;}
}
function install(mp,{warehouse:configured,roadLayer=null,getStore,getContext,getIdentity,now=Date.now,pause=sleep,getService=()=>null,schedule=(fn,ms)=>{const t=setInterval(fn,ms);t.unref?.();}}){
  const warehouse=normalize(configured?.routes,null,configured?.cityEnabled===true,configured?.fragileEnabled===true,configured?.batchEnabled===true,configured?.batches,configured?.pricingEnabled===true,configured?.rates);
  const thresholds=normalizeThresholds(configured?.thresholds===undefined?DEFAULT_THRESHOLDS:configured.thresholds);
  if(!thresholds||!warehouse||!same(warehouse.pickup,configured.pickup)||typeof getStore!=='function'||typeof getContext!=='function')throw new Error('Invalid warehouse');
  const recipients=configured.recipientEnabled===true?createRecipients(mp,warehouse):null;
  const recipientReady=destination=>!recipients||recipients.available(destination);
  const routesReady=routes=>routes.every(r=>recipientReady(r.dropoff));
  const withRecipients=(current,ready)=>()=>ready()?current():null;
  const recipientResult=(result,ready)=>result.code==='position'&&!ready()?{code:'recipientUnavailable'}:result;
  const requests=new WeakMap();let initialization;
  const offer=r=>({routeId:r.id,type:r.type,address:r.address,reward:r.reward,xp:r.xp,...(r.scope==='city'?{scope:'city'}:{})});
  const routeById=new Map(warehouse.routes.map(r=>[r.id,r]));
  const batchById=new Map(warehouse.batches.map(g=>[g.id,g]));
  const batchRoutes=new Map(warehouse.batches.flatMap(g=>g.routes.map(r=>[r.id,r])));
  const batchOffer=g=>({groupId:g.id,count:g.routes.length,reward:g.reward,xp:g.xp});
  const eligible=(g,profile,shift)=>profile.maxBatch>=g.routes.length&&!cityDenial(profile,shift.transport);
  function decorate(job,batched=false){
    const r=(batched?batchRoutes:routeById).get(job.routeId);
    // Stored coordinates and receipt are authoritative after configuration changes.
    return {...job,address:r&&same(r.dropoff,job.destination)?r.address:'Адрес по GPS',type:job.type||(r&&r.type!=='fragile'&&same(r.dropoff,job.destination)?r.type:'parcel')};
  }
  const decorateBatch=batch=>({...batch,jobs:batch.jobs.map(job=>decorate(job,true))});
  function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{await prepareParcels(s.connection);return s.connection;}).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  function context(p){try{const c=getContext(p);return c&&p.dimension===warehouse.pickup.dimension&&Number.isFinite(p.health)&&p.health>0?c:null;}catch(_){return null;}}
  const near=p=>isWithin(interactionOrigin(p),warehouse.pickup,3);
  const monitor=createFragileMonitor({getContext:context,getVehicle:(p,id,mode)=>getService()?.assignedVehicle?.(p,id,mode),now,
    onDamage:async(input,proof,p)=>{
      const result=await markFragileDamaged(await connection(),input,proof);
      const c=context(p);
      if(result.code==='damaged'&&c?.owner===input.owner&&c.characterId===input.characterId)try{p.call(NS+'damaged',[input.jobId]);}catch(_){}
      return result;
    }});
  schedule(()=>monitor.pulse(),500);
  const state=async(db,identity,shift,assigned,p,current)=>{

    const job=await activeParcel(db,identity.owner,identity.characterId,shift.shiftId);
    if(job){
      if(job.type==='fragile'&&current())monitor.track(p,{...identity,shiftId:shift.shiftId,jobId:job.jobId},shift.transport,job.remainingSeconds*1000);
      return {code:'active',job:decorate(job)};
    }
    const batch=await activeBatch(db,identity.owner,identity.characterId,shift.shiftId);
    if(batch?.missing)return {code:'missing'};
    // Issuance flags control offers, not settlement of already-issued parcels.
    if(batch)return {code:'batch',batch:decorateBatch(batch)};
    const again=await activeShift(db,identity.owner,identity.characterId);
    return again?.shiftId===shift.shiftId?(assigned()?{code:'ready',pickup:warehouse.pickup}:{code:'transportRequired'}):{code:'offShift'};
  };
  // Only the server starts, times and ends the animation. Do not retain a DB lock during it.
  async function handoff(p,key,jobId,destination,current){
    const origin=interactionOrigin(current());
    const present=()=>{const location=interactionOrigin(current());return isWithin(location,destination,3)&&isWithin(location,origin,1);};
    if(!recipientReady(destination))return {code:'recipientUnavailable'};
    if(!present())return {code:'interrupted'};
    if(typeof p.playAnimation!=='function'||typeof p.stopAnimation!=='function')return {code:'animationUnavailable'};
    let started=false,result={code:'ready'};
    try{
      if(p.playAnimation('mp_common','givetake1_a',8,48)===false)return {code:'animationUnavailable'};started=true;
      p.call(NS+'handoff',[key,JSON.stringify({jobId,durationMs:HANDOFF_MS})]);
      for(let elapsed=0;elapsed<HANDOFF_MS;elapsed+=HANDOFF_TICK){
        await pause(HANDOFF_TICK);if(!recipientReady(destination)){result={code:'recipientUnavailable'};break;}if(!present()){result={code:'interrupted'};break;}
      }
    }catch(_){result={code:'animationUnavailable'};}
    finally{
      if(started&&current())try{if(p.stopAnimation()===false)result={code:'animationUnavailable'};}catch(_){result={code:'animationUnavailable'};}
    }
    if(result.code==='ready'&&!recipientReady(destination))return {code:'recipientUnavailable'};
    if(result.code==='ready'&&!present())return {code:'interrupted'};
    return result;
  }
  async function handle(action,p,args){
    const issuing=action==='start'||action==='batchStart',atWarehouse=action==='open'||issuing;
    const settlement=action==='settlement';
    if(action==='batchStart'&&!warehouse.batchEnabled||(!settlement?args.length!==(action==='batchFinish'?3:issuing||action==='finish'?2:1):args.length!==3&&args.length!==4))return;
    const [key,arg,line,batchId]=args;
    if(settlement&&(!hex(arg)||!hex(line)||args.length===4&&!hex(batchId)))return;
    if(typeof key!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)||issuing&&!routeId(arg)||(action==='finish'||action==='batchFinish')&&!hex(arg)||action==='batchFinish'&&!hex(line))return;
    if(atWarehouse&&!near(p))return;
    const ctx=context(p);if(!ctx)return;
    const identity={owner:ctx.owner,characterId:ctx.characterId},time=now(),previous=requests.get(p);
    const scope=typeof getIdentity==='function'?selectedScope(mp,p,p.id,getIdentity,identity.owner,identity.characterId):()=>true;
    if(!scope())return;
    const field=action==='sync'||settlement?'syncAt':action==='open'?'openAt':'mutationAt';
    if(previous&&(previous.busy||time-(previous[field]??-Infinity)<1000))return;
    const session={...previous,busy:true,revoked:false,[field]:time};requests.set(p,session);
    const held=()=>requests.get(p)===session&&!session.revoked;
    const current=()=>{if(!held())return null;const c=context(p);return held()&&c&&c.owner===identity.owner&&c.characterId===identity.characterId&&scope()&&held()?p:null;};
    let result={code:'unavailable'};
    try{
      const db=settlement?(initialization?await initialization:(await getStore()).connection):await connection();if(!current())return;
      if(settlement){result=await readSettlement(db,{...identity,shiftId:arg,jobId:line,batchId});return;}
      if(atWarehouse&&!near(current())){result={code:'position'};return;}
      const shift=await activeShift(db,identity.owner,identity.characterId);
      if(!current())return;
      const service=getService();
      if(!shift){result={code:'offShift'};return;}
      // For new issuance an exact service assignment is mandatory. Ordinary
      // parcels already in inventory can be handed over on foot; fragile cargo
      // still needs its separate observed integrity proof.
      const assigned=()=>shift.transport==='walk'||service?.hasAssignment?.(p,shift.shiftId,shift.transport)===true;
      if(action==='sync'||action==='open'){
        if(action==='open'&&!near(current())){result={code:'position'};return;}
        result=await state(db,identity,shift,assigned,p,current);
        if(action==='open'&&result.code==='ready'){
          const profile=await readProgression(db,identity.owner,identity.characterId,thresholds);
          if(!profile||!near(current())||!assigned()){result={code:'unavailable'};return;}
          result={code:'offers',pickup:warehouse.pickup,rank:profile.rank.id,offers:warehouse.routes.filter(r=>recipientReady(r.dropoff)).filter(r=>r.type==='fragile'?!cityDenial(profile,shift.transport)&&monitor.available(p,{...identity,shiftId:shift.shiftId},shift.transport):r.scope==='local'||!cityDenial(profile,shift.transport)).map(offer),...(warehouse.batchEnabled?{batches:warehouse.batches.filter(g=>routesReady(g.routes)&&eligible(g,profile,shift)).map(batchOffer)}:{})};
        }
      }else if(action==='batchStart'){
        const group=batchById.get(arg);
        if(!group){result={code:'invalid'};return;}
        const ready=()=>routesReady(group.routes);if(!ready()){result={code:'recipientUnavailable'};return;}
        const input={...identity,shiftId:shift.shiftId,batchId:randomBytes(16).toString('hex')};
        const items=group.routes.map(route=>({route,jobId:randomBytes(16).toString('hex')}));
        result=recipientResult(await startBatch(db,input,items,withRecipients(current,ready),assigned,thresholds),ready);
        if(result.batch)result={...result,batch:decorateBatch(result.batch)};
      }else if(action==='start'){
        const r=routeById.get(arg);
        if(!r){result={code:'invalid'};return;}
        const ready=()=>recipientReady(r.dropoff);if(!ready()){result={code:'recipientUnavailable'};return;}
        const guarded=withRecipients(current,ready);
        const input={...identity,shiftId:shift.shiftId,jobId:randomBytes(16).toString('hex')};
        if(r.type==='fragile'){
          monitor.track(p,input,shift.transport,r.maxSeconds*1000,false);
          try{
            result=await startParcel(db,input,r,guarded,assigned,warehouse.cityEnabled,(id,s,mode)=>monitor.ready(p,id,s,mode),thresholds);
            if(result.code==='started')monitor.commit(input.jobId,input.shiftId);
          }finally{if(result.code!=='started')monitor.drop(input.jobId,input.shiftId);}
        }else result=await startParcel(db,input,r,guarded,assigned,warehouse.cityEnabled,undefined,thresholds);

        result=recipientResult(result,ready);
        if(result.job)result={...result,job:decorate(result.job)};
      }else if(action==='batchFinish'){
        const input={...identity,shiftId:shift.shiftId,batchId:arg,jobId:line};
        result=await prepareBatchHandoff(db,input,current);
        if(result.code==='ready'){
          const destination=result.destination,ready=()=>recipientReady(destination);
          result=await handoff(p,key,line,destination,current);
          if(result.code==='ready')result=recipientResult(await finishBatchParcel(db,input,withRecipients(current,ready)),ready);
        }
        if(['paid','replayed','expired'].includes(result.code))try{
          const next=await state(db,identity,shift,assigned,p,current);
          result={...result,...(next.batch?{batch:next.batch}:next.job?{job:next.job}:next.code==='ready'?{pickup:warehouse.pickup}:{})};
        }catch(_){/* Keep confirmed cash receipt even if resync failed. */}
      }else{
        const input={...identity,shiftId:shift.shiftId,jobId:arg};
        const before=await activeParcel(db,identity.owner,identity.characterId,shift.shiftId);
        if(before?.jobId===arg&&before.type==='fragile'&&current())monitor.track(p,input,shift.transport,before.remainingSeconds*1000);
        const intact=(id,s)=>monitor.intact(p,id,s);
        result=await prepareHandoff(db,input,current,intact);
        if(result.code==='ready'){
          const destination=result.destination;
          result=await handoff(p,key,arg,destination,current);
          const ready=()=>recipientReady(destination);
          if(result.code==='ready')result=recipientResult(await finishParcel(db,input,withRecipients(current,ready),intact),ready);
        }
        if(['paid','replayed','expired','damaged'].includes(result.code))try{
          monitor.drop(arg,shift.shiftId);
          const next=await state(db,identity,shift,assigned,p,current);
          result={...result,...(next.job?{job:next.job}:next.code==='ready'?{pickup:warehouse.pickup}:{})};
        }catch(_){/* Keep confirmed cash receipt even if resync failed. */}
      }
    }catch(_){/* No database details returned. */}
    finally{
      try{if(current()){
        const call=p.call,payload=JSON.stringify(result);if(current())Reflect.apply(call,p,[NS+'result',[key,payload]]);
      }}catch(_){}finally{if(requests.get(p)===session){if(session.revoked)requests.delete(p);else session.busy=false;}}
    }
  }
  function announce(p){if(context(p))try{p.call(NS+'available',configured.embeddedMap===true?(roadLayer?[true,JSON.stringify(roadLayer)]:[true]):[]);}catch(_){};}
  for(const action of ['sync','settlement','open','start','finish','batchFinish',...(warehouse.batchEnabled?['batchStart']:[])])mp.events.add(NS+action,(p,...args)=>handle(action,p,args));
  // A native respawn can reuse the selected identity, ID and entity wrapper.
  // Retire that request even if death and spawn both finish between samples.
  // Keep the busy tombstone until its in-flight SQL/animation unwinds; a
  // replacement request must not race the old handoff.
  function retire(p){const r=requests.get(p);if(!r)return;r.revoked=true;if(!r.busy)requests.delete(p);}
  mp.events.add('playerDeath',retire);mp.events.add('playerSpawn',retire);
  mp.events.add('playerQuit',retire);
  return {announce};
}
module.exports={options,install};
