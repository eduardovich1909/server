'use strict';
// Private test-profile read-only handset preview. Global RAGE remotes are
// untrusted; correlation values carry no identity, provenance or write rights.
const {randomBytes}=require('crypto');
const {testConfig}=require('../characters/domain');
const {options:qaOptions}=require('../qa/features');
const {isScope,isPhoneId,readIdentity}=require('./identity');
const {readGaragePage}=require('./garage-read');
const {prepareOwnership}=require('../vehicles/ownership');
const messagePreview=require('./message-preview');
const {options:readerOptions}=require('./read-preview-profile');
const {listContacts}=require('./contacts');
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
 const reader=qa?null:readerOptions(env,config);
 if(!qa&&!ordinaryEnabled(env,config))return null;
 if(typeof getStore!=='function'||typeof getIdentity!=='function')throw TypeError('Invalid phone preview contract');
 const sessions=new WeakMap(),opening=new WeakMap(),lastOpen=new WeakMap(),retired=new WeakSet(),active=new Set(),lastProbe=new WeakMap();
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
 function selected(p,nativeId){
  if(nativeId===undefined?!member(p):!exactMember(p,nativeId))return {reason:'pool'};
  try{
   if(!Number.isFinite(p.health)||p.health<=0)return {reason:'health'};
   const scope=getIdentity(p);if(!isScope(scope))return {reason:'selection'};
   const readScope=Object.freeze({owner:scope.owner,characterId:scope.characterId});
   if(getIdentity(p)!==scope||!sameFields(scope,readScope)||qa&&!qa.allows(readScope.owner))return {reason:'selection'};
   if(nativeId!==undefined&&!exactMember(p,nativeId))return {reason:'pool'};
   // Native callbacks may retire or change the selected generation. Re-read
   // the identity after the last native check; the caller then checks its
   // plain lifecycle/session record without further external calls. This
   // bounded pair is not atomic: the host must synchronously signal lifecycle
   // invalidation rather than silently replace native/selected context.
   if(nativeId!==undefined&&(p.id!==nativeId||!Number.isFinite(p.health)||p.health<=0||p.id!==nativeId))return {reason:'pool'};
   // The final identity check must follow all native getters, including id.
   return getIdentity(p)===scope&&sameFields(scope,readScope)?{scope,readScope}:{reason:'selection'};
  }catch(_){return {reason:'selection'};}
 }
 const sameFields=(a,b)=>a.owner===b.owner&&a.characterId===b.characterId;
 const identity=p=>selected(p).scope||null;
 // Every Garage token pins the exact native ID and selected generation.
 // An observed loss permanently revokes it, even if the old ID returns.
 const matches=(p,s)=>{
  if(s.revoked)return false;
  const {scope,readScope}=selected(p,s.nativeId);
  if(scope!==s.scope||!sameFields(readScope,s.readScope)||sessions.get(p)!==s){s.revoked=true;return false;}
  return true;
 };
 // Pin the original numeric ID as well as the pool wrapper. A wrapper
 // re-key cannot inherit a Garage or QA readiness token.
 function exactMember(p,id){
  try{
   if(!Number.isSafeInteger(id)||id<0||retired.has(p)||p.id!==id||mp.players.at(id)!==p||p.id!==id)return false;
   let exists=false;try{exists=mp.players.exists(p)===true;}catch(_){}
   return p.id===id&&(exists||mp.players.exists(id)===true)&&p.id===id&&mp.players.at(id)===p&&p.id===id;
  }catch(_){return false;}
 }
 function observedNativeId(p){try{const id=p.id;return exactMember(p,id)?id:null;}catch(_){return null;}}
 function readinessMatches(p,s){
  if(s.readinessRevoked)return false;
  if(!matches(p,s)){s.readinessRevoked=true;return false;}
  return true;
 }
 function time(){const v=now();return Number.isSafeInteger(v)&&v>=0?v:null;}
 // Resolve the native callable once, before the final scope/lifecycle guard.
 // A property getter can synchronously invalidate the selected actor.
 function captureReply(p){
  try{const call=p.call;return typeof call==='function'?(event,args)=>{try{Reflect.apply(call,p,[NS+event,args]);}catch(_){}}:null;}catch(_){return null;}
 }
 function reply(p,event,args){captureReply(p)?.(event,args);}
 function open(p,...args){
  if(!p||typeof p!=='object'||retired.has(p)||args.length!==1||!correlation(args[0]))return;
  const attempt={};opening.set(p,attempt);
  const t=time(),prev=lastOpen.get(p);if(t===null||prev!==undefined&&(t<prev||t-prev<500))return;
  lastOpen.set(p,t);
  const nativeId=observedNativeId(p);
  const {scope,readScope,reason}=selected(p,nativeId);if(opening.get(p)!==attempt||retired.has(p))return;
  if(!scope){if(!qa)reply(p,'opened',[args[0],'',reason]);return;}
  try{const s={scope,nativeId,revoked:false,readScope,token:randomBytes(16).toString('hex'),at:t,seq:0,last:t-500,cursor:null,pending:false};
   if(opening.get(p)!==attempt||retired.has(p))return;
   if(readinessAccepted)s.readinessRevoked=false;
   const send=captureReply(p);if(!send)return;
   const fresh=selected(p,nativeId);
   if(fresh.scope!==scope||!sameFields(fresh.readScope,readScope)||opening.get(p)!==attempt||retired.has(p))return;
   const readAllowed=!!reader&&reader.allows(readScope);s.messages=readAllowed&&reader.messages;s.contacts=readAllowed&&reader.contacts;s.messageView=null;
   const marker=s.messages&&s.contacts?'private-contacts-messages-read-v1':s.messages?'private-messages-read-v1':s.contacts?'private-contacts-read-v1':null;
   sessions.set(p,s);send('opened',[args[0],s.token,...(qa&&settingsQaAccepted===true?['qa-settings-v1']:marker?[marker]:[])]);
  }catch(_){reply(p,'opened',[args[0],'','unavailable']);}
 }
 async function read(p,...args){
  if(args.length!==3&&args.length!==4)return;
  const [token,seq,kind,index]=args,s=sessions.get(p),t=time();
  const messageRead=!!s?.messages&&messagePreview.kinds.has(kind),contactRead=!!s?.contacts&&kind==='contacts';
  if(messageRead&&kind==='thread'?args.length!==4||!Number.isInteger(index)||index<0||index>=25:args.length!==3)return;
  const readiness=kind==='identityReadiness'&&readinessAccepted;
  if(!s||s.token!==token)return;
  if(readiness&&!readinessMatches(p,s))return;
  if(!Number.isSafeInteger(seq)||seq!==s.seq+1||(!readiness&&!messageRead&&!contactRead&&!['garage','next'].includes(kind))||t===null||t<s.last||t-s.at>=LIFE||(!readiness&&!matches(p,s))||s.pending)return;
  if(t-s.last<250||active.size>=LIMIT||active.has(p))return;
  if(kind==='next'&&s.cursor===null)return;
  s.seq=seq;s.last=t;s.pending=true;active.add(p);
  let high=t,revoked=false;
  const current=()=>{const n=time(),valid=n!==null&&n>=t&&n-t<WAIT&&n-s.at<LIFE&&sessions.get(p)===s;
   const scopeValid=valid&&(readiness?readinessMatches(p,s):matches(p,s))&&sessions.get(p)===s;
   if(!valid||!scopeValid||n<high)revoked=true;
   if(revoked||sessions.get(p)!==s)return false;high=n;return true;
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
   const send=captureReply(p);if(send&&current())send('identityReadiness',[token,seq,result]);
   return;
  }
  if(contactRead){
   s.messageView=null;s.cursor=null;let frame={kind:'contactsError',seq:1};
   try{
    if(!current())return;const store=await getStore();if(!current())return;
    const db=store.connection;if(!current())return;const book=await listContacts(db,s.readScope);
    if(!current())return;if(book)frame={kind:'contacts',seq:1,remainingMs:WAIT,readOnly:true,contacts:book.contacts.map(v=>v.nickname)};
   }catch(_){}finally{active.delete(p);s.pending=false;}
   const send=captureReply(p);if(send&&current())send('page',[token,seq,JSON.stringify(frame)]);return;
  }
  if(messageRead){
   const prior=s.messageView;s.messageView=null;s.cursor=null;
   let frame={kind:'messagesError',seq:1};
   try{
    if(!current())return;const store=await getStore();if(!current())return;
    const db=store.connection;if(!current())return;
    const r=await messagePreview.read(db,s.readScope,prior,kind,index,t,current,WAIT);
    if(!current())return;frame=r.frame;s.messageView=r.view;
   }catch(_){}finally{active.delete(p);s.pending=false;}
   const send=captureReply(p);if(send&&current())send('page',[token,seq,JSON.stringify(frame)]);
   return;
  }
  s.messageView=null;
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
  const send=captureReply(p);if(send&&current())send('page',[token,seq,JSON.stringify(frame)]);
 }
 // Capability hint only: no identity, session token, or ownership read.
 // This distinguishes an enabled profile from an intentionally absent server.
 mp.events.add(NS+'probe',(p,...args)=>{
  if(args.length||!member(p)||qa&&!identity(p))return;
  const t=time(),last=lastProbe.get(p);if(t===null||last!==undefined&&(t<last||t-last<1000))return;
  const send=captureReply(p);if(!send||!member(p)||qa&&!identity(p))return;
  lastProbe.set(p,t);send('profile',[true]);
 });
 mp.events.add(NS+'open',open);mp.events.add(NS+'read',read);
 mp.events.add('playerQuit',p=>{retired.add(p);opening.delete(p);sessions.delete(p);lastOpen.delete(p);lastProbe.delete(p);});
 for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,p=>{opening.delete(p);sessions.delete(p);});
 return true;
}
module.exports={enabled,install};
