'use strict';
// Static proof of committed resource bytes only. Does not inspect binaries,
// database/configuration, dependency trees, running processes or game clients.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const ROOTS=['packages/rp','client_packages'];
// Keep identical to stage-runtime/check-runtime's resource exclusions.
const EXCLUDED=/^(?:node_modules|\.git|\.env(?:\..*)?|conf\.json)$/i;
const SHA=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const MAX_FILE=64*1024*1024,MAX_TOTAL=256*1024*1024,MAX_ENTRIES=10000;
function fail(message){throw Error(message);}
function root(value){
  try{const p=path.resolve(value),s=fs.lstatSync(p);if(s.isSymbolicLink())fail('Resource symlink');if(!s.isDirectory())fail('Missing resource directory');return fs.realpathSync(p);}catch(e){if(/^Resource symlink|^Missing resource directory/.test(e.message))throw e;fail('Missing resource directory');}
}
// Local Git/npm tooling needs only OS discovery, profile, temporary and
// locale context. Never forward unrelated process.env values (DB, service
// and monitor credentials, auth tokens, loaders or tool-configuration flags).
const OS_ENV=new Set(['PATH','HOME','USERPROFILE','HOMEDRIVE','HOMEPATH','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR','PATHEXT','COMSPEC','LANG','LANGUAGE','LC_ALL','LC_CTYPE','LC_NUMERIC','LC_TIME','LC_COLLATE','LC_MONETARY','LC_MESSAGES','LC_PAPER','LC_NAME','LC_ADDRESS','LC_TELEPHONE','LC_MEASUREMENT','LC_IDENTIFICATION']);
function minimalOsEnv(input=process.env){
  const out={};
  for(const [key,value] of Object.entries(input)){
    const normalized=process.platform==='win32'?key.toUpperCase():key;
    if(OS_ENV.has(normalized)&&typeof value==='string')out[normalized]=value;
  }
  return out;
}
function git(project,...args){
  const env={...minimalOsEnv(),GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1'};
  try{return execFileSync('git',['-C',project,'-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args],{env,encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:4*1024*1024,windowsHide:true,timeout:20000});}catch(_){fail('Cannot verify Git checkout');}
}
function cleanHead(project,expected){
  if(typeof expected!=='string'||!SHA.test(expected))fail('Expected full commit SHA required');
  const top=git(project,'rev-parse','--show-toplevel').trim();
  if(root(top)!==project)fail('Expected repository root');
  if(git(project,'rev-parse','--verify','HEAD^{commit}').trim()!==expected)fail('Commit mismatch');
  if(git(project,'status','--porcelain=v1','-z','--untracked-files=all','--ignore-submodules=none')!=='')fail('Git checkout must be clean');
  // A clean status is insufficient when index flags hide working-tree drift.
  if(git(project,'ls-files','-v','-z').split('\0').some(record=>record&&(/^[a-z] /.test(record)||record.startsWith('S '))))fail('Git checkout must be clean with no hidden index flags');
}
function validPart(value){return /^[a-zA-Z0-9._ -]+$/.test(value)&&value!=='.'&&value!=='..'&&!/[. ]$/.test(value);}
function tracked(project,commit){
  const records=git(project,'ls-tree','-r','-z',commit,'--',...ROOTS).split('\0').filter(Boolean);
  const out=new Map();
  for(const record of records){
    const m=/^(\d+) (\w+) ([a-f0-9]+)\t([^\0]+)$/.exec(record);if(!m)fail('Invalid Git resource tree');
    const [,mode,type,blob,name]=m,parts=name.split('/');
    if(parts.some(p=>EXCLUDED.test(p)))continue;
    if(!ROOTS.some(r=>name.startsWith(r+'/'))||!parts.every(validPart)||!['100644','100755'].includes(mode)||type!=='blob'||!SHA.test(blob)||blob.length!==commit.length||out.has(name))fail('Unsupported tracked resource');
    out.set(name,blob);
  }
  if(!ROOTS.every(r=>[...out.keys()].some(n=>n.startsWith(r+'/')))||out.size>MAX_ENTRIES)fail('Missing tracked resources');
  return out;
}
function info(file){
  let s;try{s=fs.lstatSync(file);}catch(_){fail('Missing resource');}
  if(s.isSymbolicLink())fail('Resource symlink');return s;
}
function directory(file){if(!info(file).isDirectory())fail('Missing resource directory');}
function sameStat(a,b){return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;}
function fileBytes(file,s){
  let fd;
  try{
    fd=fs.openSync(file,fs.constants.O_RDONLY|(process.platform==='win32'?0:(fs.constants.O_NOFOLLOW||0)));
    const first=fs.fstatSync(fd);if(!first.isFile()||!sameStat(s,first))fail('Resource changed during verification');
    const bytes=fs.readFileSync(fd);if(bytes.length!==s.size||!sameStat(s,fs.fstatSync(fd))||!sameStat(s,info(file)))fail('Resource changed during verification');
    return bytes;
  }catch(_){fail('Cannot read stable resource');}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}
function digest(base,tree){
  const seen=new Set(),rows=[];let total=0,count=0;
  // Check ancestor of server resources before traversing either root.
  directory(path.join(base,'packages'));
  function walk(name,depth){
    if(++count>MAX_ENTRIES||depth>32)fail('Resource limits exceeded');
    const file=path.join(base,...name.split('/')),s=info(file);
    if(s.isDirectory()){
      const names=fs.readdirSync(file).filter(child=>!EXCLUDED.test(child)),fold=new Set();
      if(!names.length)fail('Missing tracked resources');
      for(const child of names){
        if(!validPart(child)||fold.has(child.toLowerCase()))fail('Invalid resource path');
        fold.add(child.toLowerCase());walk(name+'/'+child,depth+1);
      }
      return;
    }
    if(!s.isFile()||s.size>MAX_FILE||(total+=s.size)>MAX_TOTAL)fail('Unsupported resource or size limit');
    if(!tree.has(name)||seen.has(name))fail('Untracked resource mismatch');
    const bytes=fileBytes(file,s),blob=tree.get(name);
    // Hash raw bytes as Git does, avoiding clean filters/assume-unchanged/
    // skip-worktree and rejecting platform line-ending drift intentionally.
    const actual=crypto.createHash(blob.length===40?'sha1':'sha256').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if(actual!==blob)fail('Committed resource mismatch');
    seen.add(name);rows.push([name,bytes.length,crypto.createHash('sha256').update(bytes).digest('hex')]);
  }
  for(const r of ROOTS){directory(path.join(base,...r.split('/')));walk(r,0);}
  if(seen.size!==tree.size)fail('Missing committed resource mismatch');
  rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return {resourcesSha256:crypto.createHash('sha256').update('regal-qa-resource-proof-v1\0').update(JSON.stringify(rows)).digest('hex'),fileCount:rows.length};
}
function createBuildProof(project,expectedSha){
  project=root(project);cleanHead(project,expectedSha);const tree=tracked(project,expectedSha),data=digest(project,tree);cleanHead(project,expectedSha);
  return Object.freeze({version:1,commit:expectedSha,...data});
}
function verifyBuildProof(project,runtime,proof,expectedSha){
  if(!proof||typeof proof!=='object'||Object.keys(proof).sort().join(',')!=='commit,fileCount,resourcesSha256,version'||proof.version!==1||proof.commit!==expectedSha||typeof proof.resourcesSha256!=='string'||!/^[a-f0-9]{64}$/.test(proof.resourcesSha256)||!Number.isInteger(proof.fileCount)||proof.fileCount<1||proof.fileCount>MAX_ENTRIES)fail('Invalid build proof');
  project=root(project);runtime=root(runtime);
  const inside=(a,b)=>{const rel=path.relative(a,b);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
  if(inside(project,runtime)||inside(runtime,project))fail('Separate staged resource directory required');
  const source=createBuildProof(project,expectedSha);
  if(source.resourcesSha256!==proof.resourcesSha256||source.fileCount!==proof.fileCount)fail('Build proof mismatch');
  const staged=digest(runtime,tracked(project,expectedSha));
  if(staged.resourcesSha256!==proof.resourcesSha256||staged.fileCount!==proof.fileCount)fail('Staged resource mismatch');
  cleanHead(project,expectedSha);return source;
}
module.exports={createBuildProof,verifyBuildProof,minimalOsEnv};
