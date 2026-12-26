'use strict';
// Private test-profile read-only handset preview. Global RAGE remotes are
// untrusted; correlation values carry no identity, provenance or write rights.
const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {options:qaOptions}=require('../qa/features');
const {isScope,isPhoneId,readIdentity}=require('./identity');
const {readGaragePage}=require('./garage-read');
const {prepareOwnership}=require('../vehicles/ownership');
const NS='regal:phonePreview:',LIFE=60000,WAIT=8000,LIMIT=4;
const correlation=v=>typeof v==='string'&&/^[a-z0-9]{1,32}$/.test(v);
function ordinaryEnabled(env,config){
 if(env?.REGAL_PHONE_PREVIEW_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return false;
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return true;}catch(_){return false;}
}
function enabled(env,config){return ordinaryEnabled(env,config)||!!qaOptions(env,config,'phone');}
function install(mp,{env,config,getStore,getIdentity,settingsQaAccepted=false,identityReadinessQaAccepted=false,now=Date.now}){
 const qa=qaOptions(env,config,'phone');
 const readinessAccepted=!!qa&&identityReadinessQaAccepted===true;
 if(!qa&&!ordinaryEnabled(env,config))return null;
 if(typeof getStore!=='function'||typeof getIdentity!=='function')throw TypeError('Invalid phone preview contract');
 const sessions=new WeakMap(),lastOpen=new WeakMap(),retired=new WeakSet(),active=new Set(),lastProbe=new WeakMap();
 let prepared=null;
 function prepare(db){
  if(prepared?.db===db)return prepared.promise;
  const entry={db,promise:null};
  entry.promise=prepareOwnership(db).catch(error=>{if(prepared===entry)prepared=null;throw error;});
  prepared=entry;return entry.promise;
 }
 // RAGE documents both numeric ID and entity overloads for exists().
 // Keep the exact pool object and selected identity, not just a matching ID.
 function member(p){
  try{
   if(!p||typeof p!=='object'||retired.has(p)||!Number.isSafeInteger(p.id)||p.id<0||mp.players.at(p.id)!==p)return false;
   let exists=false;try{exists=mp.players.exists(p)===true;}catch(_){}
   return (exists||mp.players.exists(p.id)===true)&&mp.players.at(p.id)===p;
  }catch(_){return false;}
 }
 function selected(p){
  if(!member(p))return {reason:'pool'};
  try{
   if(!Number.isFinite(p.health)||p.health<=0)return {reason:'health'};
   const scope=getIdentity(p);return isScope(scope)&&getIdentity(p)===scope&&(!qa||qa.allows(scope.owner))?{scope}:{reason:'selection'};
  }catch(_){return {reason:'selection'};}
 }
 const identity=p=>selected(p).scope||null;
 // QA freezes the exact observed owner/character fields independently of
 // the live selected object, so even a mutable adapter cannot widen scope.
 const matches=(p,s)=>{const scope=identity(p);return scope===s.scope&&(!qa||scope.owner===s.readScope.owner&&scope.characterId===s.readScope.characterId);};
 // Only the explicitly accepted QA readiness capability binds an exact
 // original native numeric ID. A wrapper re-key cannot inherit that token.
 function readinessMember(p,id){
  try{
   if(!Number.isSafeInteger(id)||id<0||retired.has(p)||p.id!==id||mp.players.at(id)!==p||p.id!==id)return false;
   let exists=false;try{exists=mp.players.exists(p)===true;}catch(_){}
   return p.id===id&&(exists||mp.players.exists(id)===true)&&p.id===id&&mp.players.at(id)===p&&p.id===id;
  }catch(_){return false;}
 }
 function readinessNativeId(p){try{const id=p.id;return readinessMember(p,id)?id:null;}catch(_){return null;}}
 function readinessMatches(p,s){
  if(s.readinessRevoked)return false;
  if(!readinessMember(p,s.readinessNativeId)){s.readinessRevoked=true;return false;}
  const match=matches(p,s);
  if(!readinessMember(p,s.readinessNativeId)){s.readinessRevoked=true;return false;}
  return match;
 }
 function time(){const v=now();return Number.isSafeInteger(v)&&v>=0?v:null;}
 function reply(p,event,args){try{p.call(NS+event,args);}catch(_){}}
 function open(p,...args){
  if(!p||typeof p!=='object'||retired.has(p)||args.length!==1||!correlation(args[0]))return;
  const t=time(),prev=lastOpen.get(p);if(t===null||prev!==undefined&&(t<prev||t-prev<500))return;
  lastOpen.set(p,t);
  const nativeId=readinessAccepted?readinessNativeId(p):null;
  const {scope,reason}=selected(p);if(!scope){if(!qa)reply(p,'opened',[args[0],'',reason]);return;}
  try{const s={scope,readScope:qa?Object.freeze({owner:scope.owner,characterId:scope.characterId}):scope,token:randomBytes(16).toString('hex'),at:t,seq:0,last:t-500,cursor:null,pending:false};
   if(readinessAccepted){s.readinessNativeId=nativeId;s.readinessRevoked=!readinessMember(p,nativeId);}
   sessions.set(p,s);reply(p,'opened',[args[0],s.token,...(qa&&settingsQaAccepted===true?['qa-settings-v1']:[])]);
  }catch(_){reply(p,'opened',[args[0],'','unavailable']);}
 }
 async function read(p,...args){
  if(args.length!==3)return;
  const [token,seq,kind]=args,s=sessions.get(p),t=time();
  const readiness=kind==='identityReadiness'&&readinessAccepted;
  if(!s||s.token!==token)return;
  if(readiness&&!readinessMatches(p,s))return;
  if(!Number.isSafeInteger(seq)||seq!==s.seq+1||(!readiness&&!['garage','next'].includes(kind))||t===null||t<s.last||t-s.at>=LIFE||(!readiness&&!matches(p,s))||s.pending)return;
  if(t-s.last<250||active.size>=LIMIT||active.has(p))return;
  if(kind==='next'&&s.cursor===null)return;
  s.seq=seq;s.last=t;s.pending=true;active.add(p);
  let high=t,revoked=false;
  const current=()=>{const n=time(),valid=n!==null&&n>=t&&n-t<WAIT&&n-s.at<LIFE&&sessions.get(p)===s;
   if(!readiness)return valid&&matches(p,s);
   const scopeValid=sessions.get(p)===s&&readinessMatches(p,s);
   if(!valid||!scopeValid||n<high)revoked=true;
   if(revoked)return false;high=n;return true;
  };
  if(readiness){
   let result='unavailable';
   try{
    if(!current())return;
    const store=await getStore();if(!current())return;
    const db=store.connection;if(!current())return;
    // No prepare/issue/migration. A missing schema, missing owned character
    // or malformed identity is unavailable, never confirmed unissued.
    const r=await readIdentity(db,s.readScope);if(!current())return;
    if(r?.kind==='unissued')result='unissued';
    else if(r?.kind==='identity'&&isPhoneId(r.phoneId))result='identityReady';
   }catch(_){}
   finally{active.delete(p);s.pending=false;}
   if(current())reply(p,'identityReadiness',[token,seq,result]);
   return;
  }
  let frame={kind:'error',seq:1};
  try{
   const store=await getStore();if(!current())return;
   // Existing idempotent schema/catalog preparation, only on first actual
   // selected private Garage read. No identity or owned vehicle row grants.
   const db=store.connection;await prepare(db);if(!current())return;
   const r=await readGaragePage(db,s.readScope,kind==='next'?s.cursor:'0',current);
   if(!current())return;
   if(r.code==='ready'){
    s.cursor=r.nextCursor;frame={kind:'list',seq:1,remainingMs:WAIT,hasMore:r.nextCursor!==null,vehicles:r.rows.map(v=>({model:v.model,label:v.label,registryState:v.registryState}))};
   }else s.cursor=null;
  }catch(_){s.cursor=null;}
  finally{active.delete(p);s.pending=false;}
  if(current())reply(p,'page',[token,seq,JSON.stringify(frame)]);
 }
 // Capability hint only: no identity, session token, or ownership read.
 // This distinguishes an enabled profile from an intentionally absent server.
 mp.events.add(NS+'probe',(p,...args)=>{
  if(args.length||!member(p)||qa&&!identity(p))return;
  const t=time(),last=lastProbe.get(p);if(t===null||last!==undefined&&(t<last||t-last<1000))return;
  lastProbe.set(p,t);reply(p,'profile',[true]);
 });
 mp.events.add(NS+'open',open);mp.events.add(NS+'read',read);
 mp.events.add('playerQuit',p=>{retired.add(p);sessions.delete(p);lastOpen.delete(p);lastProbe.delete(p);});
 for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,p=>sessions.delete(p));
 return true;
}
module.exports={enabled,install};
