'use strict';
// Explicit isolated ordinary profile, no school/fleet, no implicit fallback.
const {testConfig}=require('../characters/domain');
const {isWithin}=require('../inventory/world-proximity');
const spawns=require('../characters/spawns');
const needed=['AUTH','INVENTORY','INVENTORY_MOVE','DELIVERY_OFFICE','DELIVERY_ORDERS','CONSTRUCTION','WALKING_CONSTRUCTION'];
const forbidden=['DELIVERY_TRANSPORT','DELIVERY_CITY','DELIVERY_FRAGILE','DELIVERY_BATCH','DELIVERY_PRICING','DELIVERY_RECIPIENT_NPC','DELIVERY_EMBEDDED_MAP','DELIVERY_ROAD_LAYER','DELIVERY_UNIFORM','DRIVING_SCHOOL','DRIVING_SCHOOL_NPC','SHARED_ACTIVITIES','DEALER'];
function deliveryOptions(env,config){
 try{
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1024||config.port>65534||[22004,22005,22006,22007,22104,22105,22106,22107,22204,22206,22207].includes(config.port))return null;
  if(env.REGAL_QA_DATABASE_URL||Object.keys(env).some(k=>k.startsWith('REGAL_QA_')&&k.endsWith('_ENABLED')&&env[k]!=='0')||env.REGAL_COURIER_ENABLED!=='0'||env.REGAL_WELCOME_SUPPLY_ENABLED!=='0')return null;
  if(needed.some(k=>env['REGAL_'+k+'_ENABLED']!=='1')||forbidden.some(k=>![undefined,'0'].includes(env['REGAL_'+k+'_ENABLED'])))return null;
  if(['GARAGE','CONSTRUCTION_UNIFORM','CONSTRUCTION_MATERIAL'].some(k=>![undefined,'0','1'].includes(env['REGAL_'+k+'_ENABLED'])))return null;
  const office=require('./directory').options(env,config),warehouse=require('./warehouse').options(env,config,office);
  if(!office||!warehouse||warehouse.routes.length!==1||warehouse.routes[0].type!=='documents'||warehouse.routes[0].scope!=='local')return null;
  const points=[office,warehouse.pickup,warehouse.routes[0].dropoff];
  const garage=env.REGAL_GARAGE_ENABLED==='1'?require('../vehicles/session').options(env,config):null;
  if(env.REGAL_GARAGE_ENABLED==='1'&&!garage)return null;
  return {office,warehouse,garage,points};
 }catch(_){return null;}
}
function options(env,config){
 const delivery=deliveryOptions(env,config);if(!delivery)return null;
 const construction=require('./construction-session').options(env,config,'walking-construction');
 if(!construction)return null;
 const points=[...delivery.points,construction.office,construction.routes[0].pickup,...construction.routes.map(r=>r.site)];
 const garage=delivery.garage,at=k=>({...garage[k],dimension:garage.dimension});
 if(garage)points.push(at('kiosk'));
 const spawnPoints=spawns.publicPoints().map(p=>({...spawns.position(p.id),dimension:0}));
 if(points.some((p,i)=>p.dimension!==0||points.slice(i+1).some(q=>isWithin(p,q,6))||spawnPoints.some(q=>isWithin(p,q,6))))return null;
 if(garage&&(garage.dimension!==0||points.some(p=>p!==points[points.length-1]&&isWithin(p,at('slot'),10))||spawnPoints.some(p=>isWithin(p,at('slot'),10))))return null;
 return Object.freeze({office:delivery.office,warehouse:delivery.warehouse,construction,garage});
}
module.exports={options,deliveryOptions};
