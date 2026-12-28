'use strict';
// Isolated ordinary-profile pilot only: actual server port, separate DB,
// pinned operator-supplied configuration, exact real garage and a single
// server modal lease. This is not a production feature or native acceptance.
const {createHash}=require('crypto');
const {testConfig}=require('../characters/domain');
const {validateOperatorFuelProfile}=require('./fuel-operator-profile');
const {options:garageOptions}=require('./session');
const {createStationObserver,sameStationDriver}=require('./station-context');
const {installRefuelRage}=require('./refuel-rage-transport');
const competing=Object.freeze(['REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED','REGAL_INVENTORY_ENABLED','REGAL_COURIER_ENABLED','REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_CONSTRUCTION_ENABLED','REGAL_WALKING_CONSTRUCTION_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_DEALER_ENABLED','REGAL_FLEECA_READ_ENABLED','REGAL_PHONE_PREVIEW_ENABLED','REGAL_WELCOME_SUPPLY_ENABLED','REGAL_QA_DIAGNOSTICS_ENABLED']);
const validPlayer=p=>p&&typeof p==='object';
function options(env,config){
 try{
  if(env?.REGAL_PRIVATE_SHARED_MODAL_ENABLED==='1'||env?.REGAL_PRIVATE_REFUEL_ENABLED!=='1'||env.REGAL_PRIVATE_REFUEL_NATIVE_ACCEPTED!=='1'||env.REGAL_PRIVATE_REFUEL_UI_ACCEPTED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_GARAGE_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||config?.port!==22205||competing.some(k=>env[k]!==undefined&&env[k]!==''&&env[k]!=='0'))return null;
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  const rawText=env.REGAL_PRIVATE_REFUEL_PROFILE_JSON,digest=env.REGAL_PRIVATE_REFUEL_PROFILE_SHA256;
  if(typeof rawText!=='string'||rawText.length<2||Buffer.byteLength(rawText,'utf8')>131072||typeof digest!=='string'||! /^[0-9a-f]{64}$/.test(digest)||createHash('sha256').update(rawText,'utf8').digest('hex')!==digest)return null;
  const parsed=JSON.parse(rawText);if(!parsed||Object.keys(parsed).length!==2||!Object.prototype.hasOwnProperty.call(parsed,'raw')||!Object.prototype.hasOwnProperty.call(parsed,'approved'))return null;
  const {raw,approved}=parsed,p=validateOperatorFuelProfile(raw,approved),bay=garageOptions(env,config);
  if(p.code!=='candidate'||!bay||bay.dimension!==0)return null;
  const spawns=require('../characters/spawns'),reserved=[{point:bay.kiosk,radius:4},{point:bay.slot,radius:5},...spawns.publicPoints().map(r=>({point:spawns.position(r.id),radius:8}))];
  if(p.config.locations.some(s=>s.point.dimension!==0||reserved.some(r=>Math.hypot(s.point.x-r.point.x,s.point.y-r.point.y,s.point.z-r.point.z)<=s.radius+r.radius)))return null;
  return Object.freeze({raw,approved,locations:p.config.locations});
 }catch(_err){return null;}
}
function install(mp,{env,config,garage,getStore,getIdentity,shared,schedule=setInterval,cancel=clearInterval}={}){
 const p=shared?require('./private-modal-pilot').optionsFor(shared,'refuel',env,config):options(env,config);if(!p||typeof getStore!=='function'||typeof getIdentity!=='function'||typeof garage?.observeRefuelDriver!=='function'||typeof schedule!=='function'||typeof cancel!=='function')return null;
 // All competing ordinary server modal adapters are disallowed by this
 // exact private profile. The real garage kiosk is on foot and separated.
 // Selection, native driver and station are rechecked before a lease and
 // on every native capability use; this is not a client-provided focus bit.
 const leases=new WeakMap();let active=true,timer=null,host;
 function capture(player){try{if(!active||!validPlayer(player)||!Number.isSafeInteger(player.id)||mp.players.at(player.id)!==player||mp.players.exists(player)!==true||!Number.isFinite(player.health)||player.health<=0)return null;return getIdentity(player);}catch(_err){return null;}}
 const observe=createStationObserver(p.locations,player=>{const i=capture(player),d=garage.observeRefuelDriver(player);return i&&d?.identity===i&&capture(player)===i?d:null;});
 function acquireFocus(player){if(leases.has(player))return null;const before=observe(player);if(!before||capture(player)!==before.identity||!sameStationDriver(before,observe(player))||leases.has(player))return null;const lease=Object.freeze({});leases.set(player,{lease,before});return lease;}
 function getFocusLease(player){const s=leases.get(player);if(!s)return null;if(!sameStationDriver(s.before,observe(player))||capture(player)!==s.before.identity||leases.get(player)!==s){if(leases.get(player)===s)leases.delete(player);return null;}return s.lease;}
 function releaseFocus(player,lease){const s=leases.get(player);if(s?.lease===lease)leases.delete(player);}
 const focus=shared?shared.bind('refuel',observe,sameStationDriver):{acquireFocus,getFocusLease,releaseFocus};
 if(!focus)return null;
 // Never initialize the store at boot. Preserve the existing synchronous
 // before-COMMIT callback when a domain transaction uses it.
 let preparation;
 function connection(){
  if(!preparation)preparation=Promise.resolve().then(getStore).then(async s=>{await require('./typed-refuel-intents').prepareTypedRefuelIntents(s.connection);return s.connection;}).catch(err=>{preparation=null;throw err;});
  return preparation;
 }
 const db={query:async(...a)=>(await connection()).query(...a),tx:async(...a)=>(await connection()).tx(...a)};
 try{
  host=installRefuelRage(mp,{env,runtimeConfig:config,raw:p.raw,approved:p.approved,privateNativeTest:true,nativeReadAccepted:true,uiAccepted:true,db,garage,getSelectedIdentity:capture,...focus});
  if(!host)return null;timer=schedule(()=>{if(active)host.pulse();},250);
 }catch(_err){active=false;host?.dispose();return null;}
 return Object.freeze({announce:player=>active&&host.announce(player),dispose(){if(!active)return;active=false;try{cancel(timer);}catch(_err){}host.dispose();}});
}
module.exports={options,install};
