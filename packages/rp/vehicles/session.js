'use strict';

const {testConfig}=require('../characters/domain');
const {prepareOwnership,vehicleId,listOwned,readOwned}=require('./ownership');
const {createLifecycle}=require('./lifecycle');
const {createNativeAdapter,normalizeBay,atKiosk}=require('./native');
const NS='regal:garage:';
const INTERVAL=1000;
const LOCATION_TTL=8000,MAX_LOCATION_PENDING=4;
const monotonic=()=>Number(process.hrtime.bigint()/1000000n);
// The optional closed staging host never duplicates a live garage registry.
const installedGarage=new WeakSet(),installedClosedStage=new WeakSet();

function options(env,config){
  const raw=env?.REGAL_GARAGE_BAY;
  if(env?.REGAL_GARAGE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||
    typeof raw!=='string'||raw.length===0||raw.length>2048)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    return normalizeBay(JSON.parse(raw));
  }catch(_err){return null;}
}

function install(mp,{bay:configuredBay,getStore,getContext,getIdentity,now=Date.now,createAdapter=createNativeAdapter,prepare=prepareOwnership,nativeLocationAccepted=false,locationNow=monotonic,interactionAllowed=()=>true,customsStage}){
  const bay=normalizeBay(configuredBay);
  if(!bay||typeof interactionAllowed!=='function')throw new TypeError('Invalid garage bay');
  const stageDead=new WeakSet(),stageTransition=new WeakSet();
  const allowed=p=>{try{return !stageDead.has(p)&&!stageTransition.has(p)&&interactionAllowed(p)===true;}catch(_){return false;}};
  if(installedClosedStage.has(mp.events)||customsStage!==undefined&&installedGarage.has(mp.events))throw TypeError('Duplicate closed Customs stage');
  if(customsStage!==undefined)try{
    if(customsStage?.privateNativeTest!==true||customsStage.runtimeConfig?.port!==22205)throw Error();
    testConfig(customsStage.databaseUrl,customsStage.runtimeConfig);
  }catch(_err){throw TypeError('Missing closed Customs stage profile');}
  const pinned=customsStage?.pinnedTarget,publicStageDisabled=customsStage?.publicInteractionsDisabled===true;
  if(publicStageDisabled&&(!pinned||typeof pinned.owner!=='string'||typeof pinned.characterId!=='string'||!vehicleId(pinned.vehicleId)||typeof pinned.model!=='string'))throw TypeError('Missing closed Customs target');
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
  // The selected context is a fresh DTO; the selected identity is the
  // actual generation object. Pin it and the original native numeric ID.
  function exactMember(player,id){
    try{
      if(!player||retired.has(player)||!Number.isSafeInteger(id)||id<0||player.id!==id||mp.players.at(id)!==player)return false;
      let exists=false;try{exists=mp.players.exists(player)===true;}catch(_){}
      if(!exists)exists=mp.players.exists(id)===true;
      return exists&&player.id===id&&mp.players.at(id)===player&&player.id===id&&!retired.has(player);
    }catch(_err){return false;}
  }
  const sameFields=(ctx,owner,id)=>ctx&&ctx.owner===owner&&ctx.characterId===id;
  function selected(player,nativeId,identity,owner,id){
    try{
      if(!exactMember(player,nativeId)||!identity||typeof getIdentity!=='function'||getIdentity(player)!==identity||
        !sameFields(identity,owner,id)||!sameFields(getContext(player),owner,id)||!exactMember(player,nativeId))return false;
      // Do not call another native getter after this bounded scope readback.
      return getIdentity(player)===identity&&sameFields(identity,owner,id)&&player.id===nativeId&&!retired.has(player);
    }catch(_err){return false;}
  }
  function capture(player){
    try{
      const nativeId=player.id,identity=getIdentity(player),owner=identity?.owner,id=identity?.characterId;
      if(typeof owner!=='string'||!owner||typeof id!=='string'||!id||!selected(player,nativeId,identity,owner,id))return null;
      return Object.freeze({nativeId,identity,owner,characterId:id});
    }catch(_err){return null;}
  }
  const matches=(p,s)=>!!s&&selected(p,s.nativeId,s.identity,s.owner,s.characterId);
  function resolvePlayer(claim){
    const s=claim.session,player=actors.get(s);
    if(!player||s.revoked||requests.get(player)!==s)return null;
    if(!allowed(player)){s.revoked=true;return null;}
    if(s.scope.owner!==claim.owner||s.scope.characterId!==claim.characterId||!matches(player,s.scope)||requests.get(player)!==s||actors.get(s)!==player||!allowed(player)){s.revoked=true;return null;}
    return player;
  }
  function kioskScope(player,scope){return allowed(player)&&matches(player,scope)&&atKiosk(player,bay)&&matches(player,scope)&&allowed(player);}
  function send(player,event,args,current){
    try{const call=player.call;if(typeof call==='function'&&current())Reflect.apply(call,player,[event,args]);}catch(_err){}
  }

  const adapter=createAdapter(mp,{bay,resolvePlayer,...(customsStage!==undefined?{customsStage}:{})});
  const dbFacade={query:async(...a)=>(await connection()).query(...a),tx:async(...a)=>(await connection()).tx(...a)};
  let closedCustomsStage,withVehicleAccess;
  if(customsStage!==undefined){
    const {normalizeCustomsStage}=require('./native'),stage=normalizeCustomsStage(customsStage,bay);
    if(!stage||['stageCustoms','resolveCustomsStage','discardCustomsStage'].some(k=>typeof adapter[k]!=='function'))throw TypeError('Missing closed Customs stage');
    const catalog=require('./customs').createCustomsCatalog(customsStage.catalog,customsStage.approved);
    if(!catalog)throw TypeError('Missing closed Customs stage catalog');
    withVehicleAccess=require('./customs-quarantine').createCustomsLifecycleGate(dbFacade);
    closedCustomsStage={stage:(vehicle,claim)=>catalog.read(vehicle.model)&&(!pinned||pinned.model===vehicle.model)?adapter.stageCustoms(vehicle,claim):null,resolve:adapter.resolveCustomsStage,discard:adapter.discardCustomsStage,
      createRestore:resolveQuarantined=>require('./customs-native-restore').createCustomsNativeRestore({mp,catalog:customsStage.catalog,approved:customsStage.approved,
        db:dbFacade,nativeRestorationAccepted:true,quarantineDimension:stage.dimension,isCurrent:claim=>!!resolvePlayer(claim),resolveQuarantined})};
  }
  const lifecycle=createLifecycle({
    // handle() gets past lazy initialization before handing a claim here.
    query:async(...a)=>(await connection()).query(...a)
  },{...adapter,withVehicleAccess,closedCustomsStage,isCurrent:claim=>!!resolvePlayer(claim),
    isSelected:(player,identity)=>{const s=capture(player);return !!s&&s.identity===identity;}});

  async function handle(action,player,args){
    if(args.length!==2)return;
    const [requestId,id]=args;
    if(typeof requestId!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(requestId)||!vehicleId(id,action==='list'))return;
    const scope=capture(player);if(!kioskScope(player,scope))return;
    const time=now(),previous=requests.get(player);
    if(previous&&(previous.active||time-previous.time<INTERVAL))return;
    const session={active:true,time,scope,revoked:false};
    const claim={owner:scope.owner,characterId:scope.characterId,id,session};
    requests.set(player,session);
    actors.set(session,player);
    let code='unavailable',snapshot={status:'unavailable'};
    try{
      const db=await connection();
      if(!resolvePlayer(claim)||!atKiosk(player,bay)||!resolvePlayer(claim))return;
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
        const current=()=>!!resolvePlayer(claim)&&atKiosk(player,bay)&&!!resolvePlayer(claim);
        if(action==='list')send(player,NS+'snapshot',[requestId,JSON.stringify(snapshot)],current);
        else send(player,NS+'result',[requestId,code],current);
      }else if(requests.get(player)===session)requests.delete(player);
      actors.delete(session);
    }
  }

  function showPoint(player){
    if(publicStageDisabled)return;
    const scope=capture(player);if(scope)send(player,NS+'point',[JSON.stringify({...bay.kiosk,dimension:bay.dimension})],()=>matches(player,scope)&&allowed(player));
  }
  // Reserve before first registration. An uncertain partial installation
  // is never a reason to create a second stage registry in this runtime.
  installedGarage.add(mp.events);if(closedCustomsStage)installedClosedStage.add(mp.events);
  if(!publicStageDisabled){
  mp.events.add(NS+'requestOpen',(p,...args)=>{
    if(args.length)return;const scope=capture(p);if(!kioskScope(p,scope))return;
    const time=now(),previous=opens.get(p);
    if(previous!==undefined&&time-previous<INTERVAL)return;
    opens.set(p,time);send(p,NS+'open',[],()=>kioskScope(p,scope));
  });
  mp.events.add(NS+'list',(p,...args)=>handle('list',p,args));
  mp.events.add(NS+'spawn',(p,...args)=>handle('spawn',p,args));
  mp.events.add(NS+'return',(p,...args)=>handle('returnVehicle',p,args));
  }
  if(closedCustomsStage){
    // Retire the exact pending private claim even if death/spawn or a seat
    // transition happens entirely inside an await and restores the position.
    const revoke=p=>{const s=requests.get(p);if(s)s.revoked=true;};
    const object=p=>p&&typeof p==='object';
    mp.events.add('playerDeath',p=>{if(object(p)){stageDead.add(p);revoke(p);}});
    mp.events.add('playerSpawn',p=>{if(object(p)){stageDead.delete(p);stageTransition.delete(p);revoke(p);}});
    for(const n of ['playerStartEnterVehicle','playerStartExitVehicle'])mp.events.add(n,p=>{if(object(p)){stageTransition.add(p);revoke(p);}});
    for(const n of ['playerEnterVehicle','playerExitVehicle'])mp.events.add(n,p=>{if(object(p)){stageTransition.delete(p);revoke(p);}});
  }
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
    const scope=capture(player);if(!scope||scope.identity!==identity)return null;
    const {owner,characterId}=scope,ready=initialization;let revoked=false;
    function current(){if(revoked)return false;if(!matches(player,scope)||initialization!==ready){revoked=true;return false;}return true;}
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
    const scope=capture(player);if(!scope||scope.identity!==identity)return null;
    const {owner,characterId}=scope,ready=initialization;
    if(typeof owner!=='string'||owner.length<1||owner.length>128||typeof characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(characterId)||
      /\s/.test(characterId)||Number(characterId)>2147483647||!ready)return null;
    let start,dimension,last;
    try{start=locationNow();dimension=player.dimension;last=start;}catch(_err){return null;}
    if(!Number.isSafeInteger(start)||start<0||start>Number.MAX_SAFE_INTEGER-LOCATION_TTL||!Number.isSafeInteger(dimension)||dimension<0)return null;
    const k=JSON.stringify([owner,characterId]);
    if(locationPending.has(player)||locationActors.has(k)||locationActors.size>=MAX_LOCATION_PENDING)return null;
    let revoked=false;
    function current(){
      if(revoked)return false;
      try{const t=locationNow();
        if(!Number.isSafeInteger(t)||t<last||t-start>=LOCATION_TTL||retired.has(player)||initialization!==ready||
          player.dimension!==dimension||!Number.isFinite(player.health)||player.health<=0||!matches(player,scope)){revoked=true;return false;}
        last=t;return true;
      }catch(_err){revoked=true;return false;}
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
  // Private selected-owner capability only. Never register these as remotes;
  // the closed stage mode makes ordinary garage spawn/return unavailable.
  async function privateCustoms(action,player,identity,id,...extra){
    const denied={code:'denied'};
    if(!closedCustomsStage||extra.length||!vehicleId(id)||/\s/.test(id))return denied;
    const scope=capture(player);
    if(!scope||scope.identity!==identity||pinned&&(scope.owner!==pinned.owner||scope.characterId!==pinned.characterId||id!==pinned.vehicleId)||!kioskScope(player,scope))return denied;
    if(requests.get(player)?.active)return {code:'busy'};
    const session={active:true,time:now(),scope,revoked:false},claim={owner:scope.owner,characterId:scope.characterId,id,session};
    requests.set(player,session);actors.set(session,player);
    try{
      await connection();
      if(!resolvePlayer(claim)||!kioskScope(player,scope))return denied;
      return await lifecycle[action](claim);
    }catch(_err){return {code:'unavailable'};}
    finally{if(requests.get(player)===session)requests.delete(player);actors.delete(session);}
  }
  return {showPoint,observeDriver,observeRefuelDriver,readOwnedRegistryState,readOwnedNativeLocation,withOwnedNativeLocation,
    ...(closedCustomsStage?{stageOwnedForCustoms:(...a)=>privateCustoms('stageOwned',...a),discardOwnedCustomsStage:(...a)=>privateCustoms('discardStage',...a)}:{})};
}

module.exports={options,install};
