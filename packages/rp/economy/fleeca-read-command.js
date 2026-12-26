'use strict';
// Narrow private gameplay entry point: actual native /bank chat command,
// no client parameters, no account opening/payment and no schema mutation.
const {testConfig}=require('../characters/domain');
const {createFleecaAccess,normalizeFleecaLocations}=require('./fleeca-access');
const {createBankReadSession}=require('./fleeca-bank-read');
const INTERVAL=5000,MAX_AGE=8000,MAX_PENDING=4;
const object=p=>p&&typeof p==='object';
const pool=p=>p&&typeof p.at==='function'&&typeof p.exists==='function';
const nativeId=v=>Number.isSafeInteger(v)&&v>=0;
const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740991n;
const labels=Object.freeze({deposit:'Пополнение',withdraw:'Снятие','transfer-out':'Исходящий перевод','transfer-in':'Входящий перевод'});
function options(env,config,locations){
  if(env?.REGAL_FLEECA_READ_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return null;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return normalizeFleecaLocations(locations);}catch(_){return null;}
}
function install(mp,{env,config,locations,getStore,getSelectedIdentity,getBranchNpc,readGameTime,nativeReadAccepted,now=Date.now}={}){
  locations=options(env,config,locations);
  if(!locations||nativeReadAccepted!==true||!mp?.events||typeof mp.events.addCommand!=='function'||typeof mp.events.add!=='function'||
    !pool(mp.players)||!pool(mp.peds)||[getStore,getSelectedIdentity,getBranchNpc,readGameTime,now].some(f=>typeof f!=='function'))return null;
  const retired=new WeakSet(),dead=new WeakSet(),transition=new WeakSet(),states=new WeakMap(),active=new Set();
  function identity(p){
    try{
      if(!object(p)||retired.has(p)||dead.has(p)||transition.has(p)||!nativeId(p.id)||mp.players.at(p.id)!==p||mp.players.exists(p)!==true||
        !Number.isFinite(p.health)||p.health<=0||p.vehicle)return null;
      const i=getSelectedIdentity(p);
      return object(i)&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
        typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&Number(i.characterId)<=2147483647?i:null;
    }catch(_){return null;}
  }
  function readBranchNpc(siteId){
    try{
      const ped=getBranchNpc(siteId);
      if(!object(ped)||!nativeId(ped.id)||mp.peds.at(ped.id)!==ped||mp.peds.exists(ped)!==true)return null;
      return {entity:ped,position:ped.position,dimension:ped.dimension};
    }catch(_){return null;}
  }
  // Lazy private read; the operator prepares existing Fleeca schema separately.
  // Nothing is created or migrated by invoking this read-only command.
  let ready;
  async function connection(){
    if(!ready)ready=Promise.resolve().then(getStore).then(s=>s.connection).catch(e=>{ready=null;throw e;});
    return ready;
  }
  const gateConfig={locations,getSelectedIdentity:identity,readGameTime,readBranchNpc};
  const access=createFleecaAccess(gateConfig);
  const bank=createBankReadSession({...gateConfig,db:{query:async(...args)=>(await connection()).query(...args)}});
  function reply(p,...lines){try{for(const line of lines)p.outputChatBox('[Fleeca] '+line);}catch(_){}}
  async function command(p,fullText='',...extra){
    if(fullText!==''||extra.length)return;
    const i=identity(p);if(!i)return;
    const owner=i.owner,characterId=i.characterId,key=JSON.stringify([owner,characterId]),time=now(),previous=states.get(p);
    if(!Number.isFinite(time)||active.size>=MAX_PENDING||active.has(key)||previous?.pending||previous&&time-previous.time<INTERVAL)return;
    const state={time,pending:true};states.set(p,state);
    const site=access.available(p);
    if(!site||site.status!=='available'){state.pending=false;reply(p,'Банковские данные доступны только у действующего отделения или банкомата.');return;}
    const bound=access.bind(p,site.siteId,'account-access');
    if(!bound){state.pending=false;return;}
    active.add(key);
    const current=()=>states.get(p)===state&&identity(p)===i&&i.owner===owner&&i.characterId===characterId&&bound.current()&&now()-time<MAX_AGE;
    try{
      if(!current())return;
      const result=await bank.open(p,site.siteId);
      if(!current())return;
      if(result.code==='unopened'){reply(p,site.kind==='atm'?'Счёт не открыт. В банкомате открыть счёт нельзя.':'Счёт не открыт.');return;}
      if(result.code==='unissued'){reply(p,'Выпуск карты не подтверждён.');return;}
      if(result.code!=='ready'||!money(result.account?.bankBalance)){reply(p,'Банковские данные недоступны.');return;}
      const lines=['Баланс счёта: $'+result.account.bankBalance+' · только чтение.'];
      const row=result.history[0];
      if(row&&Object.prototype.hasOwnProperty.call(labels,row.kind)&&money(row.amount)){
        lines.push('История: '+labels[row.kind]+' $'+row.amount+' · комиссия '+(money(row.fee)?'$'+row.fee:'—')+'.');
      }
      reply(p,...lines);
    }catch(_){if(current())reply(p,'Банковские данные недоступны.');}
    finally{state.pending=false;active.delete(key);if(states.get(p)===state){bank.invalidate(p);access.invalidate(p);}}
  }
  mp.events.addCommand('bank',command);
  function invalidate(p){states.delete(p);bank.invalidate(p);access.invalidate(p);}
  mp.events.add('playerStartEnterVehicle',p=>{transition.add(p);invalidate(p);});
  mp.events.add('playerStartExitVehicle',p=>{transition.add(p);invalidate(p);});
  for(const event of ['playerEnterVehicle','playerExitVehicle'])mp.events.add(event,p=>{transition.delete(p);invalidate(p);});
  mp.events.add('playerDeath',p=>{dead.add(p);invalidate(p);});
  mp.events.add('playerSpawn',p=>{dead.delete(p);transition.delete(p);invalidate(p);});
  mp.events.add('playerQuit',p=>{retired.add(p);invalidate(p);});
  return true;
}
module.exports={install,options};
