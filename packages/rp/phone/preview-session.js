'use strict';
// Private test-profile read-only handset preview. Global RAGE remotes are
// untrusted; correlation values carry no identity, provenance or write rights.
const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {isScope}=require('./identity');
const {readGaragePage}=require('./garage-read');
const {prepareOwnership}=require('../vehicles/ownership');
const NS='regal:phonePreview:',LIFE=60000,WAIT=8000,LIMIT=4;
const correlation=v=>typeof v==='string'&&/^[a-z0-9]{1,32}$/.test(v);
function enabled(env,config){
 if(env?.REGAL_PHONE_PREVIEW_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return false;
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return true;}catch(_){return false;}
}
function install(mp,{env,config,getStore,getIdentity,now=Date.now}){
 if(!enabled(env,config))return null;
 if(typeof getStore!=='function'||typeof getIdentity!=='function')throw TypeError('Invalid phone preview contract');
 const sessions=new WeakMap(),lastOpen=new WeakMap(),retired=new WeakSet(),active=new Set();
 let prepared=null;
 function prepare(db){
  if(prepared?.db===db)return prepared.promise;
  const entry={db,promise:null};
  entry.promise=prepareOwnership(db).catch(error=>{if(prepared===entry)prepared=null;throw error;});
  prepared=entry;return entry.promise;
 }
 const identity=p=>{try{if(retired.has(p)||mp.players.exists(p)!==true||mp.players.at(p.id)!==p||!Number.isFinite(p.health)||p.health<=0)return null;const c=getIdentity(p);return isScope(c)?c:null;}catch(_){return null;}};
 function time(){const v=now();return Number.isSafeInteger(v)&&v>=0?v:null;}
 function reply(p,event,args){try{p.call(NS+event,args);}catch(_){}}
 function open(p,...args){
  if(args.length!==1||!correlation(args[0]))return;
  const t=time(),prev=lastOpen.get(p);if(t===null||prev!==undefined&&(t<prev||t-prev<500))return;
  lastOpen.set(p,t);
  const scope=identity(p);if(!scope){reply(p,'opened',[args[0],'']);return;}
  const s={scope,token:randomBytes(16).toString('hex'),at:t,seq:0,last:t-500,cursor:null,pending:false};
  sessions.set(p,s);reply(p,'opened',[args[0],s.token]);
 }
 async function read(p,...args){
  if(args.length!==3)return;
  const [token,seq,kind]=args,s=sessions.get(p),t=time();
  if(!s||s.token!==token||!Number.isSafeInteger(seq)||seq!==s.seq+1||!['garage','next'].includes(kind)||t===null||t<s.last||t-s.at>=LIFE||identity(p)!==s.scope||s.pending)return;
  if(t-s.last<250||active.size>=LIMIT||active.has(p))return;
  if(kind==='next'&&s.cursor===null)return;
  s.seq=seq;s.last=t;s.pending=true;active.add(p);
  const current=()=>{const n=time();return n!==null&&n>=t&&n-t<WAIT&&n-s.at<LIFE&&sessions.get(p)===s&&identity(p)===s.scope;};
  let frame={kind:'error',seq:1};
  try{
   const store=await getStore();if(!current())return;
   // Existing idempotent schema/catalog preparation, only on first actual
   // selected private Garage read. No identity or owned vehicle row grants.
   const db=store.connection;await prepare(db);if(!current())return;
   const r=await readGaragePage(db,s.scope,kind==='next'?s.cursor:'0',current);
   if(!current())return;
   if(r.code==='ready'){
    s.cursor=r.nextCursor;frame={kind:'list',seq:1,remainingMs:WAIT,hasMore:r.nextCursor!==null,vehicles:r.rows.map(v=>({model:v.model,label:v.label,registryState:v.registryState}))};
   }else s.cursor=null;
  }catch(_){s.cursor=null;}
  finally{active.delete(p);s.pending=false;}
  if(current())reply(p,'page',[token,seq,JSON.stringify(frame)]);
 }
 mp.events.add(NS+'open',open);mp.events.add(NS+'read',read);
 mp.events.add('playerQuit',p=>{retired.add(p);sessions.delete(p);lastOpen.delete(p);});
 mp.events.add('playerDeath',p=>sessions.delete(p));
 return true;
}
module.exports={enabled,install};
