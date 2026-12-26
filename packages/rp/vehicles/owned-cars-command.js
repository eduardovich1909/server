'use strict';
// Explicit local-test read-only native chat entry. No bay, browser, spawn,
// return, purchase, native status or client-supplied ownership/vehicle ID.
const {testConfig}=require('../characters/domain');
const {prepareOwnership,listOwned,vehicleId}=require('./ownership');
const FLAG='REGAL_OWNED_CARS_READ_ENABLED',INTERVAL=1000,TTL=8000,PAGE_TTL=120000,MAX_PENDING=4;
const monotonic=()=>Number(process.hrtime.bigint()/1000000n);
function options(env,config){
  if(env?.[FLAG]!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return false;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return true;}catch(_err){return false;}
}
function install(mp,{env,config,getStore,getContext,getIdentity,now=monotonic}={}){
  if(!options(env,config)||typeof mp?.events?.addCommand!=='function'||typeof mp.events.add!=='function'||typeof mp?.players?.exists!=='function'||
    [getStore,getContext,getIdentity,now].some(f=>typeof f!=='function'))return null;
  const sessions=new WeakMap(),retired=new WeakSet(),actors=new Set();
  let initialization;
  function connection(){
    if(!initialization)initialization=Promise.resolve().then(getStore).then(async store=>{await prepareOwnership(store.connection);return store.connection;})
      .catch(e=>{initialization=null;throw e;});
    return initialization;
  }
  function selected(p){
    try{
      if(!p||typeof p!=='object'||retired.has(p)||mp.players.exists(p)!==true||typeof p.outputChatBox!=='function')return null;
      const i=getIdentity(p),c=getContext(p);
      if(!i||typeof i!=='object'||typeof i.owner!=='string'||!i.owner.length||i.owner.length>128||
        typeof i.characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(i.characterId)||/\s/.test(i.characterId)||Number(i.characterId)>2147483647||
        !c||c.owner!==i.owner||c.characterId!==i.characterId||getIdentity(p)!==i)return null;
      return {identity:i,owner:i.owner,characterId:i.characterId};
    }catch(_err){return null;}
  }
  const same=(a,b)=>!!a&&!!b&&a.identity===b.identity&&a.owner===b.owner&&a.characterId===b.characterId;
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-PAGE_TTL?t:null;}catch(_e){return null;}}
  function output(p,line){try{p.outputChatBox(line);}catch(_err){}}
  function safeLabel(v){
    if(!v||!vehicleId(v.id)||typeof v.model!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(v.model)||/\s/.test(v.model))return null;
    // Catalog label may contain formatting/control characters. Render only safe chat text.
    return typeof v.label==='string'&&/^[\p{L}\p{N} _().-]{1,48}$/u.test(v.label)&&!/[\r\n]/.test(v.label)?v.label:v.model;
  }
  async function handle(p,text='',...args){
    const i=selected(p),start=time();if(start===null)return;
    // RAGE addCommand supplies fullText followed by parsed arguments.
    const valid=(text===''&&args.length===0)||(text==='next'&&(args.length===0||args.length===1&&args[0]==='next'));
    if(!p||typeof p!=='object'||retired.has(p))return;
    let s=sessions.get(p);
    if(s?.active)return;
    if(s&&start<s.last+INTERVAL)return;
    if(!s||!same(i,s.selected)){s={selected:i,last:start,active:false,next:null,nextAt:0,page:0};sessions.set(p,s);}else s.last=start;
    if(!i){try{if(mp.players.exists(p)===true&&typeof p.outputChatBox==='function')output(p,'Сначала выберите персонажа.');}catch(_e){}return;}
    if(!valid){output(p,'Используйте /mycars или /mycars next.');return;}
    const cursor=text==='next'?s.next:'0';
    if(!cursor||!vehicleId(cursor,true)||text==='next'&&start-s.nextAt>=PAGE_TTL){output(p,'Сначала используйте /mycars.');return;}
    const actor=JSON.stringify([i.owner,i.characterId]);
    if(actors.has(actor)||actors.size>=MAX_PENDING){output(p,'Список автомобилей занят. Повторите позже.');return;}
    s.active=true;actors.add(actor);let last=start,revoked=false;
    function current(){
      const t=time();
      if(revoked||t===null||t<last||t-start>=TTL||sessions.get(p)!==s||!same(i,selected(p))){revoked=true;return false;}
      last=t;return true;
    }
    try{
      const db=await connection();if(!current())return;
      const data=await listOwned(db,i.owner,i.characterId,cursor);if(!current())return;
      if(!data||!Array.isArray(data.vehicles)||data.vehicles.length>25||data.nextCursor!==null&&!vehicleId(data.nextCursor))throw Error('Unavailable ownership');
      const labels=data.vehicles.map(safeLabel);if(labels.some(x=>x===null))throw Error('Invalid catalog label');
      const page=cursor==='0'?1:s.page+1;
      s.next=data.nextCursor;s.nextAt=last;s.page=page;
      if(!labels.length){output(p,cursor==='0'?'Нет личных автомобилей.':'Больше автомобилей нет.');return;}
      output(p,'Личные автомобили — страница '+page+' ('+labels.length+'):');
      for(let pos=0;pos<labels.length;pos+=4){if(!current())return;output(p,labels.slice(pos,pos+4).join(' · '));}
      if(current())output(p,data.nextCursor?'Следующая страница: /mycars next':'Обновить список: /mycars');
    }catch(_e){if(current()){s.next=null;output(p,'Список автомобилей недоступен. Повторите /mycars позже.');}}
    finally{s.active=false;actors.delete(actor);}
  }
  mp.events.addCommand('mycars',handle);
  mp.events.add('playerQuit',p=>{if(p&&typeof p==='object'){retired.add(p);sessions.delete(p);}});
  return Object.freeze({command:'/mycars'});
}
module.exports={options,install};
