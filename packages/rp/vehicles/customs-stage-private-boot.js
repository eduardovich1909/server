'use strict';
// Trusted ordinary server bootstrap only. A pinned operator profile does
// not certify native behavior. No public remote, command, timer or release.
const {createHash}=require('crypto');
const {testConfig,characterId}=require('../characters/domain');
const {vehicleId}=require('./ownership');
const {createCustomsCatalog}=require('./customs');
const {normalizeBay,normalizeCustomsStage}=require('./native');
const garage=require('./session'),spawns=require('../characters/spawns');
const hostFlags=new Set(['REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED','REGAL_GARAGE_ENABLED','REGAL_AUTH_ENABLED','REGAL_APPEARANCE_ENABLED']);
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const point=p=>exact(p,['x','y','z'])&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
const near=(a,b,r)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=r;
const frozen=x=>{if(x&&typeof x==='object'){for(const v of Object.values(x))frozen(v);Object.freeze(x);}return x;};
function options(env,config){
 try{
  if(env?.REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED!=='1'||env.REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_ISOLATION_ACCEPTED!=='1'||env.REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_RESTORATION_ACCEPTED!=='1'||
   env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_GARAGE_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||config?.port!==22205)return null;
  // No other active gameplay/monitor/QA flags, including future additions
  // or unknown non-zero _ENABLED values. Appearance is selection-only.
  if(Object.keys(env).some(k=>/^REGAL_.*_ENABLED$/i.test(k)&&!hostFlags.has(k)&&env[k]!==undefined&&env[k]!==''&&env[k]!=='0'))return null;
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  const text=env.REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_JSON,digest=env.REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_SHA256;
  if(typeof text!=='string'||text.length<2||Buffer.byteLength(text,'utf8')>131072||typeof digest!=='string'||!/^[0-9a-f]{64}$/.test(digest)||createHash('sha256').update(text,'utf8').digest('hex')!==digest)return null;
  const raw=JSON.parse(text);
  if(!exact(raw,['bay','stage','catalog','approved','target'])||!exact(raw.bay,['kiosk','slot','dimension','heading'])||raw.bay.dimension!==0||
   !point(raw.bay.kiosk)||!point(raw.bay.slot)||!exact(raw.stage,['dimension','point','heading'])||!point(raw.stage.point))return null;
  const bay=normalizeBay(raw.bay),configured=garage.options(env,config);
  if(!bay||!configured||JSON.stringify(bay)!==JSON.stringify(configured))return null;
  const runtimeConfig=Object.freeze({bind:config.bind,port:config.port,announce:config.announce});
  const stage={...raw.stage,privateNativeTest:true,runtimeConfig,databaseUrl:env.REGAL_TEST_DATABASE_URL,nativeIsolationAccepted:true,nativeRestorationAccepted:true,
   catalog:raw.catalog,approved:raw.approved,pinnedTarget:raw.target,publicInteractionsDisabled:true};
  if(!normalizeCustomsStage(stage,bay))return null;
  const catalog=createCustomsCatalog(raw.catalog,raw.approved),target=raw.target;
  if(!catalog||!exact(target,['owner','characterId','vehicleId','model'])||typeof target.owner!=='string'||!target.owner.startsWith('account:')||
   !vehicleId(target.owner.slice(8))||/\s/.test(target.owner)||characterId(target.characterId)!==target.characterId||/\s/.test(target.characterId)||
   !vehicleId(target.vehicleId)||/\s/.test(target.vehicleId)||!catalog.read(target.model))return null;
  const spawn=spawns.publicPoints().map(r=>spawns.position(r.id));
  if(spawn.some(p=>near(bay.kiosk,p,12)||near(bay.slot,p,13))||
   catalog.locations.some(s=>s.point.dimension!==0||near(s.point,bay.kiosk,s.radius+4)||near(s.point,bay.slot,s.radius+5)||spawn.some(p=>near(s.point,p,s.radius+8))))return null;
  return frozen({bay,customsStage:stage});
 }catch(_err){return null;}
}
async function requirePrepared(c){
 // A paid restore is not a license to initialize a catalog, seed a test
 // vehicle, create receipts or migrate missing ownership/observation tables.
 const rows=(await c.query('SELECT version FROM regal_migrations WHERE version IN (46,47,102,124)')).rows;
 if(rows.length!==4||![46,47,102,124].every(version=>rows.some(r=>r.version===version)))throw Error('Closed Customs stage requires preprepared test schema');
}
function install(mp,{env,config,getStore,getIdentity,getContext}={}){
 const chosen=options(env,config);
 if(!chosen||[getStore,getIdentity,getContext].some(f=>typeof f!=='function'))return null;
 try{
  // Exactly one existing garage registry, no parallel native fleet.
  // The returned server-local capability is never installed on mp or an
  // RPC surface. Neither the old ordinary monitor nor QA v1 can invoke it.
  const g=garage.install(mp,{...chosen,getStore,getIdentity,getContext,prepare:requirePrepared});
  if(typeof g.stageOwnedForCustoms!=='function'||typeof g.discardOwnedCustomsStage!=='function')return null;
  return Object.freeze({showPoint:g.showPoint,observeDriver:g.observeDriver,observeRefuelDriver:g.observeRefuelDriver,
   stageOwnedForCustoms:g.stageOwnedForCustoms,discardOwnedCustomsStage:g.discardOwnedCustomsStage});
 }catch(_err){return null;}
}
module.exports={options,install};
