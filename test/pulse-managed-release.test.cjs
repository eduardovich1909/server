'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pulse-release-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const project=path.join(tmp,'repo'),releaseRoot=path.join(tmp,'releases'),template=path.join(tmp,'template');for(const p of [project,releaseRoot,template])fs.mkdirSync(p);
 const git=(...a)=>execFileSync('git',['-C',project,...a],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 git('init','-q');git('config','user.name','fixture');git('config','user.email','test@example.invalid');git('config','core.autocrlf','false');git('remote','add','origin','https://github.com/eduardovich1909/server.git');
 fs.mkdirSync(path.join(project,'packages/rp'),{recursive:true});fs.mkdirSync(path.join(project,'client_packages'));
 fs.writeFileSync(path.join(project,'packages/rp/index.js'),'server\n');fs.writeFileSync(path.join(project,'client_packages/index.js'),'client\n');
 fs.writeFileSync(path.join(project,'conf.example.json'),JSON.stringify({bind:'127.0.0.1',announce:false,port:22005,'enable-nodejs':true}));
 const pkg={name:'fixture',version:'1.0.0',dependencies:{pg:'8.16.3'}},lock={name:'fixture',version:'1.0.0',lockfileVersion:3,packages:{'':pkg,'node_modules/pg':{version:'8.16.3',resolved:'https://registry.npmjs.org/pg/-/pg-8.16.3.tgz',integrity:'sha512-'+Buffer.alloc(64,1).toString('base64')}}};
 fs.writeFileSync(path.join(project,'package.json'),JSON.stringify(pkg));fs.writeFileSync(path.join(project,'package-lock.json'),JSON.stringify(lock));
 git('add','.');git('commit','-qm','first');const previous=git('rev-parse','HEAD');
 fs.appendFileSync(path.join(project,'client_packages/index.js'),'second\n');git('commit','-qam','client');const sha=git('rev-parse','HEAD');git('update-ref','refs/remotes/origin/main',sha);
 const exe=process.platform==='win32'?'ragemp-server.exe':'ragemp-server';fs.writeFileSync(path.join(template,exe),'fixture executable',{mode:0o700});fs.writeFileSync(path.join(template,'library.bin'),'fixture library');
 const manifest=[{path:exe,sha256:hash('fixture executable')},{path:'library.bin',sha256:hash('fixture library')}],commands=[];
 function runner(command,args,options){commands.push({command,args,cwd:options.cwd,env:options.env});if(command==='git'&&args.includes('fetch'))return '';if(args.includes('ci')){const d=path.join(options.cwd,'node_modules/pg');fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,'package.json'),JSON.stringify({name:'pg',version:'8.16.3',main:'index.js'}));fs.writeFileSync(path.join(d,'index.js'),'module.exports={}');return '';}return execFileSync(command,args,{...options,env:Object.fromEntries(Object.entries(options.env).filter(([,v])=>v!=='synthetic-do-not-forward'))});}
 const api=()=>require('../tools/pulse-managed-release.cjs');
 return {api,project,releaseRoot,template,manifest,sha,previous,git,commands,options:{project,releaseRoot,template,manifest,expectedSha:sha,runner}};
}
test('prepare real detached managed Git worktree, stage pinned binary and locked dependency fixture, verify exact descriptor',t=>{
 const f=fixture(t),{prepareManagedRelease,verifyManagedRelease}=f.api(),r=prepareManagedRelease(f.options);
 assert.equal(r.sha,f.sha);assert.equal(r.releaseId,f.sha);assert.equal(r.proof.commit,f.sha);assert.equal(verifyManagedRelease(r,{releaseRoot:f.releaseRoot,manifest:f.manifest,runner:f.options.runner}),true);
 assert.ok(f.commands.some(c=>c.args.includes('fetch')));assert.ok(f.commands.some(c=>c.args.includes('ci')&&c.args.includes('--ignore-scripts')&&c.cwd===r.runtime));
 assert.throws(()=>prepareManagedRelease(f.options),/exists|already/i);
 fs.writeFileSync(path.join(r.runtime,'node_modules/pg/index.js'),'tampered');assert.throws(()=>verifyManagedRelease(r,{releaseRoot:f.releaseRoot,manifest:f.manifest,runner:f.options.runner}),/digest/i);fs.writeFileSync(path.join(r.runtime,'node_modules/pg/index.js'),'module.exports={}');
 fs.writeFileSync(path.join(r.runtime,'library.bin'),'tampered');assert.throws(()=>verifyManagedRelease(r,{releaseRoot:f.releaseRoot,manifest:f.manifest,runner:f.options.runner}),/digest/i);
});
test('reject unsafe manifest, wrong origin, dirty checkout, digest mismatch and incompatible server diff',t=>{
 const f=fixture(t),{prepareManagedRelease,rollbackCompatibility}=f.api();
 for(const p of ['../outside','packages/rp/index.js','client_packages/a','.env','conf.json','node_modules/x','.git/config','private/token'])assert.throws(()=>prepareManagedRelease({...f.options,manifest:[...f.manifest,{path:p,sha256:hash('x')}]}),/manifest|path/i);
 fs.writeFileSync(path.join(f.template,'library.bin'),'tampered');assert.throws(()=>prepareManagedRelease(f.options),/digest/i);fs.writeFileSync(path.join(f.template,'library.bin'),'fixture library');
 f.git('remote','set-url','origin','https://example.invalid/server');assert.throws(()=>prepareManagedRelease(f.options),/origin/i);f.git('remote','set-url','origin','https://github.com/eduardovich1909/server.git');
 fs.writeFileSync(path.join(f.project,'dirty'),'x');assert.throws(()=>prepareManagedRelease(f.options),/clean/i);fs.unlinkSync(path.join(f.project,'dirty'));
 assert.deepEqual(rollbackCompatibility(f.project,f.previous,f.sha),{previousSha:f.previous,targetSha:f.sha,compatible:true});
 fs.appendFileSync(path.join(f.project,'packages/rp/index.js'),'server changed');f.git('commit','-qam','server');const next=f.git('rev-parse','HEAD');
 assert.equal(rollbackCompatibility(f.project,f.sha,next).compatible,false);
 assert.equal(rollbackCompatibility(f.project,f.sha,next,{previousSha:f.sha,targetSha:next,compatible:true}).compatible,true);
});
test('execution copies are exact unique boot directories, never mutate or reuse immutable release or prior live runtime',t=>{
 const f=fixture(t),{prepareManagedRelease,prepareExecutionCopy,verifyManagedRelease,verifyExecutionCopy}=f.api(),r=prepareManagedRelease(f.options);
 const runRoot=path.join(path.dirname(f.releaseRoot),'runs');fs.mkdirSync(runRoot);
 const opts={releaseRoot:f.releaseRoot,manifest:f.manifest,runRoot,runner:f.options.runner};
 const a=prepareExecutionCopy(r,{...opts,bootId:'first-boot'});assert.equal(a.sha,f.sha);assert.notEqual(a.runtime,r.runtime);assert.equal(verifyExecutionCopy(r,a,opts),true);
 fs.writeFileSync(path.join(a.runtime,'library.bin'),'changed on live copy');fs.writeFileSync(path.join(a.runtime,'server.log'),'live-only');
 assert.equal(verifyManagedRelease(r,opts),true);assert.throws(()=>verifyExecutionCopy(r,a,opts),/digest/i);assert.throws(()=>prepareExecutionCopy(r,{...opts,bootId:'first-boot'}),/exists/i);
 const b=prepareExecutionCopy(r,{...opts,bootId:'rollback-boot'});assert.equal(fs.readFileSync(path.join(b.runtime,'library.bin'),'utf8'),'fixture library');assert.equal(fs.existsSync(path.join(b.runtime,'server.log')),false);
 assert.throws(()=>prepareExecutionCopy(r,{...opts,bootId:'../escape'}),/boot/i);assert.throws(()=>prepareExecutionCopy(r,{...opts,runRoot:f.releaseRoot,bootId:'inside'}),/separate/i);
});

test('managed subprocesses receive only necessary OS environment, never service or tool credentials',t=>{
 const f=fixture(t),{prepareManagedRelease}=f.api();
 const keys=['REGAL_TEST_DATABASE_URL','REGAL_QA_DATABASE_URL','REGAL_MONITOR_TOKEN','GH_TOKEN','GITHUB_TOKEN','NPM_TOKEN','NODE_AUTH_TOKEN','OPENAI_API_KEY','NPM_CONFIG_USERCONFIG','GIT_CONFIG_GLOBAL','NODE_OPTIONS','NODE_PATH','LD_PRELOAD','UNRELATED_SECRET'];
 const old=new Map(keys.map(k=>[k,process.env[k]]));t.after(()=>{for(const [k,v] of old){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 for(const k of keys)process.env[k]='synthetic-do-not-forward';
 // These sentinels are passed to the injected runner only if the production
 // environment boundary is broken. Runner never actually receives them in green.
 prepareManagedRelease(f.options);
 for(const call of f.commands){for(const k of keys)assert.equal(Object.prototype.hasOwnProperty.call(call.env,k),false,k);
  assert.ok(Object.keys(call.env).some(k=>k.toUpperCase()==='PATH'));assert.equal(call.env.GIT_TERMINAL_PROMPT,'0');
 }
});
