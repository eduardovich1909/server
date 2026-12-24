'use strict';
// Read-only acceptance check. No launcher, native entity, DB connection,
// migration, environment mutation, credential output or QA service.
const fs=require('fs');
const {testConfig}=require('../packages/rp/characters/domain');
const domain=require('../packages/rp/jobs/construction');
const session=require('../packages/rp/jobs/construction-session');
const profile=require('../packages/rp/jobs/construction-profile');
const shared=require('../packages/rp/vehicles/shared-activities');
const delivery=require('./check-delivery-profile.cjs');
const required=['AUTH','CONSTRUCTION','CONSTRUCTION_UNIFORM','CONSTRUCTION_MATERIAL'].map(k=>'REGAL_'+k+'_ENABLED');
const mixedFlags=Object.keys(require('../packages/rp/gameplay-flags.json')).filter(k=>/^REGAL_(DELIVERY_|DRIVING_SCHOOL_|SHARED_ACTIVITIES_)/.test(k));
const booleanFlags=[...required,...mixedFlags,'REGAL_GARAGE_ENABLED','REGAL_COURIER_ENABLED','REGAL_WELCOME_SUPPLY_ENABLED','REGAL_QA_DIAGNOSTICS_ENABLED'];
function inspect(env,config){
 const issues=[];
 const add=code=>{if(!issues.includes(code))issues.push(code);};
 const mixed=mixedFlags.some(k=>env[k]==='1'),mode=mixed?'mixed':'standalone';
 try{testConfig(env.REGAL_TEST_DATABASE_URL,config);if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1||config.port>65534)throw Error();}catch(_){add('closed-config');}
 if(env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS)add('qa-disabled');
 if(env.REGAL_COURIER_ENABLED!=='0')add('trial-disabled');
 if(env.REGAL_WELCOME_SUPPLY_ENABLED!=='0')add('welcome-disabled');
 for(const flag of required)if(env[flag]!=='1')add('flag:'+flag);
 for(const flag of booleanFlags)if(env[flag]!==undefined&&env[flag]!=='0'&&env[flag]!=='1')add('flag-value:'+flag);
 let common=null;
 if(mixed){
  // Full combined acceptance, not merely a bootable partial delivery
  // profile. Reuse its flags, route coverage, topology and optional map check.
  for(const code of delivery.inspect(env,config).issues)add('delivery:'+code);
  common=shared.options(env,config);
 }
 const base=domain.options(env,config);
 if(!base)add('construction-routes');
 else{
  // Use the same native option parsers (including JSON bounds) as boot.
  // Independently identify cosmetic configuration failures; never enable
  // or disable actual gameplay flags, only validate copies of the input.
  if(env.REGAL_CONSTRUCTION_UNIFORM_ENABLED==='1'&&!session.options({...env,REGAL_CONSTRUCTION_MATERIAL_ENABLED:'0'},config,mixed)?.uniform)add('uniform-kit');
  if(env.REGAL_CONSTRUCTION_MATERIAL_ENABLED==='1'&&!session.options({...env,REGAL_CONSTRUCTION_UNIFORM_ENABLED:'0'},config,mixed)?.material)add('material-models');
 }
 const configured=profile.options(env,config,common);
 if(!configured)add('construction-profile');
 else if(!configured.uniform||!configured.material)add('cosmetics-incomplete');
 return {configReady:issues.length===0,nativeAccepted:false,mode,issues};
}
function main(args,env=process.env){
 let result;
 try{
  if(args.length!==1)throw Error();
  const stat=fs.statSync(args[0]);if(!stat.isFile()||stat.size>65536)throw Error();
  const config=JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,''));
  result=inspect(env,config);
 }catch(_){result={configReady:false,nativeAccepted:false,mode:'unknown',issues:['config-file']};}
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
 return result.configReady?0:1;
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={inspect};
