'use strict';

const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {normalizeBay,atKiosk}=require('../vehicles/native');
const {isWithin}=require('../inventory/world-proximity');
const {createTemporaryFleet}=require('../vehicles/temporary');
const {normalizeRoute,prepareLicenses}=require('./licenses');
const {createNativeSchool}=require('./native');
const MODELS={A:'faggio',B:'blista'};
const NS='regal:school:state';
function normalize(raw){
  if(!Array.isArray(raw)||raw.length!==2)return null;
  const seen=new Set(),ids=new Set(),routes=[];
  for(const entry of raw){
    const bay=normalizeBay(entry?.bay),route=normalizeRoute({...entry,modelHash:1});
    if(!bay||!route||entry.model!==MODELS[route.category]||seen.has(route.category)||ids.has(route.id)||
      !isWithin({...bay.slot,dimension:bay.dimension},route.points[0],5))return null;
    seen.add(route.category);ids.add(route.id);
    routes.push(Object.freeze({...route,model:entry.model,bay}));
  }
  return Object.freeze(routes);
}
function options(env,config,shared=false){
  const raw=env?.REGAL_DRIVING_SCHOOL_ROUTES;
  // Both professions may be configured only via the validated shared installer.
  const together=shared===true&&env?.REGAL_SHARED_ACTIVITIES_ENABLED==='1';
  if(env?.REGAL_DRIVING_SCHOOL_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||
    env.REGAL_COURIER_ENABLED==='1'||!together&&(env.REGAL_DELIVERY_OFFICE_ENABLED==='1'||env.REGAL_DELIVERY_ORDERS_ENABLED==='1')||
    typeof raw!=='string'||raw.length===0||raw.length>16384)return null;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return normalize(JSON.parse(raw));}catch(_){return null;}
}
function install(mp,{settings,getStore,getContext,now=Date.now,prepare=prepareLicenses,schedule=setInterval,shared=null,enableInstructor=false,registerDirectory=false}){
  const configs=normalize(settings);
  if(!configs||shared&&(!shared.fleet||!shared.coordinator)||typeof getStore!=='function'||typeof getContext!=='function'||typeof schedule!=='function'||
    typeof mp?.events?.add!=='function'||typeof mp.events.addCommand!=='function')throw new Error('Invalid school profile');
  const routes=configs.map(r=>({...r,modelHash:mp.joaat(r.model)}));
  if(routes.some(r=>!normalizeRoute(r)))throw new Error('Invalid school model');
  const coordinator=shared?.coordinator||null;
  const fleet=shared?.fleet||createTemporaryFleet(mp,{catalog:configs.map(r=>({id:r.id,model:r.model,bay:r.bay,maxSeconds:r.maxSeconds+90})),getContext,now,limit:32});
  const requests=new Map(),last=new WeakMap(),sequences=new WeakMap();
  let initialization,school;
  function controller(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{
      await prepare(s.connection);
      school=createNativeSchool(s.connection,{routes,fleet,getContext,now,limit:32});return school;
    }).catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  function context(p){try{return getContext(p);}catch(_){return null;}}
  function current(s){const c=context(s.player);return requests.get(s.player)===s&&(!coordinator||coordinator.current(s.lease))&&c&&c.owner===s.owner&&c.characterId===s.characterId;}
  function say(p,line){try{p.outputChatBox(line);}catch(_){}}
  function send(s,data){
    if(!current(s))return;
    const seq=(sequences.get(s.player)??0)+1;sequences.set(s.player,seq);
    try{s.player.call(NS,[JSON.stringify({attempt:s.attempt,seq,...data})]);}catch(_){}
  }
  function remove(p,notify){
    const s=requests.get(p);if(!s)return;
    if(notify)send(s,{code:'clear'});
    requests.delete(p);try{school?.cancel(p);}finally{coordinator?.release(s.lease);}
  }
  async function command(p,text){
    const arg=typeof text==='string'?text.trim().toUpperCase():'';
    if(arg==='CANCEL'){remove(p,true);return;}
    const route=configs.find(r=>r.category===arg),c=context(p);
    if(!route||!c||!atKiosk(p,route.bay))return;
    const timestamp=now(),previous=last.get(p);
    if(!Number.isFinite(timestamp))return;
    if(requests.size>=32&&!requests.has(p)){say(p,'Автошкола: все учебные места заняты.');return;}
    if(requests.has(p)){say(p,'Автошкола: экзамен уже начат.');return;}
    if(previous!==undefined&&timestamp-previous<1000){say(p,'Автошкола: повторите через секунду.');return;}
    last.set(p,timestamp);
    const lease=coordinator?.acquire(p,'exam');
    if(coordinator&&!lease){say(p,'Автошкола: завершите рабочую операцию или экзамен.');return;}
    const s={player:p,owner:c.owner,characterId:c.characterId,attempt:randomBytes(16).toString('hex'),lastSent:timestamp,lease};
    requests.set(p,s);
    try{
      if(coordinator){
        const allowed=await coordinator.checkExam(lease);
        if(!current(s)){if(requests.get(p)===s)remove(p,false);return;}
        if(allowed!=='ready'){say(p,allowed==='activeShift'?'Автошкола: сначала завершите рабочую смену.':'Автошкола: экзамен сейчас недоступен.');remove(p,true);return;}
      }
      const registry=await controller();
      if(!current(s)||!atKiosk(p,route.bay)){if(requests.get(p)===s)remove(p,false);return;}
      const r=await registry.request(p,route.id,s.attempt);
      if(!current(s)){if(requests.get(p)===s)remove(p,false);return;}
      if(r.code==='ready'){
        s.state=r;s.lastSent=now();send(s,r);
        say(p,'Автошкола: сядьте за руль учебного транспорта в течение 60 секунд.');
      }else{
        say(p,r.code==='already_licensed'?'Автошкола: эта категория уже открыта.':'Автошкола: экзамен сейчас недоступен.');
        remove(p,true);
      }
    }catch(_){if(requests.get(p)===s){say(p,'Автошкола: экзамен сейчас недоступен.');remove(p,true);}}
  }
  async function pulse(){
    for(const s of requests.values()){
      if(!current(s)){remove(s.player,false);continue;}
      if(s.state&&now()-s.lastSent>=1500){s.lastSent=now();send(s,s.state);}
    }
    if(!school)return;
    await school.tick(({player,attempt,result:r})=>{
      const s=requests.get(player);
      if(!s||s.attempt!==attempt||!current(s))return;
      if(r.code==='active'||r.code==='started'){
        if(!s.state||s.state.next!==r.next||s.state.code==='ready'){
          say(player,'Автошкола: контрольная точка '+r.next+' из '+(r.total-1)+'.');
          s.state=r;s.lastSent=now();send(s,r);
        }else s.state=r;
      }else if(r.code!=='busy'){
        say(player,r.code==='passed'?'Автошкола: экзамен сдан! Категория '+r.license.category+'.':'Автошкола: экзамен не завершён.');
        remove(player,true);
      }
    });
  }
  mp.events.addCommand('school',command);
  if(!shared)mp.events.add('playerEnterVehicle',(p,v,seat)=>{
    try{
      if(fleet.entryAllowed(p,v,seat)===false&&p.vehicle===v)p.removeFromVehicle?.();
    }catch(_){}
  });
  mp.events.add('playerExitVehicle',p=>{if(requests.get(p)?.state)remove(p,true);});
  mp.events.add('playerDeath',p=>remove(p,true));
  mp.events.add('playerQuit',p=>{remove(p,false);last.delete(p);sequences.delete(p);});
  schedule(()=>pulse().catch(()=>{}),250);
  let instructors;
  if(enableInstructor)try{instructors=require('./instructors').install(mp,{settings:configs,getStore,getContext,startExam:command,now,registerDirectory});}catch(_){/* Keep diagnostic /school; no NPC or directory advertised. */}
  return {fleet,directory:p=>instructors?.directory(p)||[],announce:p=>instructors?.announce(p)};
}
module.exports={options,install};
