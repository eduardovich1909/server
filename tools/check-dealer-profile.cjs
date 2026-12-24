'use strict';
// Read-only config preflight for an isolated acceptance copy. Never connects,
// starts the game, modifies environment, reads player data or prints inputs.
const fs=require('fs');
const {testConfig}=require('../packages/rp/characters/domain');
const {resolveProfile}=require('../packages/rp/vehicles/dealer-profile');
const {normalizeLocations}=require('../packages/rp/vehicles/dealer-session');
const flags=require('../packages/rp/gameplay-flags.json');
const required=['REGAL_AUTH_ENABLED','REGAL_DEALER_ENABLED'];
const booleanFlags=[...Object.keys(flags),...required,'REGAL_INVENTORY_ENABLED','REGAL_INVENTORY_MOVE_ENABLED','REGAL_APPEARANCE_ENABLED','REGAL_QA_DIAGNOSTICS_ENABLED'];
function inspect(env,config){
 const issues=[],add=code=>{if(!issues.includes(code))issues.push(code);};
 const mode=env.REGAL_DEALER_SCENES===undefined?'cash-only':'scene';
 try{
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1||config.port>65534)throw Error();
 }catch(_){add('closed-config');}
 if(env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1'||env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS)add('qa-disabled');
 if(env.REGAL_COURIER_ENABLED!=='0')add('trial-disabled');
 if(env.REGAL_WELCOME_SUPPLY_ENABLED!=='0')add('welcome-disabled');
 for(const flag of required)if(env[flag]!=='1')add('flag:'+flag);
 for(const flag of new Set(booleanFlags))if(env[flag]!==undefined&&!['0','1'].includes(env[flag]))add('flag-value:'+flag);
 if((env.REGAL_DELIVERY_ORDERS_ENABLED==='1'||env.REGAL_DELIVERY_TRANSPORT_ENABLED==='1'||env.REGAL_SHARED_ACTIVITIES_ENABLED==='1')&&env.REGAL_INVENTORY_ENABLED!=='1')add('inventory-required');
 try{
  const raw=env.REGAL_DEALER_LOCATIONS;
  if(typeof raw!=='string'||raw.length===0||raw.length>16384||!normalizeLocations(JSON.parse(raw)))throw Error();
 }catch(_){add('dealer-locations');}
 // Use exactly the same geometry, reservation and neighbouring subsystem
 // parsers as server boot. Actual adapter installation is a separate check.
 const profile=resolveProfile(env,config);
 if(!profile)add('dealer-profile');
 const configReady=issues.length===0;
 return {configReady,sceneProfileReady:configReady&&mode==='scene'&&profile.scenes.length>0,nativeAccepted:false,mode,issues};
}
function main(args,env=process.env){
 let result;
 try{
  if(args.length!==1)throw Error();
  const stat=fs.statSync(args[0]);if(!stat.isFile()||stat.size>65536)throw Error();
  result=inspect(env,JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,'')));
 }catch(_){result={configReady:false,sceneProfileReady:false,nativeAccepted:false,mode:'unknown',issues:['config-file']};}
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
 return result.configReady?0:1;
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={inspect};
