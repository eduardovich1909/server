'use strict';
// Configuration-only reservation check. Reuse each installed subsystem's
// own parser; no DB, native entities, map assets or default dealership data.
const {testConfig}=require('../characters/domain');
const {normalizeLocations}=require('./dealer-session');
const {isWithin}=require('../inventory/world-proximity');
const spawns=require('../characters/spawns');
const {normalizeScene}=require('../../../client_packages/regal/dealer-scene');
const orderFeatures=['REGAL_DELIVERY_CITY_ENABLED','REGAL_DELIVERY_FRAGILE_ENABLED','REGAL_DELIVERY_BATCH_ENABLED','REGAL_DELIVERY_PRICING_ENABLED','REGAL_DELIVERY_RECIPIENT_NPC_ENABLED'];
const officeFeatures=['REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DELIVERY_EMBEDDED_MAP_ENABLED','REGAL_DELIVERY_ROAD_LAYER_ENABLED','REGAL_DELIVERY_UNIFORM_ENABLED',...orderFeatures];
const constructionFeatures=['REGAL_CONSTRUCTION_UNIFORM_ENABLED','REGAL_CONSTRUCTION_MATERIAL_ENABLED'];
const switches=['REGAL_GARAGE_ENABLED','REGAL_COURIER_ENABLED','REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_DRIVING_SCHOOL_NPC_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_CONSTRUCTION_ENABLED',...officeFeatures,...constructionFeatures];
const at=(bay,key)=>({...bay[key],dimension:bay.dimension});
function reservations(env,config){
  const on=k=>env[k]==='1',any=keys=>keys.some(on);
  if(switches.some(k=>env[k]!==undefined&&!['0','1'].includes(env[k])))return null;
  if(!on('REGAL_DELIVERY_OFFICE_ENABLED')&&any(officeFeatures.filter(k=>k!=='REGAL_DELIVERY_EMBEDDED_MAP_ENABLED'||!on('REGAL_COURIER_ENABLED')))||!on('REGAL_DELIVERY_ORDERS_ENABLED')&&any(orderFeatures)||
    !on('REGAL_DELIVERY_EMBEDDED_MAP_ENABLED')&&on('REGAL_DELIVERY_ROAD_LAYER_ENABLED')||
    !on('REGAL_DRIVING_SCHOOL_ENABLED')&&on('REGAL_DRIVING_SCHOOL_NPC_ENABLED')||
    !on('REGAL_CONSTRUCTION_ENABLED')&&any(constructionFeatures))return null;
  const points=spawns.publicPoints().map(p=>({...spawns.position(p.id),dimension:0})),vehicleAreas=[];
  const reserveBay=bay=>{points.push(at(bay,'kiosk'));vehicleAreas.push(at(bay,'slot'));};
  if(on('REGAL_GARAGE_ENABLED')){
    const bay=require('./session').options(env,config);if(!bay)return null;reserveBay(bay);
  }
  if(on('REGAL_COURIER_ENABLED')){
    const route=require('../jobs/session').options(env,config);if(!route)return null;points.push(route.pickup,route.dropoff);
  }
  let common=null,office=null;
  if(on('REGAL_SHARED_ACTIVITIES_ENABLED')){
    common=require('./shared-activities').options(env,config);if(!common)return null;
  }
  if(on('REGAL_DELIVERY_OFFICE_ENABLED')){
    office=common?.office||require('../jobs/directory').options(env,config);if(!office)return null;
    points.push(office);
    if(on('REGAL_DELIVERY_UNIFORM_ENABLED')&&!require('../jobs/uniform').options(env))return null;
  }
  if(on('REGAL_DELIVERY_ORDERS_ENABLED')){
    const warehouse=require('../jobs/warehouse').options(env,config,office);if(!warehouse)return null;
    points.push(warehouse.pickup,...warehouse.routes.map(r=>r.dropoff),...warehouse.batches.flatMap(g=>g.routes.map(r=>r.dropoff)));
  }
  if(on('REGAL_DELIVERY_TRANSPORT_ENABLED')){
    const service=common?.service||require('../jobs/transport-session').options(env,config,office);if(!service)return null;
    for(const entry of service)reserveBay(entry.bay);
  }
  if(on('REGAL_DRIVING_SCHOOL_ENABLED')){
    const school=common?.school||require('../driving-school/session').options(env,config);if(!school)return null;
    for(const entry of school){reserveBay(entry.bay);vehicleAreas.push(...entry.points);}
  }
  if(on('REGAL_CONSTRUCTION_ENABLED')){
    const builder=require('../jobs/construction-profile').options(env,config,common);if(!builder)return null;
    points.push(builder.office,builder.routes[0].pickup,...builder.routes.map(r=>r.site));
  }
  // Every relevant point comes from a validated subsystem, never a parallel
  // operator-supplied exclusion list. Distances are dimension-aware; an exam
  // checkpoint is a driving area, not simply another walking E.
  return {points,vehicleAreas};
}
function resolveProfile(env,config){
  const raw=env?.REGAL_DEALER_LOCATIONS;
  if(env?.REGAL_DEALER_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||
    typeof raw!=='string'||raw.length===0||raw.length>16384)return null;
  try{
    testConfig(env.REGAL_TEST_DATABASE_URL,config);
    const locations=normalizeLocations(JSON.parse(raw));if(!locations)return null;
    const reserved=reservations(env,config);if(!reserved)return null;
    if(locations.some(d=>reserved.points.some(p=>isWithin(p,d.point,8))||reserved.vehicleAreas.some(p=>isWithin(p,d.point,10))))return null;
    // Absent scene configuration preserves the cash-only contract. A supplied
    // scene profile must cover exactly every dealer, with no silent fallback.
    const rawScenes=env.REGAL_DEALER_SCENES;
    if(rawScenes===undefined)return Object.freeze({locations,scenes:Object.freeze([])});
    if(typeof rawScenes!=='string'||rawScenes.length===0||rawScenes.length>16384)return null;
    const data=JSON.parse(rawScenes);if(!Array.isArray(data)||data.length!==locations.length)return null;
    const scenes=[];
    for(const d of locations){
      const rows=data.filter(s=>s?.id===d.id);if(rows.length!==1)return null;
      const scene=normalizeScene(rows[0],d);if(!scene)return null;
      const areas=[scene.preview,scene.camera];
      if(areas.some(p=>reserved.points.some(q=>isWithin(p,q,8))||reserved.vehicleAreas.some(q=>isWithin(p,q,10))||
        locations.some(other=>other.id!==d.id&&isWithin(p,other.point,8))||
        scenes.some(other=>[other.preview,other.camera].some(q=>isWithin(p,q,8)))))return null;
      scenes.push(scene);
    }
    return Object.freeze({locations,scenes:Object.freeze(scenes)});
  }catch(_){return null;}
}
function options(env,config){return resolveProfile(env,config)?.locations??null;}
module.exports={options,resolveProfile};
