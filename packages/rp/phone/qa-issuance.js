'use strict';
// Closed service-test contract. No startup, remote, migration, purchase,
// automatic identity, device or SIM. Requires a trusted QA transaction adapter.
const {randomBytes}=require('crypto');
const {preflight}=require('../qa/selected-proof');
const {testConfig}=require('../characters/domain');
const {isScope,issueInTransaction,readIdentity}=require('./identity');
const WAIT=8000,MAX_UNKNOWN=8;
const installedPools=new WeakSet(),installedDatabases=new WeakSet();
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const PROOF=`SELECT pg_catalog.current_database() AS database,current_user::text AS role,
 session_user::text AS "sessionRole",
 (NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)) AS restricted,
 (d.datdba=r.oid AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_database x
 WHERE x.datname<>d.datname AND x.datallowconn AND NOT x.datistemplate
 AND pg_catalog.has_database_privilege(r.oid,x.oid,'CONNECT'))) AS isolated,
 (pg_catalog.inet_server_addr()='127.0.0.1'::inet AND pg_catalog.inet_client_addr()='127.0.0.1'::inet) AS loopback,
 pg_catalog.current_setting('transaction_read_only') AS "readOnly"
 FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=pg_catalog.current_database() WHERE r.rolname=current_user`;
const SCHEMA="SELECT version FROM public.regal_migrations WHERE version=64 AND pg_catalog.to_regclass('public.regal_characters') IS NOT NULL AND pg_catalog.to_regclass('public.regal_phone_identities') IS NOT NULL";
const code=c=>({code:c});
function identifier(){
 const b=randomBytes(16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=b.toString('hex');return 'phone:'+h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function createQaIdentityIssuance(mp,o={}){
 const {env,config,proof,qaAccepted,db,getSelectedIdentity,getGeneration,canIssue,now}=o;
 const qa=preflight(env,config,proof),pool=mp?.players;
 if(qaAccepted!==true||!qa||!object(db)||!object(pool)||installedDatabases.has(db)||installedPools.has(pool)||typeof db.tx!=='function'||typeof pool.at!=='function'||typeof pool.exists!=='function'||
 [getSelectedIdentity,getGeneration,canIssue,now].some(f=>typeof f!=='function'))return null;
 let role;try{role=testConfig(env.REGAL_QA_DATABASE_URL,config,true).user;}catch(_){return null;}
 if(typeof role!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(role)||/\s/.test(role))return null;
 installedPools.add(pool);installedDatabases.add(db);
 const used=new WeakSet(),unresolved=new Map(),handles=new WeakMap();
 let active=null,high=-1;
 function time(){
  try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<high||t>Number.MAX_SAFE_INTEGER-WAIT)return null;high=t;return t;}catch(_){return null;}
 }
 function native(s){
  try{
   const {player:p,id}=s,exact=()=>active===s&&!s.revoked&&Number.isSafeInteger(id)&&id>=0&&p.id===id&&pool.at(id)===p&&p.id===id&&pool.exists(p)===true&&p.id===id&&pool.at(id)===p&&p.id===id;
   if(!exact())return false;
   return Number.isFinite(p.health)&&p.health>0&&exact();
  }catch(_){return false;}
 }
 function scope(s){
  if(!native(s))return false;
  const i=getSelectedIdentity(s.player),g=getGeneration(s.player);
  return i===s.identity&&g===s.generation&&i.owner===s.owner&&i.characterId===s.characterId&&qa.allows(i.owner)&&native(s);
 }
 function capture(s){
  s.id=s.player.id;s.start=time();
  if(s.start===null||!native(s))return false;
  const i=getSelectedIdentity(s.player),g=getGeneration(s.player);
  if(!isScope(i)||!qa.allows(i.owner)||!object(g)||!native(s))return false;
  s.identity=i;s.generation=g;s.owner=i.owner;s.characterId=i.characterId;
  s.input=Object.freeze({owner:s.owner,characterId:s.characterId});s.key=s.owner+':'+s.characterId;
  return scope(s);
 }
 function current(s,consent){
  try{
   const t=time();
   if(t===null||t-s.start>=WAIT||!scope(s))throw Error('revoked');
   if(consent&&canIssue(s.player,s.identity,consent)!==true)throw Error('revoked');
   if(!scope(s))throw Error('revoked');
   const end=time();
   if(end===null||end-s.start>=WAIT||!scope(s))throw Error('revoked');
   if(consent&&canIssue(s.player,s.identity,consent)!==true)throw Error('revoked');
   if(!scope(s))throw Error('revoked');
   const final=time();
   if(final===null||final-s.start>=WAIT||!native(s)||s.identity.owner!==s.owner||s.identity.characterId!==s.characterId)throw Error('revoked');
   return true;
  }catch(_){s.revoked=true;return false;}
 }
 async function transact(s,consent,readOnly,exec){
  const revoked=Error('revoked'),blocked=Error('blocked');
  let entered=false,duplicate=false,domainStarted=false,complete=false,out;
  const check=()=>{if(!current(s,consent))throw revoked;};
  try{
   check();
   const value=await db.tx(async tx=>{
    if(entered){duplicate=true;throw blocked;}entered=true;
    check();const guarded={query:async(...args)=>{check();const result=await tx.query(...args);check();return result;}};
    if(readOnly)await guarded.query('SET TRANSACTION READ ONLY');
    async function verify(){
     const rows=(await guarded.query(PROOF)).rows,r=rows?.length===1?rows[0]:null;
     if(!r||r.database!=='regal_qa'||r.role!==role||r.sessionRole!==role||r.restricted!==true||r.isolated!==true||r.loopback!==true||r.readOnly!==(readOnly?'on':'off'))throw blocked;
    }
    await verify();
    await guarded.query('SET LOCAL search_path=public,pg_catalog,pg_temp');
    const marker=(await guarded.query(SCHEMA)).rows;
    if(marker?.length!==1||marker[0].version!==64)throw blocked;
    domainStarted=true;out=await exec(guarded);check();await verify();check();complete=true;return out;
   });
   if(duplicate||!complete||value!==out||!current(s,consent))return {code:domainStarted?'unknown':'denied'};
   return {code:'observed',out};
  }catch(err){return {code:domainStarted?'unknown':err===revoked?'denied':'unavailable'};}
 }
 function record(s,phoneId){
  const recovery=Object.freeze({}),r={key:s.key,owner:s.owner,characterId:s.characterId,phoneId,recovery};
  unresolved.set(s.key,r);handles.set(recovery,r);return {code:'unknown',recovery};
 }
 async function issue(player,consent,...extra){
  if(active)return code('busy');
  if(extra.length||!object(player)||!object(consent)||used.has(consent))return code('denied');
  used.add(consent);const s={player,revoked:false};active=s;
  try{
   if(!capture(s)||!current(s,consent))return code('denied');
   const prior=unresolved.get(s.key);
   if(prior)return {code:'recoveryRequired',recovery:prior.recovery};
   if(unresolved.size>=MAX_UNKNOWN)return code('busy');
   const phoneId=identifier(),input=Object.freeze({...s.input,phoneId});
   const result=await transact(s,consent,false,t=>issueInTransaction(t,input));
   if(result.code==='unknown')return record(s,phoneId);
   if(result.code!=='observed')return code(result.code);
   const r=result.out;
   if((r?.code==='issued'||r?.code==='replayed')&&r.phoneId===phoneId)return code('issued');
   if(r?.code==='conflict'||r?.code==='denied')return code(r.code);
   return record(s,phoneId);
  }catch(_){return code('denied');}finally{if(active===s)active=null;}
 }
 async function recover(player,handle,...extra){
  if(active)return code('busy');
  const r=object(handle)?handles.get(handle):null;
  if(extra.length||!object(player)||!r||unresolved.get(r.key)!==r)return code('denied');
  const s={player,revoked:false};active=s;
  try{
   // New current native selection may recover only the original exact own
   // scope, with the internal retained key. No issuance or migration here.
   if(!capture(s)||s.owner!==r.owner||s.characterId!==r.characterId||!current(s,null))return code('denied');
   const result=await transact(s,null,true,t=>readIdentity(t,s.input));
   if(result.code!=='observed'||result.out?.kind!=='identity'||result.out.phoneId!==r.phoneId)return code('unknown');
   if(!current(s,null))return code('unknown');
   unresolved.delete(r.key);handles.delete(handle);return code('issued');
  }catch(_){return code('unknown');}finally{if(active===s)active=null;}
 }
 // The trusted host must revoke synchronously on selection, native lifetime
 // or consent loss, including a loss restored between SQL observations.
 function invalidate(player,...extra){if(extra.length||!active||active.player!==player)return false;active.revoked=true;return true;}
 return Object.freeze({issue,recover,invalidate});
}
module.exports={createQaIdentityIssuance};
