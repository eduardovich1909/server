'use strict';
// Explicit operator-supplied official installed template; pinned files only.
// Never starts or stops a process, deletes a release, restores DB, or pushes.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {createBuildProof,verifyBuildProof,minimalOsEnv}=require('./qa-build-proof.cjs'),{stageRuntime}=require('./stage-runtime.cjs');
const ORIGINS=new Set(['https://github.com/eduardovich1909/server','https://github.com/eduardovich1909/server.git']);
const sha=s=>typeof s==='string'&&s.length===40&&/^[a-f0-9]{40}$/.test(s);
const hash=s=>typeof s==='string'&&s.length===64&&/^[a-f0-9]{64}$/.test(s);
const binary=()=>process.platform==='win32'?'ragemp-server.exe':'ragemp-server';
const fail=m=>{throw Error(m);};
const exists=p=>{try{fs.lstatSync(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
function dir(p){const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink())fail('Unsafe directory');return fs.realpathSync(p);}
const inside=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};
const separate=(a,b)=>!inside(a,b)&&!inside(b,a);
function safeEnv(){
 return {...minimalOsEnv(),GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_NOSYSTEM:'1'};
}
function call(runner,cmd,args,cwd){try{return String(runner(cmd,args,{cwd,env:safeEnv(),encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true,timeout:180000,maxBuffer:4*1024*1024})??'');}catch(_){fail('Managed release command failed');}}
const git=(runner,root,...args)=>call(runner,'git',['-C',root,'-c','core.hooksPath='+path.join(root,'.git','regal-disabled-hooks'),'-c','core.autocrlf=false','-c','http.followRedirects=false','-c','credential.helper=',...args],root);
function official(runner,root){return ORIGINS.has(git(runner,root,'remote','get-url','origin').trim())&&ORIGINS.has(git(runner,root,'config','--get-all','remote.origin.url').trim());}
function noFilters(runner,root){
 // A checkout must not invoke arbitrary configured smudge/process filters.
 try{const out=runner('git',['-C',root,'config','--get-regexp','^filter\\.'],{cwd:root,env:safeEnv(),encoding:'utf8',stdio:['ignore','pipe','ignore'],windowsHide:true,timeout:20000,maxBuffer:1024*1024});if(String(out||'').trim())fail('Configured Git filters forbidden');}catch(e){if(e.status!==1)fail('Configured Git filters forbidden or unavailable');}
 const common=git(runner,root,'rev-parse','--git-common-dir').trim();
 if(exists(path.resolve(root,common,'info','attributes'))||exists(path.join(root,'.git','regal-disabled-hooks')))fail('Local Git attribute or hook override forbidden');
}
const excluded=/^(?:packages|client_packages|node_modules|conf\.json|\.env(?:\..*)?|\.git|\.npmrc|private|secrets?|credentials?|tokens?|package\.json|package-lock\.json|regal-qa-build\.json)$/i;
function safePart(p){return /^[a-zA-Z0-9_. -]{1,128}$/.test(p)&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p)&&!excluded.test(p)&&!/\.(?:pem|key|pfx|p12|kdbx)$/i.test(p)&&! /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p);}
function entries(manifest){
 if(!Array.isArray(manifest)||!manifest.length||manifest.length>4096)fail('Invalid template manifest');
 const names=new Set(),prefixes=new Map(),out=[];
 for(const e of manifest){if(!e||Object.keys(e).sort().join(',')!=='path,sha256'||typeof e.path!=='string'||e.path.length>512||!e.path.split('/').every(safePart)||!hash(e.sha256))fail('Unsafe manifest path');
  for(let i=1,parts=e.path.split('/');i<parts.length;i++){const p=parts.slice(0,i).join('/'),key=p.toLowerCase();if(prefixes.has(key)&&prefixes.get(key)!==p)fail('Manifest directory case collision');prefixes.set(key,p);}
  const n=e.path.toLowerCase();if(names.has(n))fail('Duplicate manifest path');names.add(n);out.push({path:e.path,sha256:e.sha256});}
 if(!out.some(e=>e.path===binary())||out.some(e=>e.path=== (binary()==='ragemp-server'?'ragemp-server.exe':'ragemp-server')))fail('Manifest platform executable required');
 for(const n of names)if([...names].some(other=>other.startsWith(n+'/')))fail('Manifest file/directory collision');
 return out;
}
function file(root,rel){
 const parts=rel.split('/');let p=root;
 for(let i=0;i<parts.length;i++){p=path.join(p,parts[i]);const stat=fs.lstatSync(p);
  if(stat.isSymbolicLink()||i<parts.length-1&&!stat.isDirectory()||i===parts.length-1&&!stat.isFile())fail('Unsafe template/release resource');}
 return p;
}
function digest(p){const h=crypto.createHash('sha256'),fd=fs.openSync(p,fs.constants.O_RDONLY|(process.platform==='win32'?0:fs.constants.O_NOFOLLOW||0));try{const s=fs.fstatSync(fd);if(!s.isFile()||s.size>2*1024*1024*1024)fail('Unsupported release file');const buffer=Buffer.alloc(1024*1024);let read;while((read=fs.readSync(fd,buffer,0,buffer.length,null)))h.update(buffer.subarray(0,read));const end=fs.fstatSync(fd);if(s.size!==end.size||s.mtimeMs!==end.mtimeMs)fail('Changed release file');return h.digest('hex');}finally{fs.closeSync(fd);}}
function checkTemplate(root,manifest){for(const e of manifest)if(digest(file(root,e.path))!==e.sha256)fail('Template digest mismatch');}
function checkRuntimeLayout(runtime,pinned){
 const allowed=new Set(['packages','client_packages','node_modules','conf.json','package.json','package-lock.json','.regal-npm-cache']);
 const paths=new Set(pinned.map(e=>e.path)),dirs=new Set();for(const e of pinned){const parts=e.path.split('/');for(let i=1;i<parts.length;i++)dirs.add(parts.slice(0,i).join('/'));}
 function scan(base,rel=''){for(const name of fs.readdirSync(base)){const n=rel?rel+'/'+name:name;if(!rel&&allowed.has(name))continue;if(paths.has(n))continue;if(!dirs.has(n))fail('Unexpected runtime resource');const d=path.join(base,name);dir(d);scan(d,n);}}
 scan(runtime);
}
// Pin the files npm actually installed, separately from committed-resource
// proof. This private local record detects drift, not publisher authenticity.
function dependencyDigest(runtime){
 const base=dir(path.join(runtime,'node_modules')),rows=[];let count=0,total=0;
 function walk(rel,depth){if(depth>32||++count>10000)fail('Dependency tree limit');const p=path.join(base,...rel.split('/')),st=fs.lstatSync(p);
  if(st.isSymbolicLink())fail('Dependency symlink');
  if(st.isDirectory()){
   const names=fs.readdirSync(p),fold=new Set();for(const name of names){if(!/^[a-zA-Z0-9_@.+ -]+$/.test(name)||/^(?:\.env(?:\..*)?|\.git|conf\.json)$/i.test(name)||fold.has(name.toLowerCase()))fail('Unsafe dependency path');fold.add(name.toLowerCase());walk(rel+'/'+name,depth+1);}
  }else{if(!st.isFile()||st.size>64*1024*1024||(total+=st.size)>256*1024*1024)fail('Dependency size/type limit');rows.push([rel,st.size,digest(p)]);}
 }
 for(const name of fs.readdirSync(base)){if(!/^[a-zA-Z0-9_@.+ -]+$/.test(name)||/^(?:\.env(?:\..*)?|\.git|conf\.json)$/i.test(name))fail('Unsafe dependency path');walk(name,0);}
 rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 if(!rows.length)fail('Empty dependency tree');
 return crypto.createHash('sha256').update('regal-pulse-dependencies-v1\0').update(JSON.stringify(rows)).digest('hex');
}
function exactRootFile(source,name,runner){
 const p=file(source,name),bytes=fs.readFileSync(p),gitBlob=git(runner,source,'ls-tree','HEAD','--',name).trim().match(/^100(?:644|755) blob ([a-f0-9]{40})\t/);
 if(!gitBlob||crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==gitBlob[1])fail('Committed metadata mismatch');return bytes;
}
function packageMetadata(source,runner){
 const pkg=exactRootFile(source,'package.json',runner),lock=exactRootFile(source,'package-lock.json',runner),conf=exactRootFile(source,'conf.example.json',runner);
 let p,l,c;try{p=JSON.parse(pkg);l=JSON.parse(lock);c=JSON.parse(conf);}catch(_){fail('Invalid release metadata');}
 if(Object.keys(p.dependencies||{}).join(',')!=='pg'||p.dependencies.pg!=='8.16.3'||l.lockfileVersion!==3||l.packages?.['']?.dependencies?.pg!=='8.16.3'||l.packages?.['node_modules/pg']?.version!=='8.16.3')fail('Locked pg dependency required');
 for(const [name,v] of Object.entries(l.packages||{}))if(name&&(!name.startsWith('node_modules/')||v.link||typeof v.resolved!=='string'||!/^https:\/\/registry\.npmjs\.org\/[a-zA-Z0-9@._%/+-]+\.tgz$/.test(v.resolved)||typeof v.integrity!=='string'||!/^sha512-[A-Za-z0-9+/]{86}==$/.test(v.integrity)))fail('Unsafe dependency lock');
 if(c.bind!=='127.0.0.1'||c.announce!==false||c.port!==22005||c['enable-nodejs']!==true||c['fastdl-host']||c.fqdn)fail('Unsafe closed profile config');
 return {pkg,lock,conf};
}
function verifyRuntime(source,runtime,proof,commit,pinned,dependencyHash,runner){
 checkTemplate(runtime,pinned);checkRuntimeLayout(runtime,pinned);if(process.platform!=='win32')fs.accessSync(file(runtime,binary()),fs.constants.X_OK);
 verifyBuildProof(source,runtime,proof,commit);const meta=packageMetadata(source,runner);
 for(const [name,bytes] of [['package.json',meta.pkg],['package-lock.json',meta.lock],['conf.json',meta.conf]])if(!fs.readFileSync(file(runtime,name)).equals(bytes))fail('Release metadata mismatch');
 if(fs.readdirSync(path.join(runtime,'packages')).join(',')!=='rp')fail('Unexpected runtime package');
 if(!/^[a-f0-9]{64}\n$/.test(dependencyHash)||dependencyHash!==dependencyDigest(runtime)+'\n')fail('Dependency digest mismatch');
 const pgRoot=path.join(runtime,'node_modules','pg');file(runtime,'node_modules/pg/package.json');
 if(JSON.parse(fs.readFileSync(path.join(pgRoot,'package.json'),'utf8')).version!=='8.16.3')fail('Locked pg dependency missing');
 const resolved=fs.realpathSync(require.resolve('pg',{paths:[path.join(runtime,'packages/rp')]}));if(!inside(dir(pgRoot),resolved))fail('Unsafe pg module resolution');
 return true;
}
function readDependencyHash(container){const record=file(container,'dependencies-sha256');if(fs.statSync(record).size!==65)fail('Invalid dependency digest');return fs.readFileSync(record,'utf8');}
function verifyManagedRelease(r,{releaseRoot,manifest,runner=execFileSync}={}){
 if(!r||!sha(r.sha)||r.releaseId!==r.sha)fail('Invalid release descriptor');
 const base=dir(releaseRoot),container=path.join(base,r.sha),source=dir(path.join(container,'source')),runtime=dir(path.join(container,'runtime'));
 if(dir(container)!==container||r.source!==source||r.runtime!==runtime)fail('Release path mismatch');
 return verifyRuntime(source,runtime,r.proof,r.sha,entries(manifest),readDependencyHash(container),runner);
}
// A live runtime may write logs/cache. Never launch an immutable release
// directory, and never use an earlier live directory as the rollback source.
function verifyExecutionCopy(r,execution,{releaseRoot,manifest,runRoot,runner=execFileSync}={}){
 if(!execution||execution.sha!==r?.sha||execution.releaseId!==r?.releaseId||typeof execution.bootId!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(execution.bootId)||!safePart(execution.bootId))fail('Invalid execution copy');
 const base=dir(releaseRoot),runs=dir(runRoot);if(!separate(base,runs))fail('Separate execution root required');
 const target=dir(path.join(runs,execution.bootId));if(execution.runtime!==target)fail('Execution path mismatch');
 verifyManagedRelease(r,{releaseRoot:base,manifest,runner});
 return verifyRuntime(r.source,target,r.proof,r.sha,entries(manifest),readDependencyHash(path.join(base,r.sha)),runner);
}
function prepareExecutionCopy(r,{releaseRoot,manifest,runRoot,bootId,runner=execFileSync}={}){
 if(typeof bootId!=='string'||! /^[a-zA-Z0-9_-]{1,80}$/.test(bootId)||!safePart(bootId))fail('Invalid boot ID');
 const base=dir(releaseRoot),runs=dir(runRoot);if(!separate(base,runs))fail('Separate execution root required');
 verifyManagedRelease(r,{releaseRoot:base,manifest,runner});
 const pinned=entries(manifest),target=path.join(runs,bootId);
 if(exists(target))fail('Execution copy already exists');fs.mkdirSync(target,{mode:0o700});
 const resourceExcluded=/^(?:node_modules|\.git|\.env(?:\..*)?|conf\.json)$/i;
 function copyTree(from,to,resources,depth=0){
  if(depth>32)fail('Execution copy depth limit');const stat=fs.lstatSync(from);if(stat.isSymbolicLink())fail('Execution copy symlink');
  if(stat.isDirectory()){fs.mkdirSync(to);for(const name of fs.readdirSync(from)){if(resources&&resourceExcluded.test(name))continue;copyTree(path.join(from,name),path.join(to,name),resources,depth+1);}}
  else if(stat.isFile())fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);else fail('Unsupported execution copy resource');
 }
 for(const e of pinned){const to=path.join(target,...e.path.split('/'));fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(file(r.runtime,e.path),to,fs.constants.COPYFILE_EXCL);}
 fs.mkdirSync(path.join(target,'packages'));
 copyTree(path.join(r.runtime,'packages','rp'),path.join(target,'packages','rp'),true);
 copyTree(path.join(r.runtime,'client_packages'),path.join(target,'client_packages'),true);
 copyTree(path.join(r.runtime,'node_modules'),path.join(target,'node_modules'),false);
 for(const name of ['package.json','package-lock.json','conf.json'])fs.copyFileSync(file(r.runtime,name),path.join(target,name),fs.constants.COPYFILE_EXCL);
 verifyRuntime(r.source,target,r.proof,r.sha,pinned,readDependencyHash(path.join(base,r.sha)),runner);
 verifyManagedRelease(r,{releaseRoot:base,manifest:pinned,runner});
 return Object.freeze({sha:r.sha,releaseId:r.releaseId,bootId,runtime:dir(target),proof:r.proof});
}
function prepareManagedRelease({project,expectedSha,releaseRoot,template,manifest,runner=execFileSync}){
 if(!sha(expectedSha)||typeof runner!=='function')fail('Exact commit required');
 project=dir(project);releaseRoot=dir(releaseRoot);template=dir(template);if(!separate(project,releaseRoot)||!separate(template,releaseRoot)||!separate(project,template))fail('Separate release and template directories required');
 const pinned=entries(manifest);checkTemplate(template,pinned);
 if(!official(runner,project))fail('Invalid official origin');noFilters(runner,project);
 createBuildProof(project,git(runner,project,'rev-parse','HEAD').trim());
 git(runner,project,'fetch','--no-tags','origin','refs/heads/main:refs/remotes/origin/main');
 if(git(runner,project,'rev-parse','refs/remotes/origin/main').trim()!==expectedSha)fail('Latest official main commit mismatch');
 const container=path.join(releaseRoot,expectedSha);if(exists(container))fail('Managed release already exists');fs.mkdirSync(container,{mode:0o700});
 const source=path.join(container,'source'),runtime=path.join(container,'runtime');
 git(runner,project,'worktree','add','--detach',source,expectedSha);
 const proof=createBuildProof(source,expectedSha),meta=packageMetadata(source,runner);
 fs.mkdirSync(runtime,{mode:0o700});
 for(const e of pinned){const from=file(template,e.path),to=path.join(runtime,...e.path.split('/'));fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);if(digest(to)!==e.sha256)fail('Copied template digest mismatch');}
 stageRuntime(source,runtime);
 fs.writeFileSync(path.join(runtime,'package.json'),meta.pkg,{flag:'wx'});fs.writeFileSync(path.join(runtime,'package-lock.json'),meta.lock,{flag:'wx'});
 const emptyConfig=path.join(container,'npm-empty-config'),emptyGlobal=path.join(container,'npm-empty-global');fs.writeFileSync(emptyConfig,'',{flag:'wx'});fs.writeFileSync(emptyGlobal,'',{flag:'wx'});
 const npmArgs=['ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org','--userconfig='+emptyConfig,'--globalconfig='+emptyGlobal,'--cache='+path.join(runtime,'.regal-npm-cache')];
 // Native Windows npm.cmd requires a shell; invoke Node's bundled npm CLI
 // directly instead. No arbitrary command strings or script execution.
 if(process.platform==='win32'){const cli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');if(!fs.lstatSync(cli).isFile())fail('Official npm CLI unavailable');call(runner,process.execPath,[cli,...npmArgs],runtime);}
 else call(runner,'npm',npmArgs,runtime);
 fs.writeFileSync(path.join(container,'dependencies-sha256'),dependencyDigest(runtime)+'\n',{flag:'wx'});
 const r=Object.freeze({sha:expectedSha,releaseId:expectedSha,source:dir(source),runtime:dir(runtime),proof});
 verifyManagedRelease(r,{releaseRoot,manifest:pinned,runner});return r;
}
function rollbackCompatibility(project,previousSha,targetSha,reviewed,runner=execFileSync){
 const result={previousSha,targetSha,compatible:false};
 if(!sha(previousSha)||!sha(targetSha)||previousSha===targetSha)return result;
 try{
  project=dir(project);if(!official(runner,project))return result;
  for(const commit of [previousSha,targetSha])if(git(runner,project,'rev-parse','--verify',commit+'^{commit}').trim()!==commit)return result;
  if(reviewed?.compatible===true&&reviewed.previousSha===previousSha&&reviewed.targetSha===targetSha)return {...result,compatible:true};
  const names=git(runner,project,'diff','--name-only','-z','--no-renames',previousSha,targetSha,'--').split('\0').filter(Boolean);
  return {...result,compatible:names.length>0&&names.every(n=>/^(?:client_packages|client_src|docs|test|tools)\//.test(n)||/^[A-Za-z0-9_.-]+\.md$/.test(n))};
 }catch(_){return result;}
}
module.exports={prepareManagedRelease,verifyManagedRelease,prepareExecutionCopy,verifyExecutionCopy,rollbackCompatibility};
