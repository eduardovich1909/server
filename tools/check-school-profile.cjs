'use strict';
// Standalone school operator preflight: reads one config file and pure
// production parsers only. No connection, actor, resource startup or writes.
const fs=require('fs');
const {testConfig}=require('../packages/rp/characters/domain');
const school=require('../packages/rp/driving-school/session');
const {isWithin}=require('../packages/rp/inventory/world-proximity');
const MANIFEST=require('../packages/rp/gameplay-flags.json');
const required=['REGAL_AUTH_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_DRIVING_SCHOOL_NPC_ENABLED'];
const competing=[...Object.keys(MANIFEST).filter(k=>/^REGAL_(?:DELIVERY_|CONSTRUCTION_|SHARED_ACTIVITIES_)/.test(k)),
 'REGAL_GARAGE_ENABLED','REGAL_DEALER_ENABLED','REGAL_FLEECA_READ_ENABLED','REGAL_MONITOR_ENABLED','REGAL_MONITOR_STOP_ENABLED'];
// Game and resource ports (game+1) must not collide with the reserved
// ordinary or isolated QA game/resource/monitoring addresses.
const reserved=new Set([22005,22006,22007,22105,22106,22107]);
const point=(bay,key)=>({...bay[key],dimension:bay.dimension});
const same=(a,b)=>a.dimension===b.dimension&&a.x===b.x&&a.y===b.y&&a.z===b.z;
const report=issues=>({configReady:issues.length===0,nativeAccepted:false,mode:'standalone',issues});
function inspect(env,config){
 const issues=[],add=code=>{if(!issues.includes(code))issues.push(code);};
 if(!env||typeof env!=='object')return report(['closed-config']);
 try{
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  if(config['enable-nodejs']!==true||!Number.isInteger(config.port)||config.port<1||config.port>65534||
    reserved.has(config.port)||reserved.has(config.port+1)||config.fqdn||config['fastdl-host'])throw Error();
 }catch(_){add('closed-config');}
 // No alias/case-variant can evade a mode check (Windows env is insensitive).
 if(Object.keys(env).some(k=>/^REGAL_QA_/i.test(k)&&env[k]!==undefined&&env[k]!==''))add('qa-disabled');
 if(Object.keys(env).some(k=>/^REGAL_/i.test(k)&&k!==k.toUpperCase()&&env[k]!==undefined&&env[k]!==''))add('flag-case');
 if(env.REGAL_COURIER_ENABLED!=='0')add('trial-disabled');
 if(env.REGAL_WELCOME_SUPPLY_ENABLED!=='0')add('welcome-disabled');
 for(const key of required)if(env[key]!=='1')add('flag:'+key);
 for(const key of competing)if(env[key]!==undefined&&env[key]!=='0')add('standalone:'+key);
 const routes=school.options(env,config);
 if(!routes){add('school-routes');return report(issues);}
 // Stricter standalone acceptance topology, not a new boot gate. Equal exact
 // instructor kiosks are supported; cross-route checkpoints and slots are
 // kept clear to make the two independent native acceptance runs observable.
 const [a,b]=routes;
 const ak=point(a.bay,'kiosk'),bk=point(b.bay,'kiosk'),as=point(a.bay,'slot'),bs=point(b.bay,'slot');
 if([ak,bk,as,bs,...a.points,...b.points].some(p=>p.dimension!==0))add('world-dimension');
 if(!same(ak,bk)&&isWithin(ak,bk,6))add('interaction-overlap');
 if(isWithin(as,bs,10)||[as,bs].some(s=>[ak,bk].some(k=>isWithin(s,k,7))))add('vehicle-overlap');
 for(const [r,otherSlot,other] of [[a,bs,b],[b,as,a]]){
  if(r.points.some(p=>isWithin(p,ak,6)||isWithin(p,bk,6)||isWithin(p,otherSlot,10)||
      other.points.some(q=>isWithin(p,q,10))))add('route-overlap');
 }
 return report(issues);
}
function main(args,env=process.env){
 let result;
 try{
  if(args.length!==2||args[0]!=='--standalone-school')throw Error();
  const info=fs.statSync(args[1]);if(!info.isFile()||info.size>65536)throw Error();
  result=inspect(env,JSON.parse(fs.readFileSync(args[1],'utf8').replace(/^\uFEFF/,'')));
 }catch(_){result=report(['config-file']);}
 process.stdout.write(JSON.stringify(result,null,2)+'\n');
 return result.configReady?0:1;
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={inspect};
