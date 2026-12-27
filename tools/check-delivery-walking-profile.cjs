'use strict';
const fs=require('fs');
const {testConfig}=require('../packages/rp/characters/domain');
const spawns=require('../packages/rp/characters/spawns');
const directory=require('../packages/rp/jobs/directory');
const warehouse=require('../packages/rp/jobs/warehouse');
const {isWithin}=require('../packages/rp/inventory/world-proximity');
const required=['AUTH','INVENTORY','INVENTORY_MOVE','DELIVERY_OFFICE','DELIVERY_ORDERS'];
const disabled=['DELIVERY_TRANSPORT','DELIVERY_CITY','DELIVERY_FRAGILE','DELIVERY_BATCH','DELIVERY_PRICING','DELIVERY_RECIPIENT_NPC','DELIVERY_EMBEDDED_MAP','DELIVERY_ROAD_LAYER','DELIVERY_UNIFORM','DRIVING_SCHOOL','DRIVING_SCHOOL_NPC','SHARED_ACTIVITIES','CONSTRUCTION','CONSTRUCTION_UNIFORM','CONSTRUCTION_MATERIAL','GARAGE','DEALER','WALKING_CONSTRUCTION'];
const name=k=>'REGAL_'+k+'_ENABLED';
const result=issues=>({configReady:issues.length===0,nativeAccepted:false,activationAllowed:false,mode:'walking',issues});
function inspect(env,config){
 const issues=[],add=k=>{if(!issues.includes(k))issues.push(k);};
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1024||config.port>65534||[22004,22005,22006,22007,22104,22105,22106,22107,22204,22206,22207].includes(config.port))throw Error();}catch(_){add('closed-config');}
 if(env.REGAL_QA_DATABASE_URL||Object.keys(env).some(k=>k.startsWith('REGAL_QA_')&&k.endsWith('_ENABLED')&&env[k]!=='0'&&env[k]!==undefined))add('qa-disabled');
 if(env.REGAL_COURIER_ENABLED!=='0')add('trial-disabled');
 if(env.REGAL_WELCOME_SUPPLY_ENABLED!=='0')add('welcome-disabled');
 for(const k of required)if(env[name(k)]!=='1')add('flag:'+name(k));
 for(const k of disabled)if(env[name(k)]!==undefined&&env[name(k)]!=='0')add('flag:'+name(k));
 const office=directory.options(env,config),orders=office?warehouse.options(env,config,office):null;
 if(!office)add('office');if(!orders)add('warehouse');
 if(office&&orders){
  if(orders.routes.length!==1||orders.routes[0].type!=='documents'||orders.routes[0].scope!=='local')add('route-coverage');
  const points=[office,orders.pickup,...orders.routes.map(r=>r.dropoff)];
  if(points.some(p=>p.dimension!==0))add('world-dimension');
  const spawnPoints=spawns.publicPoints().map(p=>({...spawns.position(p.id),dimension:0}));
  if(points.some((p,i)=>points.slice(i+1).some(q=>isWithin(p,q,6))||spawnPoints.some(q=>isWithin(p,q,6))))add('interaction-overlap');
 }
 return result(issues);
}
function main(args,env=process.env){
 let r;try{if(args.length!==1)throw Error();const st=fs.statSync(args[0]);if(!st.isFile()||st.size>65536)throw Error();r=inspect(env,JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,'')));}catch(_){r=result(['config-file']);}
 process.stdout.write(JSON.stringify(r,null,2)+'\n');return r.configReady?0:1;
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={inspect};
