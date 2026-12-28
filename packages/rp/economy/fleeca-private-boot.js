'use strict';
// Explicit, exclusive ordinary private read-only branch pilot. No production
// location, game clock override, payment authority or migration at boot.
const {createHash}=require('crypto');
const {testConfig}=require('../characters/domain');
const {createSiteProfile,createOwnedRegistry}=require('./fleeca-site-profile');
const {install:installAvailability}=require('./fleeca-availability');
const {install:installBridge}=require('./fleeca-npc-bridge');
const installed=new WeakSet();
const competing=Object.freeze(['REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED','REGAL_INVENTORY_ENABLED','REGAL_GARAGE_ENABLED','REGAL_COURIER_ENABLED','REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_CONSTRUCTION_ENABLED','REGAL_WALKING_CONSTRUCTION_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_DEALER_ENABLED','REGAL_PRIVATE_REFUEL_ENABLED','REGAL_PHONE_PREVIEW_ENABLED','REGAL_WELCOME_SUPPLY_ENABLED','REGAL_QA_DIAGNOSTICS_ENABLED']);
function options(env,config){
 try{
  if(env?.REGAL_PRIVATE_SHARED_MODAL_ENABLED==='1'||env?.REGAL_FLEECA_READ_ENABLED!=='1'||env.REGAL_PRIVATE_FLEECA_NATIVE_ACCEPTED!=='1'||env.REGAL_PRIVATE_FLEECA_UI_ACCEPTED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||config?.port!==22205||competing.some(k=>env[k]!==undefined&&env[k]!==''&&env[k]!=='0'))return null;
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  const raw=env.REGAL_PRIVATE_FLEECA_PROFILE_JSON,digest=env.REGAL_PRIVATE_FLEECA_PROFILE_SHA256;
  if(typeof raw!=='string'||raw.length<2||Buffer.byteLength(raw,'utf8')>65536||typeof digest!=='string'||! /^[0-9a-f]{64}$/.test(digest)||createHash('sha256').update(raw,'utf8').digest('hex')!==digest)return null;
  const profile=createSiteProfile(JSON.parse(raw));if(!profile)return null;
  const spawns=require('../characters/spawns'),reserved=spawns.publicPoints().map(r=>spawns.position(r.id));
  if(profile.locations.some(site=>site.point.dimension!==0||reserved.some(p=>Math.hypot(site.point.x-p.x,site.point.y-p.y,site.point.z-p.z)<=site.radius+8)))return null;
  return profile;
 }catch(_){return null;}
}
function install(mp,{env,config,getStore,getIdentity,shared,schedule=setInterval,cancel=clearInterval,now=Date.now}={}){
 const profile=shared?require('../vehicles/private-modal-pilot').optionsFor(shared,'fleeca',env,config):options(env,config),events=mp?.events;
 if(!profile||!events||installed.has(events)||[getStore,getIdentity,schedule,cancel,now,mp?.peds?.toArray,mp?.peds?.at,mp?.peds?.exists,mp?.peds?.new,mp?.players?.toArray,mp?.players?.at,mp?.players?.exists,mp?.joaat,mp?.Vector3].some(f=>typeof f!=='function'))return null;
 // Reserve before any native allocation. If installation fails with an
 // uncertain cleanup, fail closed for this process rather than spawning twice.
 installed.add(events);
 const adapter={snapshot:()=>mp.peds.toArray(),at:id=>mp.peds.at(id),exists:p=>mp.peds.exists(p),resolveModel:model=>mp.joaat(model),
  createNpc:plan=>mp.peds.new(plan.modelHash,new mp.Vector3(plan.point.x,plan.point.y,plan.point.z),{dynamic:false,frozen:true,invincible:true,heading:plan.heading,dimension:plan.point.dimension}),
  observeNpc:p=>({modelHash:p.model,heading:p.heading,position:p.position,dimension:p.dimension}),destroyNpc:p=>p.destroy()};
 // Read documented server game-clock properties; do not infer them from
 // machine time, client reports or an operator's asserted opening status.
 function readGameTime(){try{const t=mp.world.time,hour=t.hour,minute=t.minute;return t.hour===hour?{hour,minute}:null;}catch(_){return null;}}
 const registry=createOwnedRegistry({profile,nativeAccepted:true,adapter,readGameTime});
 if(!registry)return null;
 let active=true,complete=false,availability,bridge,timer,connection,refreshRegistered=false;
 const refreshEvent='regal:fleeca:refreshAvailability';
 const leases=new WeakMap();
 function identity(p){try{if(!active||!p||!Number.isSafeInteger(p.id)||mp.players.at(p.id)!==p||mp.players.exists(p)!==true||!Number.isFinite(p.health)||p.health<=0||p.vehicle)return null;return getIdentity(p);}catch(_){return null;}}
 function acquireFocus(p){const i=identity(p);if(!i||leases.has(p)||identity(p)!==i)return null;const lease=Object.freeze({});leases.set(p,{lease,identity:i,owner:i.owner,characterId:i.characterId});return lease;}
 function getFocusLease(p){const a=leases.get(p),i=identity(p);if(!a)return null;if(!i||a.identity!==i||a.owner!==i.owner||a.characterId!==i.characterId||leases.get(p)!==a){if(leases.get(p)===a)leases.delete(p);return null;}return a.lease;}
 function releaseFocus(p,l){const a=leases.get(p);if(a?.lease===l)leases.delete(p);}
 const focus=shared?shared.bind('fleeca',p=>{const i=identity(p);return i?{identity:i,owner:i.owner,characterId:i.characterId}:null;},(a,b)=>a.identity===b.identity&&a.owner===b.owner&&a.characterId===b.characterId):{acquireFocus,getFocusLease,releaseFocus};
 if(!focus){dispose();return null;}
 // Only existing trusted reads: base store uses its normal initialization;
 // Fleeca schema/fixtures must already be prepared on the disposable DB.
 const db={query:async(...a)=>{if(!connection)connection=Promise.resolve().then(getStore).then(s=>s.connection).catch(err=>{connection=null;throw err;});return (await connection).query(...a);}};
 const common={env,config,locations:registry.locations,getSelectedIdentity:identity,getBranchNpc:registry.getBranchNpc,readGameTime:registry.readGameTime,nativeReadAccepted:true,now};
 function refreshAvailability(p,...args){try{return active&&args.length===1&&!focus.getFocusLease(p)&&availability?.refresh(p,args[0])===true;}catch(_){return false;}}
 function dispose(){if(complete)return true;if(active){active=false;try{if(timer!==undefined)cancel(timer);}catch(_){}if(refreshRegistered)try{events.remove(refreshEvent,refreshAvailability);}catch(_){}bridge?.dispose();availability?.dispose();}if(registry.dispose()){complete=true;installed.delete(events);return true;}return false;}
 function pulse(){
  if(!active)return;
  bridge.pulse();
  // Discover walk-in players as well as current observations. Unknown or
  // oversized snapshots cannot issue fresh positive hints; client TTL expires.
  let players;try{players=mp.players.toArray();}catch(_){return;}
  if(!Array.isArray(players)||players.length>64)return;
  availability.pulse();for(const p of players)availability.sample(p);
 }
 try{
  bridge=installBridge(mp,{...common,db,uiAccepted:true,...focus});
  if(!bridge){dispose();return null;}
  availability=installAvailability(mp,common);
  if(!availability){dispose();return null;}
  refreshRegistered=true;events.add(refreshEvent,refreshAvailability);
  timer=schedule(pulse,250);
 }catch(_){dispose();return null;}
 return Object.freeze({sample:p=>active&&availability.sample(p),dispose});
}
module.exports={options,install};
