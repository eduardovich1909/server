'use strict';
const {ownerId}=require('../characters/domain');
const {AuthError,validate}=require('./credentials');
const NS='regal:auth:';
const WINDOW=60000, MAX_IDENTITIES=2048, MAX_PARALLEL=2;
function installAuth(mp,getAccounts,beginCharacters,now=Date.now) {
  const sessions=new Map(),active=new Map(),attempts=new Map();
  let inflight=0,total=0,totalReset=0;
  function ready(p) {
    if(sessions.has(p)) return;
    let platform=null;try { platform=ownerId(p); } catch (_) {}
    sessions.set(p,{platform,busy:false,owner:null,opened:-Infinity,lastError:-Infinity});
    p.dimension=p.id+1;
    p.call(NS+'open',[]);
  }
  function owner(p) {
    const s=sessions.get(p);
    if(!s || !s.owner) throw new AuthError('INVALID');
    return s.owner;
  }
  function claim(platform,time) {
    if(time>=totalReset) {
      total=0;totalReset=time+WINDOW;
      for(const [key,value] of attempts) if(time>=value.until) attempts.delete(key);
    }
    let a=attempts.get(platform);
    if(!a || time>=a.until) {
      if(!a && attempts.size>=MAX_IDENTITIES) return false;
      a={n:0,until:time+WINDOW};attempts.set(platform,a);
    }
    if(inflight>=MAX_PARALLEL || a.n>=5 || total>=60) return false;
    a.n++;total++;return true;
  }
  function error(p,s,code) {
    if(sessions.get(p)!==s) return;
    // Throttle outbound errors from rapid calls, never echo credentials.
    const time=now();
    if(time-s.lastError<250) return;
    s.lastError=time;
    p.call(NS+'state',[JSON.stringify({status:'error',code})]);
  }
  mp.events.add(NS+'hello',p=>{
    const s=sessions.get(p),time=now(); if(!s || s.owner || time-s.opened<750) return;
    s.opened=time;p.call(NS+'open',[]);
  });
  mp.events.add(NS+'submit',async(p,...args)=>{
    const s=sessions.get(p); if(!s || s.owner) return;
    const [mode,login,password]=args;
    if(s.busy || !s.platform || !claim(s.platform,now())) return error(p,s,s.platform?'RATE':'INVALID');
    if(args.length!==3 || (mode!=='register' && mode!=='login')) return error(p,s,'INPUT');
    try {validate(login,password);} catch(_){return error(p,s,'INPUT');}
    s.busy=true;inflight++;
    try {
      const accounts=await getAccounts();
      if(sessions.get(p)!==s) return;
      const key=await accounts[mode](s.platform,login,password);
      if(sessions.get(p)!==s) return;
      if(active.has(key)) return error(p,s,'INVALID');
      active.set(key,p);s.owner=key;
      p.call(NS+'state',[JSON.stringify({status:'authenticated'})]);
      beginCharacters(p);
    } catch(e) { error(p,s,e && ['INPUT','INVALID'].includes(e.code)?e.code:'UNAVAILABLE'); }
    finally {s.busy=false;inflight--;}
  });
  mp.events.add('playerQuit',p=>{
    const s=sessions.get(p);
    if(s && s.owner && active.get(s.owner)===p) active.delete(s.owner);
    sessions.delete(p);
  });
  return {ready,owner};
}
module.exports={installAuth};
