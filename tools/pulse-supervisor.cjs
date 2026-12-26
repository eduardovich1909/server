'use strict';
// Opt-in supervisor for an authorized, private, dedicated Linux RAGE runtime.
// This entry point never attaches to or kills an existing foreign process.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),dgram=require('node:dgram'),{spawn}=require('node:child_process');
const {readMainSha,verifyReleaseCandidate}=require('./pulse-release-candidate.cjs');
const {readMonitorStatus,requestGuardedStop}=require('./pulse-monitor-client.cjs');
const {createManagedAdapter,createAttemptJournal}=require('./pulse-managed-supervisor.cjs');
const {createUpdateController}=require('./pulse-update-controller.cjs');
const {prepareManagedRelease,verifyManagedRelease,prepareExecutionCopy,verifyExecutionCopy,rollbackCompatibility}=require('./pulse-managed-release.cjs');
const {createBuildProof}=require('./qa-build-proof.cjs');
const SHA=/^[a-f0-9]{40}$/,TOKEN=/^[a-f0-9]{64}$/;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function directory(p){if(typeof p!=='string'||!path.isAbsolute(p))throw Error('Explicit directory required');const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Unsafe directory');return fs.realpathSync(p);}
const inside=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
function parseConfig(v){
 const keys=['version','project','releaseRoot','template','runRoot','journalRoot','initialSha','manifest','pollMs','reviewedRollback','nativeAdmissionProof'];
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k))||v.version!==1||typeof v.initialSha!=='string'||!SHA.test(v.initialSha)||!Array.isArray(v.manifest)||!v.manifest.length||v.pollMs!==undefined&&(!Number.isInteger(v.pollMs)||v.pollMs<60000||v.pollMs>600000)||!Array.isArray(v.reviewedRollback)||v.reviewedRollback.length>100)throw Error('Invalid managed configuration');
 // A native pre-resource admission fence is deliberately not considered
 // proven by browser/fixture tests or mere operator consent. Pin actual
 // observed runtime/template and monitor source evidence before auto-stop.
 const proof=v.nativeAdmissionProof,hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const manifest=v.manifest.map(e=>({path:e?.path,sha256:e?.sha256})).sort((a,b)=>String(a.path)<String(b.path)?-1:String(a.path)>String(b.path)?1:0);
 if(manifest.some(e=>typeof e.path!=='string'||!hex(e.sha256)))throw Error('Invalid template evidence');
 const manifestSha=crypto.createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
 const binary=manifest.find(e=>e.path==='ragemp-server');
 if(!proof||Object.keys(proof).sort().join(',')!=='binarySha256,bootSha256,manifestSha256,monitorSha256,observedAt,scenario,source,verified'||proof.verified!==true||proof.source!=='rage-native'||proof.scenario!=='incoming-connection-exclusion'||!hex(proof.binarySha256)||proof.binarySha256!==binary?.sha256||proof.manifestSha256!==manifestSha||!hex(proof.monitorSha256)||!hex(proof.bootSha256)||!Number.isSafeInteger(proof.observedAt)||proof.observedAt<0||proof.observedAt>Date.now())throw Error('Native admission proof required');
 const dirs=Object.fromEntries(['project','releaseRoot','template','runRoot','journalRoot'].map(k=>[k,directory(v[k])]));const a=Object.values(dirs);for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)if(inside(a[i],a[j])||inside(a[j],a[i]))throw Error('Separate managed directories required');
 for(const r of v.reviewedRollback)if(!r||Object.keys(r).sort().join(',')!=='compatible,previousSha,targetSha'||r.compatible!==true||!SHA.test(r.previousSha)||!SHA.test(r.targetSha)||r.previousSha===r.targetSha)throw Error('Invalid reviewed rollback proof');
 return Object.freeze({...v,...dirs,pollMs:v.pollMs??300000});
}
function acquireLock(root){root=directory(root);const file=path.join(root,'supervisor.lock'),id=crypto.randomBytes(16).toString('hex');const sync=()=>{const d=fs.openSync(root,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}};const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,id);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}sync();return ()=>{try{const st=fs.lstatSync(file);if(st.isFile()&&st.size===id.length&&fs.readFileSync(file,'utf8')===id){fs.unlinkSync(file);sync();}}catch(_){};};}
function createVerifier({readMain=readMainSha,verifyRelease=verifyReleaseCandidate,now=Date.now}={}){let cache;return async()=>{try{const ref=await readMain();if(ref?.ok!==true||!SHA.test(ref.sha))return null;const t=now();if(cache?.sha===ref.sha&&Number.isSafeInteger(t)&&Number.isSafeInteger(cache.observedAt)&&t>=cache.observedAt&&t-cache.observedAt<=60000)return cache;const v=await verifyRelease({expectedSha:ref.sha});if(v?.ok!==true||v.proof?.sha!==ref.sha||v.proof.main!==true||v.proof.requiredChecks!=='success'||v.proof.postMerge!=='success'||!Number.isSafeInteger(v.proof.observedAt))return null;cache=v.proof;return cache;}catch(_){return null;}};}
async function portsFree(){const sockets=[];try{for(const port of [22005,22006,22007]){const server=net.createServer();sockets.push(server);await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'127.0.0.1',port,exclusive:true},resolve);});}const udp=dgram.createSocket('udp4');sockets.push(udp);await new Promise((resolve,reject)=>{udp.once('error',reject);udp.bind({address:'127.0.0.1',port:22005,exclusive:true},resolve);});return true;}catch(_){return false;}finally{await Promise.all(sockets.map(s=>new Promise(r=>{try{s.close(()=>r());}catch(_){r();}})));}}
function resourceReady(){return new Promise(resolve=>{let settled=false;const s=net.createConnection({host:'127.0.0.1',port:22006});const done=v=>{if(settled)return;settled=true;s.destroy();resolve(v);};s.once('connect',()=>done(true));s.once('error',()=>done(false));s.setTimeout(1000,()=>done(false));});}
async function dbHealth(){let db;try{db=require('../packages/rp/characters/database').connect(process.env.REGAL_TEST_DATABASE_URL,{bind:'127.0.0.1',announce:false,port:22005});return await db.health()===true;}catch(_){return false;}finally{try{if(db)await db.close();}catch(_){}}}
function releasesFor(c){const settings={releaseRoot:c.releaseRoot,manifest:c.manifest};return {
 async prepare(sha){try{if(!SHA.test(sha))return null;const p=path.join(c.releaseRoot,sha);if(fs.existsSync(p)){const source=directory(path.join(p,'source')),runtime=directory(path.join(p,'runtime')),r={sha,releaseId:sha,source,runtime,proof:createBuildProof(source,sha)};return verifyManagedRelease(r,settings)?r:null;}return prepareManagedRelease({project:c.project,expectedSha:sha,releaseRoot:c.releaseRoot,template:c.template,manifest:c.manifest});}catch(_){return null;}},
 async verify(r){try{return verifyManagedRelease(r,settings)===true&&crypto.createHash('sha256').update(fs.readFileSync(path.join(r.source,'packages/rp/monitoring/status.js'))).digest('hex')===c.nativeAdmissionProof.monitorSha256&&crypto.createHash('sha256').update(fs.readFileSync(path.join(r.source,'packages/rp/index.js'))).digest('hex')===c.nativeAdmissionProof.bootSha256;}catch(_){return false;}},
 async compatibility(a,b){const explicit=c.reviewedRollback.find(x=>x.previousSha===a.sha&&x.targetSha===b.sha);return rollbackCompatibility(c.project,a.sha,b.sha,explicit).compatible===true;}
};}
async function startManaged(c){
 if(process.platform!=='linux'||process.env.REGAL_PULSE_MANAGED!=='1'||!TOKEN.test(process.env.REGAL_MONITOR_TOKEN||''))throw Error('Managed Linux mode with private operator token required');
 const token=process.env.REGAL_MONITOR_TOKEN;
 // Check actual DB configuration and service ports before reserving any run.
 require('../packages/rp/characters/domain').testConfig(process.env.REGAL_TEST_DATABASE_URL,{bind:'127.0.0.1',announce:false,port:22005});
 if(!await portsFree()||!await dbHealth())throw Error('Occupied ports or unavailable PostgreSQL');
 const unlock=acquireLock(c.journalRoot),journal=createAttemptJournal(c.journalRoot),releases=releasesFor(c),verifyTarget=createVerifier();let owned=false;
 const adapter=createManagedAdapter({token,env:process.env,releases,verifyTarget,monitor:readMonitorStatus,stop:requestGuardedStop,portsFree,resourceReady,dbHealth,journal,
   spawnOwned:async(r,env,bootId)=>{const settings={releaseRoot:c.releaseRoot,manifest:c.manifest,runRoot:c.runRoot};const execution=prepareExecutionCopy(r,{...settings,bootId});if(!verifyExecutionCopy(r,execution,settings)||!await portsFree())throw Error('Execution proof or ports unavailable');const child=spawn(path.join(execution.runtime,'ragemp-server'),[],{cwd:execution.runtime,env,shell:false,stdio:'inherit'});owned=true;return child;}});
 try{
  const target=await verifyTarget();if(!target||target.sha!==c.initialSha)throw Error('Initial main not verified');const release=await releases.prepare(c.initialSha);if(!release)throw Error('Initial release not prepared');const first=await adapter.startInitial(release);if(!first)throw Error('Initial launch unavailable');
  const ready=await adapter.waitForReady({...first,timeoutMs:90000});if(ready.kind!=='ready')throw Error('Initial runtime readiness not established');
  const controller=createUpdateController(adapter);let running=true;const halt=()=>{running=false;};process.once('SIGINT',halt);process.once('SIGTERM',halt);
  console.log('[REGAL Pulse] Управляемая проверенная сборка запущена; отдельная проверка в GTA ещё нужна.');
  try{while(running){const result=await controller.run();adapter.recordOutcome(result);console.log('[REGAL Pulse] '+result.status+' / '+result.reason);if(['blocked','restart-unknown','rollback-failed','rollback-deferred'].includes(result.status)){running=false;break;}await pause(c.pollMs);}}finally{process.off('SIGINT',halt);process.off('SIGTERM',halt);}
 }finally{
  // Do not stop a possibly occupied/unknown process on supervisor shutdown.
  // A remaining lock means owner/Pulse must reconcile the previous managed run.
  if(!owned||await portsFree())unlock();
 }
}
function readConfig(file){const st=fs.lstatSync(file);if(!st.isFile()||st.size>1024*1024)throw Error('Invalid managed private config');return parseConfig(JSON.parse(fs.readFileSync(file,'utf8')));}
if(require.main===module){const a=process.argv.slice(2);if(a.length===1&&a[0]==='--help')console.log('Использование: REGAL_PULSE_MANAGED=1 node tools/pulse-supervisor.cjs --config <закрытая конфигурация>');else if(a.length!==2||a[0]!=='--config'){console.error('[REGAL Pulse] Требуется явный закрытый профиль управления.');process.exitCode=2;}else Promise.resolve().then(()=>startManaged(readConfig(a[1]))).catch(()=>{console.error('[REGAL Pulse] Управление остановлено: проверьте разрешения, проверенный SHA, состояние портов и закрытую конфигурацию.');process.exitCode=1;});}
module.exports={parseConfig,createVerifier,acquireLock};
