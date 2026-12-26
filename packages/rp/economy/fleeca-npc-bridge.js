'use strict';
// Closed installer for a future native E owner. No boot, NPC spawning,
// client/browser focus implementation, tariff, or payment operation.
const {testConfig}=require('../characters/domain');
const {normalizeFleecaLocations,createFleecaAccess}=require('./fleeca-access');
const {createNativeFleecaHost}=require('./fleeca-native-host');
const {createFleecaUiBinding}=require('./fleeca-ui-binding');
const NS='regal:fleeca:',UI='regal:fleecaUI:',installed=new WeakSet(),nonceHistory=new WeakMap(),MAX_NONCES=4096;
const token=v=>typeof v==='string'&&v.length===32&&!/[^a-f0-9]/.test(v);
const object=v=>v&&typeof v==='object',pool=v=>v&&typeof v.at==='function'&&typeof v.exists==='function';
function install(mp,o={}){
 const {env,config,db,getSelectedIdentity,getBranchNpc,readGameTime,acquireFocus,getFocusLease,releaseFocus,now=Date.now}=o;
 const locations=normalizeFleecaLocations(o.locations),events=mp?.events;
 if(env?.REGAL_FLEECA_READ_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||
  !locations||o.nativeReadAccepted!==true||o.uiAccepted!==true||!db||typeof db.query!=='function'||!events||
  typeof events.add!=='function'||typeof events.remove!=='function'||installed.has(events)||!pool(mp.players)||!pool(mp.peds)||
  [getSelectedIdentity,getBranchNpc,readGameTime,acquireFocus,getFocusLease,releaseFocus,now].some(f=>typeof f!=='function'))return null;
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);}catch(_){return null;}
 const sessions=new Map(),last=new WeakMap(),dead=new WeakSet(),retired=new WeakSet(),transition=new WeakSet();
 let active=true,host;
 let used=nonceHistory.get(events);
 if(!used){used=new WeakMap();nonceHistory.set(events,used);}
 function nativePlayer(p){
  try{return active&&object(p)&&!retired.has(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.players.at(p.id)===p&&mp.players.exists(p)===true;}catch(_){return false;}
 }
 // Remember even a refused or pre-cancelled nonce for this native connection.
 // Never evict a tombstone to admit a delayed E request; at capacity fail closed.
 function reserve(p,nonce){
  let seen=used.get(p);if(!seen){seen=new Set();used.set(p,seen);}
  if(seen.has(nonce)||seen.size>=MAX_NONCES)return false;
  seen.add(nonce);return true;
 }
 function refused(p,nonce){try{p.call(NS+'refused',[nonce]);}catch(_){}return false;}

 function identity(p){
  try{return active&&object(p)&&!dead.has(p)&&!retired.has(p)&&!transition.has(p)&&
   Number.isSafeInteger(p.id)&&p.id>=0&&mp.players.at(p.id)===p&&mp.players.exists(p)===true&&
   Number.isFinite(p.health)&&p.health>0&&!p.vehicle?getSelectedIdentity(p):null;}catch(_){return null;}
 }
 function npc(site){
  try{const p=getBranchNpc(site);return object(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.peds.at(p.id)===p&&mp.peds.exists(p)===true?
   {entity:p,position:p.position,dimension:p.dimension}:null;}catch(_){return null;}
 }
 const gate=createFleecaAccess({locations,getSelectedIdentity:identity,readGameTime,readBranchNpc:npc});
 function retire(p,s){
  if(sessions.get(p)!==s||s.closing)return;
  s.closing=true;
  try{s.ui?.close();}catch(_){}
  sessions.delete(p);gate.invalidate(p);
  try{if(getFocusLease(p)===s.focus)releaseFocus(p,s.focus);}catch(_){}
 }
 function allowed(p,s){
  try{const t=now();return active&&sessions.get(p)===s&&Number.isFinite(t)&&t>=s.opened&&(s.ready||t-s.opened<15000)&&identity(p)===s.identity&&getFocusLease(p)===s.focus&&s.bound.current();}catch(_){return false;}
 }
 // Host's opening dependency is structurally present but cannot transact.
 const readDb={query:(...a)=>db.query(...a),tx:()=>{throw Error('Read-only Fleeca bridge');}};
 try{host=createNativeFleecaHost(mp,{db:readDb,locations,nativeReadAccepted:true,getSelectedIdentity:identity,
  getAccessLease:p=>sessions.get(p)?.lease,canUseFleeca:(p,l)=>{const s=sessions.get(p);return !!s&&s.lease===l&&allowed(p,s);},
  getBranchNpc,readGameTime,getPolicy:()=>null,getOpeningConsent:()=>null});}catch(_){return null;}
 function interact(p,...args){
  if(args.length!==1||!token(args[0])||!nativePlayer(p))return false;
  const nonce=args[0];
  if(!reserve(p,nonce))return false;
  if(sessions.has(p)||sessions.size>=64)return refused(p,nonce);
  const i=identity(p),site=gate.available(p),time=now();
  if(!i||!site||site.kind!=='branch'||site.status!=='available'||!Number.isFinite(time)||last.has(p)&&time-last.get(p)<1000)return refused(p,nonce);
  last.set(p,time);
  const bound=gate.bind(p,site.siteId,'account-access');if(!bound)return refused(p,nonce);
  let focus;try{focus=acquireFocus(p);}catch(_){gate.invalidate(p);return refused(p,nonce);}
  if(!object(focus)){gate.invalidate(p);return refused(p,nonce);}
  const s={nonce,generation:null,identity:i,focus,bound,lease:Object.freeze({identity:i,siteId:site.siteId}),opened:time,ready:false};sessions.set(p,s);
  try{
   s.ui=createFleecaUiBinding({host,player:p,siteId:site.siteId,focusLease:focus,getFocusLease,uiAccepted:true,
    emit:(name,g,...values)=>{
     if(sessions.get(p)!==s)throw Error('Stale Fleeca admission');
     if(name===UI+'bind'){
      if(s.generation!==null||!token(g)||values.length)throw Error('Invalid Fleeca admission');
      s.generation=g;p.call(NS+'admitted',[nonce,g]);return;
     }
     if(g!==s.generation)throw Error('Stale Fleeca generation');
     if(name===UI+'state'){if(!allowed(p,s))throw Error('Expired Fleeca admission');p.call(NS+'state',[nonce,g,...values]);return;}
     if(name===UI+'invalidate')try{p.call(NS+'invalidate',[nonce,g]);}finally{retire(p,s);}
    }});
   if(!allowed(p,s)||!s.ui.open()){retire(p,s);return s.generation===null?refused(p,nonce):false;}
   return sessions.get(p)===s;
  }catch(_){retire(p,s);return s.generation===null?refused(p,nonce):false;}
 }
 function exact(p,nonce,g){
  const s=sessions.get(p);return s&&token(nonce)&&token(g)&&s.nonce===nonce&&s.generation===g?s:null;
 }
 async function ready(p,...args){
  const s=args.length===2&&exact(p,args[0],args[1]);if(!s)return false;
  if(!allowed(p,s)){retire(p,s);return false;}
  const result=await s.ui.ready(args[1]);if(!allowed(p,s)){retire(p,s);return false;}if(result)s.ready=true;return result;
 }
 async function command(p,...args){
  const s=args.length===4&&exact(p,args[0],args[1]);if(!s||!['close','refresh','recover'].includes(args[2]))return false;
  if(!allowed(p,s)){retire(p,s);return false;}
  if(args[2]!=='close'){
   const t=now();if(!Number.isFinite(t)||t<s.opened||s.lastRead!==undefined&&t-s.lastRead<1000)return false;
   s.lastRead=t;
  }
  return s.ui.command(...args.slice(1));
 }
 function cancel(p,...args){
  if(args.length!==2||!token(args[0])||args[1]!==null&&!token(args[1])||!nativePlayer(p))return false;
  const [nonce,g]=args,s=sessions.get(p);
  // Null generation means the client cancelled before receiving admission.
  // It can retire only the exact nonce, never another current session.
  if(s&&s.nonce===nonce){if(g!==null&&g!==s.generation)return false;retire(p,s);return true;}
  return g===null&&reserve(p,nonce);
 }
 function pulse(){
  for(const [p,s] of sessions){
   const t=now();
   if(!Number.isFinite(t)||t<s.opened||!s.ready&&t-s.opened>=15000||!allowed(p,s)||!s.ui.check())retire(p,s);
  }
 }
 function invalidate(p,set,clear){
  if(object(p)){if(set)set.add(p);if(clear)clear.delete(p);const s=sessions.get(p);if(s)retire(p,s);}
 }
 const handlers=[[NS+'interact',interact],[NS+'ready',ready],[NS+'command',command],[NS+'cancel',cancel],
  ['playerStartEnterVehicle',p=>invalidate(p,transition)],['playerStartExitVehicle',p=>invalidate(p,transition)],
  ['playerEnterVehicle',p=>invalidate(p,null,transition)],['playerExitVehicle',p=>invalidate(p,null,transition)],
  ['playerDeath',p=>invalidate(p,dead)],['playerSpawn',p=>{invalidate(p,null,dead);transition.delete(p);}],
  ['playerQuit',p=>invalidate(p,retired)]],registered=[];
 function dispose(){
  if(!active)return;active=false;for(const [p,s] of sessions)retire(p,s);
  for(const [name,fn] of registered)try{events.remove(name,fn);}catch(_){}
  host.dispose();installed.delete(events);
 }
 installed.add(events);
 try{for(const [name,fn] of handlers){registered.push([name,fn]);events.add(name,fn);}}catch(_){dispose();return null;}
 return Object.freeze({pulse,dispose});
}
module.exports={install,NS};
