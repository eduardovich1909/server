'use strict';
// Owner-authorized movement for one explicitly approved authenticated test
// account on the ordinary private main runtime. No generic admin grant/QA
// flag, console command, account mutation, or client-supplied identity.
const fs=require('fs'),{randomBytes}=require('crypto'),{testConfig}=require('../characters/domain');
const {hasCourierWork,hasConstructionShift}=require('../jobs/active-work');
const NS='regal:testTools:',PROFILE='/workspace/regal/test-tools.json';
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const coord=(x,y)=>finite(x,-10000,10000)&&finite(y,-10000,10000);
const valid=(p)=>p&&Object.keys(p).length===3&&p.version===1&&p.login==='test'&&typeof p.owner==='string'&&/^account:[1-9][0-9]{0,18}$/.test(p.owner)&&BigInt(p.owner.slice(8))<=9223372036854775807n;
function loadProfile(){
 const stat=fs.lstatSync(PROFILE);if(!stat.isFile()||stat.isSymbolicLink()||stat.size<1||stat.size>512||(stat.mode&0o077)!==0||typeof process.getuid==='function'&&stat.uid!==process.getuid())return null;
 return JSON.parse(fs.readFileSync(PROFILE,'utf8'));
}
function options(env,config,load=loadProfile){
 try{if(env?.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||config?.port!==22005)return null;testConfig(env.REGAL_TEST_DATABASE_URL,config);const p=load();return valid(p)?Object.freeze({...p}):null;}catch(_){return null;}
}
async function approved(getStore,profile,scope){
 const db=(await getStore()).connection;
 const row=(await db.query('SELECT id::text AS id,login FROM regal_accounts WHERE id=$1 AND login=$2',[profile.owner.slice(8),profile.login])).rows[0];
 return row?.id===profile.owner.slice(8)&&row.login===profile.login&&
   !await hasCourierWork(db,scope.characterId)&&!await hasConstructionShift(db,scope.characterId);
}
function install(mp,{profile,getIdentity,getStore,approve=scope=>approved(getStore,profile,scope),now=Date.now,schedule=setInterval,cancel=clearInterval}){
 if(!valid(profile)||typeof getIdentity!=='function'||typeof approve!=='function'||typeof mp?.players?.exists!=='function'||typeof mp.players.at!=='function'||typeof mp.Vector3!=='function')return null;
 const states=new Map(),pending=new WeakMap(),last=new WeakMap(),retired=new WeakSet();
 function identity(p){
  try{if(!p||retired.has(p)||!Number.isSafeInteger(p.id)||mp.players.at(p.id)!==p||mp.players.exists(p)!==true||!finite(p.health,1,100)||p.vehicle||p.dimension!==0)return null;
   const i=getIdentity(p);return i?.owner===profile.owner&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&getIdentity(p)===i?i:null;
  }catch(_){return null;}
 }
 function point(p){try{const {x,y,z}=p.position;return coord(x,y)&&finite(z,-100,3000)?{x,y,z}:null;}catch(_){return null;}}
 const send=(p,event,args=[])=>{try{p.call(NS+event,args);}catch(_){}};
 function place(p,v){if(!v||!coord(v.x,v.y)||!finite(v.z,-100,3000))return false;try{p.position=new mp.Vector3(v.x,v.y,v.z);return true;}catch(_){return false;}}
 function stop(p,s,restore=false){if(states.get(p)!==s)return;states.delete(p);if(restore&&s.kind!=='teleport')try{if(!retired.has(p)&&mp.players.at(p.id)===p&&p.dimension===0&&p.health>0&&getIdentity(p)===s.identity)place(p,s.origin);}catch(_){}send(p,'stop',[s.token]);}
 const current=(p,s)=>states.get(p)===s&&identity(p)===s.identity;
 function announce(p){if(identity(p))send(p,'available',[]);}
 async function begin(p,kind,target){
  const i=identity(p),origin=point(p),t=now();
  if(!i||!origin||pending.has(p)||states.has(p)||!Number.isFinite(t)||t-(last.get(p)??-Infinity)<1000)return;
  last.set(p,t);const attempt={};pending.set(p,attempt);
  try{
   if(await approve(i)!==true){if(pending.get(p)===attempt&&identity(p)===i)send(p,'notice',['Сначала завершите рабочую смену.']);return;}
   if(pending.get(p)!==attempt||identity(p)!==i||states.has(p))return;
   const s={identity:i,origin,kind,token:randomBytes(16).toString('hex'),last:now(),deadline:now()+8000,target};states.set(p,s);
   if(kind==='flight'){s.deadline=now()+2500;send(p,'flight',[s.token]);}
   else send(p,'probe',[s.token,target.x,target.y]);
  }catch(_){if(pending.get(p)===attempt&&identity(p)===i)send(p,'notice',['Инструмент временно недоступен.']);}
  finally{if(pending.get(p)===attempt)pending.delete(p);}
 }
 mp.events.add(NS+'teleport',(p,...args)=>{if(args.length===2&&coord(...args))return begin(p,'teleport',{x:args[0],y:args[1]});});
 mp.events.add(NS+'flight',(p,...args)=>{
  if(args.length)return;
  const s=states.get(p);if(s?.kind==='flight'){
   if(!current(p,s)){stop(p,s,true);return;}
   const q=point(p);if(!q){stop(p,s,true);return;}
   s.kind='landing';s.target=q;s.deadline=now()+8000;send(p,'probe',[s.token,q.x,q.y]);return;
  }
  if(!s)return begin(p,'flight',null);
 });
 mp.events.add(NS+'move',(p,...args)=>{
  const s=states.get(p);if(!s||s.kind!=='flight'||args.length!==5||args[0]!==s.token)return;
  if(!current(p,s)){stop(p,s,true);return;}
  const [token,x,y,z,fast]=args,t=now(),v=point(p);
  if(![x,y,z].every(n=>finite(n,-1,1))||Math.hypot(x,y,z)>1.00001||typeof fast!=='boolean'||!v||!Number.isFinite(t)||t-s.last<80||t-s.last>2500)return;
  const dt=Math.min(.25,(t-s.last)/1000),speed=fast?24:12;
  s.last=t;s.deadline=t+2500;
  if(Math.hypot(x,y,z)<.001)return;
  const target={x:v.x+x*dt*speed,y:v.y+y*dt*speed,z:v.z+z*dt*speed};if(!place(p,target))stop(p,s,true);
 });
 mp.events.add(NS+'ground',(p,...args)=>{
  const s=states.get(p);if(!s||!['teleport','landing'].includes(s.kind)||args.length!==2||args[0]!==s.token)return;
  if(!current(p,s)||now()>s.deadline){stop(p,s,true);return;}
  const z=args[1];if(!finite(z,-100,1500)||z===0){stop(p,s,s.kind==='landing');send(p,'notice',['Не удалось определить поверхность.']);return;}
  if(!place(p,{...s.target,z:z+1})){stop(p,s,s.kind==='landing');return;}stop(p,s);
 });
 mp.events.add(NS+'cancel',(p,...args)=>{const s=states.get(p);if(s&&args.length===1&&args[0]===s.token)stop(p,s,s.kind!=='teleport');});
 for(const n of ['playerDeath','playerSpawn','playerStartEnterVehicle','playerQuit'])mp.events.add(n,p=>{
  pending.delete(p);if(n==='playerQuit')retired.add(p);const s=states.get(p);if(s)stop(p,s,n==='playerStartEnterVehicle');if(n==='playerQuit')last.delete(p);if(n==='playerSpawn')announce(p);
 });
 // Server-side heartbeat closes an abandoned flight, returning to the last
 // safe origin instead of leaving a flying player in empty space. No retries.
 const timer=schedule(()=>{const t=now();for(const [p,s] of states)if(!current(p,s)||!Number.isFinite(t)||t>s.deadline)stop(p,s,s.kind!=='teleport');},250);
 return {announce,blocks:p=>pending.has(p)||states.has(p),dispose(){cancel(timer);for(const [p,s] of states)stop(p,s,true);}};
}
module.exports={options,install};
