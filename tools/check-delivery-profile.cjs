'use strict';
// Read-only configuration check. No launcher, native entity, DB connection,
// migration, environment mutation, credential output or QA service.
const fs=require('fs');
const {testConfig}=require('../packages/rp/characters/domain');
const directory=require('../packages/rp/jobs/directory');
const warehouse=require('../packages/rp/jobs/warehouse');
const shared=require('../packages/rp/vehicles/shared-activities');
const uniform=require('../packages/rp/jobs/uniform');
const {rankOptions}=require('../packages/rp/jobs/progression');
const road=require('../packages/rp/jobs/road-layer');
const G=require('../client_packages/regal/map/geometry');
const required=['AUTH','INVENTORY','INVENTORY_MOVE','DELIVERY_OFFICE','DELIVERY_ORDERS','DELIVERY_TRANSPORT','DELIVERY_CITY','DELIVERY_FRAGILE','DELIVERY_BATCH','DELIVERY_PRICING','DELIVERY_RECIPIENT_NPC','DELIVERY_EMBEDDED_MAP','DELIVERY_UNIFORM','DRIVING_SCHOOL','DRIVING_SCHOOL_NPC','SHARED_ACTIVITIES'].map(k=>'REGAL_'+k+'_ENABLED');
const at=(bay,key)=>({...bay[key],dimension:bay.dimension});
const same=(a,b)=>a.dimension===b.dimension&&a.x===b.x&&a.y===b.y&&a.z===b.z;
const close=(a,b,n)=>a.dimension===b.dimension&&Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=n;
function unique(values){return values.filter((p,i)=>values.findIndex(q=>same(q,p))===i);}
function inspect(env,config){
 const issues=[];
 const add=code=>{if(!issues.includes(code))issues.push(code);};
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1||config.port>65534)throw Error();}catch(_){add('closed-config');}
 if(env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')add('qa-disabled');
 if(env.REGAL_COURIER_ENABLED!=='0')add('trial-disabled');
 if(env.REGAL_WELCOME_SUPPLY_ENABLED==='1')add('welcome-disabled');
 for(const flag of required)if(env[flag]!=='1')add('flag:'+flag);
 const office=directory.options(env,config),orders=office?warehouse.options(env,config,office):null,combined=shared.options(env,config);
 if(!rankOptions(env))add('rank-thresholds');
 if(!office)add('office');
 if(!orders)add('warehouse');
 if(!combined)add('shared-activities');
 if(!uniform.options(env))add('uniform');
 let points=[];
 if(orders){
  if(!['documents','food','parcel','fragile'].every(type=>orders.routes.some(r=>r.type===type))||!orders.routes.some(r=>r.scope==='city'))add('route-coverage');
  if(![3,5].every(n=>orders.batches.some(g=>g.routes.length===n)))add('batch-coverage');
  points=unique([office,orders.pickup,...orders.routes.map(r=>r.dropoff),...orders.batches.flatMap(g=>g.routes.map(r=>r.dropoff))]);
  if(combined){
   const kiosks=unique(combined.school.map(r=>at(r.bay,'kiosk')));
   // Exact school A/B kiosk sharing is supported. Distinct actions must not
   // compete for the same E, and service bays must have unobstructed space.
   if(kiosks.some((p,i)=>kiosks.slice(i+1).some(q=>close(p,q,6)))||kiosks.some(p=>points.some(q=>close(p,q,6))))add('interaction-overlap');
   const slots=[...combined.service,...combined.school].map(r=>at(r.bay,'slot'));
   if(slots.some(p=>[...points,...kiosks].some(q=>close(p,q,6))))add('vehicle-overlap');
   points=[...points,...kiosks,...slots,...combined.school.flatMap(r=>r.points)];
  }
  if(points.some(p=>p.dimension!==0))add('world-dimension');
 }
 let roadLayer='not-configured';
 if(env.REGAL_DELIVERY_ROAD_LAYER_ENABLED==='1'){
  const layer=road.options(env);
  roadLayer=layer&&points.length&&G.roadLayer(layer,points)?'configured':'invalid';
  if(roadLayer==='invalid')add('road-layer');
 }else if(env.REGAL_DELIVERY_ROAD_LAYER_ENABLED&&env.REGAL_DELIVERY_ROAD_LAYER_ENABLED!=='0'){roadLayer='invalid';add('road-layer');}
 return {configReady:issues.length===0,nativeAccepted:false,roadLayer,issues};
}
function main(args,env=process.env){
 let result;
 try{
  if(args.length!==1)throw Error();
  const stat=fs.statSync(args[0]);if(!stat.isFile()||stat.size>65536)throw Error();
  const config=JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,''));
  result=inspect(env,config);
 }catch(_){result={configReady:false,nativeAccepted:false,roadLayer:'not-checked',issues:['config-file']};}
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
 return result.configReady?0:1;
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={inspect};
