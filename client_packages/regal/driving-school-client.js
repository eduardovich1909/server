'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client');
// Native-only route for the isolated practical acceptance profile. No remote
// requests, no fabricated checkpoints or CEF. Server owns every route point.
module.exports=function installSchoolRoute(mp,now=Date.now){
  let selected=false,attempt=null,retiredAttempt=null,sequence=0,state=null,blip=null,routeSet=false,retry=-Infinity;
  function dropBlip(){
    const old=blip;blip=null;routeSet=false;
    try{old?.setRoute?.(false);}catch(_){}
    try{old?.destroy();}catch(_){}
  }
  function forget(){state=null;attempt=null;retry=-Infinity;dropBlip();}
  function reset(){selected=false;sequence=0;retiredAttempt=null;forget();}
  function validPoint(p){return p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;}
  mp.events.add('regal:characters:state',raw=>{try{
    if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw)?.status==='selected')selected=true;
  }catch(_){}});
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  // A local death/spawn can begin and end between render samples. Retire
  // the observed attempt now, not only when a later health sample fails.
  for(const name of ['playerDeath','playerSpawn'])mp.events.add(name,p=>{
    const local=mp.players?.local;if(!local||p&&p!==local)return;
    if(attempt)retiredAttempt=attempt;
    forget();
  });
  mp.events.add('regal:school:state',raw=>{
    let d;try{if(typeof raw==='string'&&raw.length<=2048)d=JSON.parse(raw);}catch(_){}
    if(!selected||!d||typeof d.attempt!=='string'||!/^[0-9a-f]{32}$/.test(d.attempt)||
      !Number.isSafeInteger(d.seq)||d.seq<=sequence)return;
    if(d.code==='clear'){
      // A clear can precede its very first ready frame (e.g. spawn while
      // allocation is in flight). Fence that sequence even without a route;
      // never let a foreign clear retire a currently observed attempt.
      if(attempt!==null&&attempt!==d.attempt)return;
      retiredAttempt=d.attempt;sequence=d.seq;forget();return;
    }
    // A queued ready heartbeat from the cancelled exam is not a new
    // attempt. Server sequences remain monotonic for this selected session.
    if(d.attempt===retiredAttempt)return;
    if(!['ready','started','active'].includes(d.code)||!validPoint(d.point)||
      d.code!=='ready'&&attempt!==d.attempt)return;
    const p=d.point,old=state?.point;
    if(attempt!==d.attempt||!old||old.x!==p.x||old.y!==p.y||old.z!==p.z||old.dimension!==p.dimension){
      dropBlip();retry=-Infinity;
    }
    sequence=d.seq;attempt=d.attempt;retiredAttempt=null;state={point:p,expires:now()+6000};
  });
  function sample(){
    if(!state)return;
    const p=state.point,local=mp.players?.local,t=now();
    if(!selected||!local||!isLocalPlayerAlive(local)||local.dimension!==p.dimension){forget();return;}
    if(!Number.isFinite(t)||t>=state.expires){state=null;dropBlip();retry=-Infinity;return;}
    if(!blip){
      if(t-retry<2000)return;
      retry=t;
      try{blip=mp.blips.new(1,new mp.Vector3(p.x,p.y,p.z),{name:'Контрольная точка автошколы',color:5,shortRange:false,dimension:p.dimension});}
      catch(_){dropBlip();return;}
    }
    if(!routeSet&&blip?.handle>0)try{
      if(typeof blip.setRoute==='function'){blip.setRoute(true);routeSet=true;}
    }catch(_){dropBlip();}
  }
  mp.events.add('render',sample);
  return sample;
};
