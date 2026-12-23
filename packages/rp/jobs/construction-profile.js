'use strict';
// Closed server composition validation. No entity creation, DB or default coordinates.
const session=require('./construction-session');
const {isWithin}=require('../inventory/world-proximity');
const spawns=require('../characters/spawns');
const mixedFlags=['REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DELIVERY_TRANSPORT_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED'];
const at=(bay,key)=>({...bay[key],dimension:bay.dimension});
function options(env,config,shared=null){
  if(env?.REGAL_CONSTRUCTION_ENABLED!=='1'||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return null;
  const mixed=mixedFlags.some(k=>env[k]==='1');
  // The actual shared settings must be installed by boot. Revalidate the
  // configured topology here; never accept a partially enabled profile.
  if(mixed&&!shared||!mixed&&shared)return null;
  const common=mixed?require('../vehicles/shared-activities').options(env,config):null;
  if(mixed&&(!common||JSON.stringify(common)!==JSON.stringify(shared)))return null;
  const settings=session.options(env,config,mixed);
  if(!settings)return null;
  const work=[settings.office,settings.routes[0].pickup,...settings.routes.map(r=>r.site)];
  // Closed initial profession operates in the normal GTA world.
  if(work.some(p=>p.dimension!==0))return null;
  const interactions=spawns.publicPoints().map(p=>({...spawns.position(p.id),dimension:0})),vehicleAreas=[];
  if(common){
    const warehouse=require('./warehouse').options(env,config,common.office);
    if(!warehouse)return null;
    interactions.push(common.office,warehouse.pickup,...warehouse.routes.map(r=>r.dropoff),...warehouse.batches.flatMap(g=>g.routes.map(r=>r.dropoff)));
    for(const entry of [...common.service,...common.school]){
      interactions.push(at(entry.bay,'kiosk'));
      vehicleAreas.push(at(entry.bay,'slot'));
    }
    vehicleAreas.push(...common.school.flatMap(r=>r.points));
  }
  if(env.REGAL_GARAGE_ENABLED==='1'){
    const bay=require('../vehicles/session').options(env,config);
    if(!bay)return null;
    interactions.push(at(bay,'kiosk'));vehicleAreas.push(at(bay,'slot'));
  }
  if(work.some(p=>interactions.some(q=>isWithin(p,q,6))||vehicleAreas.some(q=>isWithin(p,q,10))))return null;
  return settings;
}
module.exports={options};
