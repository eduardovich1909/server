'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'regal-proof-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const project=path.join(tmp,'src'),runtime=path.join(tmp,'stage');fs.mkdirSync(project);fs.mkdirSync(runtime);
 const git=(...args)=>execFileSync('git',['-C',project,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 git('init','-q');git('config','user.email','qa@example.invalid');git('config','user.name','QA fixture');git('config','core.autocrlf','false');
 fs.mkdirSync(path.join(project,'packages/rp'),{recursive:true});fs.mkdirSync(path.join(project,'client_packages'));
 fs.writeFileSync(path.join(project,'packages/rp/index.js'),'server\n');fs.writeFileSync(path.join(project,'client_packages/index.js'),'client\n');
 fs.writeFileSync(path.join(project,'.gitignore'),'node_modules/\n.env*\nconf.json\nignored-data/\n');
 git('add','.');git('commit','-qm','fixture');const sha=git('rev-parse','HEAD');
 fs.mkdirSync(path.join(runtime,'packages'));fs.cpSync(path.join(project,'packages/rp'),path.join(runtime,'packages/rp'),{recursive:true});fs.cpSync(path.join(project,'client_packages'),path.join(runtime,'client_packages'),{recursive:true});
 return {project,runtime,sha,git};
}
test('exact clean commit yields stable staged resource proof; excludes dependencies, secrets and runtime binary',t=>{
 const {project,runtime,sha}=fixture(t),{createBuildProof,verifyBuildProof}=require('../tools/qa-build-proof.cjs');
 const a=createBuildProof(project,sha);assert.deepEqual(a,{version:1,commit:sha,resourcesSha256:a.resourcesSha256,fileCount:2});assert.match(a.resourcesSha256,/^[0-9a-f]{64}$/);
 for(const root of [project,runtime]){fs.mkdirSync(path.join(root,'packages/rp/node_modules'));fs.writeFileSync(path.join(root,'packages/rp/node_modules/fixture'),'ignored');fs.writeFileSync(path.join(root,'client_packages/.env.local'),'not included');fs.writeFileSync(path.join(root,'conf.json'),'not included');}
 fs.writeFileSync(path.join(runtime,'ragemp-server.exe'),'not provenance');
 assert.deepEqual(createBuildProof(project,sha),a);assert.deepEqual(verifyBuildProof(project,runtime,a,sha),a);
 fs.writeFileSync(path.join(runtime,'client_packages/index.js'),'other\n');assert.throws(()=>verifyBuildProof(project,runtime,a,sha),/mismatch/i);
});
test('dirty, untracked, ignored staged candidate, hidden assume-unchanged byte drift, wrong SHA and malformed proof fail closed',t=>{
 const {project,runtime,sha,git}=fixture(t),{createBuildProof,verifyBuildProof}=require('../tools/qa-build-proof.cjs'),a=createBuildProof(project,sha);
 assert.throws(()=>createBuildProof(project,'a'.repeat(40)),/commit/i);
 fs.writeFileSync(path.join(project,'untracked'),'x');assert.throws(()=>createBuildProof(project,sha),/clean/i);fs.unlinkSync(path.join(project,'untracked'));
 fs.mkdirSync(path.join(project,'client_packages/ignored-data'));fs.writeFileSync(path.join(project,'client_packages/ignored-data/extra'),'x');assert.throws(()=>createBuildProof(project,sha),/tracked|mismatch/i);fs.rmSync(path.join(project,'client_packages/ignored-data'),{recursive:true});
 git('update-index','--assume-unchanged','client_packages/index.js');fs.writeFileSync(path.join(project,'client_packages/index.js'),'drift');assert.equal(git('status','--porcelain'),'');assert.throws(()=>createBuildProof(project,sha),/clean|mismatch/i);
 git('update-index','--no-assume-unchanged','client_packages/index.js');git('checkout','--','client_packages/index.js');
 git('config','core.autocrlf','true');fs.unlinkSync(path.join(project,'client_packages/index.js'));git('checkout','--','client_packages/index.js');assert.equal(fs.readFileSync(path.join(project,'client_packages/index.js'),'utf8'),'client\r\n');assert.equal(git('status','--porcelain'),'');assert.throws(()=>createBuildProof(project,sha),/mismatch/i);
 git('config','core.autocrlf','false');fs.writeFileSync(path.join(project,'client_packages/index.js'),'client\n');
 assert.throws(()=>verifyBuildProof(project,runtime,{...a,extra:true},sha),/proof/i);
 assert.throws(()=>verifyBuildProof(project,runtime,{...a,commit:'a'.repeat(40)},sha),/proof|commit/i);
});
test('missing, extra and symlink resources or package roots are rejected without reading outside the staged scope',t=>{
 const {project,runtime,sha}=fixture(t),{createBuildProof,verifyBuildProof}=require('../tools/qa-build-proof.cjs'),a=createBuildProof(project,sha);
 const file=path.join(runtime,'client_packages/index.js');fs.unlinkSync(file);assert.throws(()=>verifyBuildProof(project,runtime,a,sha),/missing|mismatch/i);
 fs.writeFileSync(file,'client\n');fs.writeFileSync(path.join(runtime,'client_packages/extra'),'x');assert.throws(()=>verifyBuildProof(project,runtime,a,sha),/mismatch|tracked/i);fs.unlinkSync(path.join(runtime,'client_packages/extra'));
 if(process.platform==='win32')return;
 fs.unlinkSync(file);fs.symlinkSync(path.join(project,'client_packages/index.js'),file);assert.throws(()=>verifyBuildProof(project,runtime,a,sha),/symlink/i);fs.unlinkSync(file);fs.writeFileSync(file,'client\n');
 fs.renameSync(path.join(runtime,'packages'),path.join(runtime,'outside'));fs.symlinkSync(path.join(runtime,'outside'),path.join(runtime,'packages'),'dir');assert.throws(()=>verifyBuildProof(project,runtime,a,sha),/symlink/i);
});
test('proof Git environment permits only explicit OS essentials, not arbitrary environment or locale-shaped secret',()=>{
 const {minimalOsEnv}=require('../tools/qa-build-proof.cjs');
 const essentials={PATH:'/fixture',HOME:'/fixture/home',TEMP:'/fixture/tmp',LANG:'C',LC_ALL:'C',USERPROFILE:'C:\\fixture',SYSTEMROOT:'C:\\Windows',COMSPEC:'cmd.exe'};
 assert.deepEqual(minimalOsEnv({...essentials,REGAL_TEST_DATABASE_URL:'synthetic',REGAL_MONITOR_TOKEN:'synthetic',GH_TOKEN:'synthetic',NODE_OPTIONS:'synthetic',LD_PRELOAD:'synthetic',LC_SECRET:'synthetic',GIT_CONFIG_GLOBAL:'synthetic',NPM_TOKEN:'synthetic'}),essentials);
});
