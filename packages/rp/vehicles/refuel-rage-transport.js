'use strict';
// Explicitly isolated ordinary RAGE:MP installer, not called from boot.
const {testConfig}=require('../characters/domain');
const {validateOperatorFuelProfile}=require('./fuel-operator-profile');
const {createStationObserver,sameStationDriver}=require('./station-context');
const {createRefuelUiHost}=require('./refuel-ui-host');
const NS='regal:refuel:',UI='regal:refuelUI:',PORT=22205,WAIT=10000,MAX=64,MAX_NONCES=4096;
const installed=new WeakSet(),history=new WeakMap();
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const token=x=>typeof x==='string'&&x.length===32&&!/[^a-f0-9]/.test(x);
const clock=()=>Number(process.hrtime.bigint()/1000000n);
function installRefuelRage(mp,o={}){
 const {env,runtimeConfig,db,garage,getSelectedIdentity,acquireFocus,getFocusLease,releaseFocus,now=clock}=o,events=mp?.events;
 if(o.privateNativeTest!==true||o.nativeReadAccepted!==true||o.uiAccepted!==true||env?.REGAL_PRIVATE_REFUEL_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||runtimeConfig?.port!==PORT||
  !db||typeof db.query!=='function'||typeof db.tx!=='function'||typeof garage?.observeRefuelDriver!=='function'||[getSelectedIdentity,acquireFocus,getFocusLease,releaseFocus,now].some(f=>typeof f!=='function')||
  typeof events?.add!=='function'||typeof events.remove!=='function'||installed.has(events)||typeof mp.players?.at!=='function'||typeof mp.players.exists!=='function')return null;
 let profile;try{testConfig(env.REGAL_TEST_DATABASE_URL,runtimeConfig);profile=validateOperatorFuelProfile(o.raw,o.approved);}catch(_err){return null;}if(profile.code!=='candidate')return null;
 const points=JSON.stringify(profile.config.locations),sessions=new Map(),last=new WeakMap(),dead=new WeakSet(),retired=new WeakSet(),transition=new WeakSet();
 let active=true,host,used=history.get(events);if(!used){used=new WeakMap();history.set(events,used);}
 function player(p){try{return active&&obj(p)&&!retired.has(p)&&Number.isSafeInteger(p.id)&&p.id>=0&&mp.players.at(p.id)===p&&mp.players.exists(p)===true;}catch(_err){return false;}}
 function identity(p){try{return player(p)&&!dead.has(p)&&!transition.has(p)&&Number.isFinite(p.health)&&p.health>0?getSelectedIdentity(p):null;}catch(_err){return null;}}
 const observe=createStationObserver(profile.config.locations,p=>{const i=identity(p),d=garage.observeRefuelDriver(p);return i&&d?.identity===i&&identity(p)===i?d:null;});
 function reserve(p,n){let set=used.get(p);if(!set){set=new Set();used.set(p,set);}if(set.has(n)||set.size>=MAX_NONCES)return false;set.add(n);return true;}
 function send(p,n,...args){try{if(!player(p))return false;p.call(NS+n,args);return true;}catch(_err){return false;}}
 const refused=(p,n)=>{send(p,'refused',n);return false;};
 function current(s){
  if(!s||s.closed||s.revoked||sessions.get(s.player)!==s)return false;
  try{const p=s.player,t=now(),i=identity(p);if(!Number.isSafeInteger(t)||t<s.last||!s.ready&&t-s.opened>=WAIT||!i||i!==s.identity||i.owner!==s.owner||i.characterId!==s.characterId||p.id!==s.id||getFocusLease(p)!==s.lease||identity(p)!==i||i.owner!==s.owner||i.characterId!==s.characterId||sessions.get(p)!==s||s.closed||s.revoked)throw Error('scope');s.last=t;return true;}catch(_err){s.revoked=true;return false;}
 }
 function drop(s){
  if(!s||s.closed||sessions.get(s.player)!==s)return false;
  s.closed=true;sessions.delete(s.player);
  if(s.generation)send(s.player,'invalidate',s.nonce,s.generation);
  try{if(getFocusLease(s.player)===s.lease)releaseFocus(s.player,s.lease);}catch(_err){}
  return true;
 }
 function close(s){if(!s||s.closed)return false;try{s.cap?.close(s.endpoint);}catch(_err){}if(!s.closed)drop(s);return true;}
 const transport={isCurrent:(p,l,e)=>{const s=sessions.get(p);return !!s&&s.lease===l&&s.endpoint===e&&current(s);},
  isReady:(p,l,e)=>{const s=sessions.get(p);return !!s&&s.lease===l&&s.endpoint===e&&current(s);},
  emit:(p,l,e,name,g,...args)=>{
   const s=sessions.get(p);if(!s||s.lease!==l||s.endpoint!==e||!current(s)||!token(g))return false;
   if(name===UI+'bind'&&!s.generation&&!args.length){s.generation=g;return send(p,'admitted',s.nonce,g);}
   if(name===UI+'state'&&s.generation===g&&s.ready&&args.length===1&&typeof args[0]==='string'&&args[0].length<=16000)return send(p,'state',s.nonce,g,args[0]);
   return false;
  },retire:(p,l,e,g)=>{const s=sessions.get(p);if(s&&s.lease===l&&s.endpoint===e&&(s.generation===g||!s.generation))drop(s);}};
 try{host=createRefuelUiHost(mp,{...profile.config,db,garage,getSelectedIdentity:identity,transport,now,nativeReadAccepted:true,uiAccepted:true,durableIntents:true});}catch(_err){return null;}
 function announce(p,...args){return !args.length&&!!identity(p)&&send(p,'points',points);}
 function interact(p,...args){
  if(args.length!==1||!token(args[0])||!player(p))return false;const n=args[0];
  if(!reserve(p,n))return false;if(sessions.has(p)||sessions.size>=MAX)return refused(p,n);
  let i,d,t;try{i=identity(p);d=observe(p);t=now();if(!i||!d||d.identity!==i||!Number.isSafeInteger(t)||t<0||last.has(p)&&t-last.get(p)<1000)return refused(p,n);}catch(_err){return refused(p,n);}
  let lease;try{lease=acquireFocus(p);}catch(_err){return refused(p,n);}if(!obj(lease))return refused(p,n);
  const s={player:p,id:p.id,identity:i,owner:i.owner,characterId:i.characterId,nonce:n,lease,endpoint:Object.freeze({}),generation:null,opened:t,last:t,ready:false,closed:false,revoked:false,bucket:t,count:0};sessions.set(p,s);last.set(p,t);
  try{if(!current(s)||!sameStationDriver(d,observe(p))){close(s);return refused(p,n);}s.cap=host.open(p,lease,s.endpoint);if(!s.cap||!current(s)){close(s);return s.generation?false:refused(p,n);}return true;}catch(_err){close(s);return s.generation?false:refused(p,n);}
 }
 function exact(p,n,g){const s=sessions.get(p);if(!s||!token(n)||!token(g)||s.nonce!==n||s.generation!==g)return null;if(!current(s)){close(s);return null;}return s;}
 async function ready(p,...args){const s=args.length===2&&exact(p,args[0],args[1]);if(!s||s.ready||!s.cap)return false;s.ready=true;return s.cap.ready(s.endpoint,s.generation);}
 async function command(p,...args){const s=args.length>=3&&args.length<=5&&exact(p,args[0],args[1]);if(!s||!s.ready||!s.cap)return false;
  if(args[2]==='close'&&args.length===3)return close(s);
  const t=s.last;if(t-s.bucket>=1000){s.bucket=t;s.count=0;}if(++s.count>16){close(s);return false;}
  return s.cap.command(s.endpoint,s.generation,...args.slice(2));
 }
 function cancel(p,...args){if(args.length!==2||!token(args[0])||args[1]!==null&&!token(args[1])||!player(p))return false;
  const [n,g]=args,s=sessions.get(p);if(s&&s.nonce===n){if(g!==null&&g!==s.generation)return false;return close(s);}return g===null&&reserve(p,n);
 }
 function pulse(){for(const s of sessions.values())if(!current(s))close(s);host.pulse();}
 function invalidate(p,set,clear){if(!obj(p))return;if(set)set.add(p);if(clear)clear.delete(p);close(sessions.get(p));}
 const handlers=[[NS+'interact',interact],[NS+'ready',ready],[NS+'command',command],[NS+'cancel',cancel],
  ['playerStartEnterVehicle',p=>invalidate(p,transition)],['playerStartExitVehicle',p=>invalidate(p,transition)],['playerEnterVehicle',p=>invalidate(p,null,transition)],['playerExitVehicle',p=>invalidate(p,null,transition)],['playerDeath',p=>invalidate(p,dead)],['playerSpawn',p=>{invalidate(p,null,dead);transition.delete(p);}],['playerQuit',p=>invalidate(p,retired)]],registered=[];
 function dispose(){if(!active)return;for(const s of sessions.values())close(s);active=false;for(const [n,fn] of registered)try{events.remove(n,fn);}catch(_err){}host.dispose();installed.delete(events);}
 installed.add(events);try{for(const [n,fn] of handlers){registered.push([n,fn]);events.add(n,fn);}}catch(_err){dispose();return null;}
 return Object.freeze({announce,pulse,dispose});
}
module.exports={installRefuelRage,NS};
