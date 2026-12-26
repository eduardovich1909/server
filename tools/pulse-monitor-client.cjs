'use strict';
// Fixed local status reader and separately authorized guarded-stop client.
// No automatic retry, process management, arbitrary endpoint or secret logs.
const http=require('http');
const MAX_BYTES=4096,MAX_AGE=5000,MAX_TIMEOUT=1500;
const fields=['version','profile','sha','bootId','state','players','observedAt','emptyForMs','dbHealthy'];
const safeInt=v=>Number.isSafeInteger(v)&&v>=0;
const sha=v=>typeof v==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v);
const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function validateStatus(v,now){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==fields.length||
    !fields.every(k=>Object.prototype.hasOwnProperty.call(v,k))||v.version!==1||v.profile!=='regal-test'||!sha(v.sha)||
    typeof v.bootId!=='string'||!/^[a-f0-9]{32}$/.test(v.bootId)||!['starting','ready','degraded','stopping'].includes(v.state)||
    !(v.players===null||safeInt(v.players))||!(v.emptyForMs===null||safeInt(v.emptyForMs))||
    !(v.dbHealthy===null||typeof v.dbHealthy==='boolean')||!safeInt(v.observedAt)||!safeInt(now)||v.observedAt>now||now-v.observedAt>MAX_AGE||
    (v.emptyForMs!==null&&(v.players===null||v.players!==0&&v.emptyForMs!==0||v.emptyForMs>v.observedAt)))return null;
  return Object.freeze(Object.fromEntries(fields.map(k=>[k,v[k]])));
}
const unavailable=reason=>({ok:false,reason});
const validOptions=(token,request,timeoutMs)=>validToken(token)&&typeof request==='function'&&Number.isInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=MAX_TIMEOUT;
function localJson(token,request,timeoutMs,body){
  const stop=body!==undefined;
  const headers={Authorization:'Bearer '+token,Accept:'application/json','Accept-Encoding':'identity'};
  if(stop){headers['Content-Type']='application/json';headers['Content-Length']=Buffer.byteLength(body);}

  return new Promise(resolve=>{
    let req,res,done=false;
    const finish=(result,abort=false)=>{
      if(done)return;done=true;clearTimeout(timer);
      if(abort){try{res?.destroy();}catch(_){}try{req?.destroy();}catch(_){}}
      resolve(result);
    };
    const fail=reason=>finish(unavailable(reason),true);
    const timer=setTimeout(()=>fail('timeout'),timeoutMs);
    try{
      req=request({protocol:'http:',hostname:'127.0.0.1',family:4,port:22007,path:stop?'/regal-monitor/stop':'/regal-monitor/status',method:stop?'POST':'GET',agent:false,headers},incoming=>{
        if(done){try{incoming.destroy();}catch(_){}return;}
        res=incoming;
        res.on('error',()=>fail('transport'));
        res.on('aborted',()=>fail('transport'));
        if(stop?![202,409].includes(res.statusCode):res.statusCode!==200){fail('http-status');return;}
        const h=res.headers||{},length=h['content-length'];
        if(typeof h['content-type']!=='string'||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type'])||
          h['content-encoding']!==undefined&&h['content-encoding']!=='identity'){
          fail('invalid-response');return;
        }
        if(length!==undefined&&(typeof length!=='string'||!/^\d{1,4}$/.test(length)||Number(length)>MAX_BYTES)){fail('invalid-response');return;}
        const chunks=[];let bytes=0;
        res.on('data',chunk=>{
          if(done)return;
          const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
          bytes+=data.length;if(bytes>MAX_BYTES){fail('response-too-large');return;}chunks.push(data);
        });
        res.on('end',()=>{
          if(done)return;
          if(length!==undefined&&Number(length)!==bytes){fail('invalid-response');return;}
          try{
            finish({ok:true,code:res.statusCode,json:JSON.parse(Buffer.concat(chunks).toString('utf8'))});
          }catch(_){fail('invalid-response');}
        });
      });
      req.on('error',()=>fail('transport'));
      if(done){try{req.destroy();}catch(_){}return;}
      req.end(body);
    }catch(_){fail('transport');}
  });
}
async function readMonitorStatus({token,now=Date.now,request=http.request,timeoutMs=MAX_TIMEOUT}={}){
  if(!validOptions(token,request,timeoutMs)||typeof now!=='function')return unavailable('invalid-input');
  const result=await localJson(token,request,timeoutMs);
  if(!result.ok)return result;
  try{
    const status=validateStatus(result.json,now());
    return status?{ok:true,status}:unavailable('invalid-or-stale');
  }catch(_){return unavailable('invalid-response');}
}
// Separate opt-in write request, only the supervised manager should invoke.
// Server independently checks actual identity/zero-player/empty interval.
// Accepted means stopping requested, not that the child exited.
async function requestGuardedStop({token,sha:target,bootId,reason,authorized,request=http.request,timeoutMs=MAX_TIMEOUT}={}){
  if(process.platform!=='linux'||authorized!==true||!validOptions(token,request,timeoutMs)||!sha(target)||typeof bootId!=='string'||!/^[a-f0-9]{32}$/.test(bootId)||!['update','rollback'].includes(reason))
    return {ok:false,outcome:'not-sent',reason:'invalid-input'};
  const result=await localJson(token,request,timeoutMs,JSON.stringify({sha:target,bootId,reason}));
  if(!result.ok)return {...result,outcome:'unknown'};
  const v=result.json,accepted=result.code===202;
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==5||
    !['version','accepted','sha','bootId','state'].every(k=>Object.prototype.hasOwnProperty.call(v,k))||
    v.version!==1||v.accepted!==accepted||v.sha!==target||v.bootId!==bootId||v.state!==(accepted?'stopping':'refused'))
    return {ok:false,outcome:'unknown',reason:'invalid-response'};
  return {ok:true,outcome:accepted?'accepted':'refused',sha:target,bootId,state:v.state};
}
module.exports={readMonitorStatus,validateStatus,requestGuardedStop};
