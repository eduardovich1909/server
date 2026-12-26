'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client.js');
module.exports=function installCourier(mp,isMenuOpen=()=>false,nearWelcome=()=>false,nearGarage=()=>false,now=Date.now,bindKey=true){
  const ns='regal:courier:';
  const dollars=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&Number(v)<=Number.MAX_SAFE_INTEGER;
  const jobId=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
  function point(v){
    return v&&[v.x,v.y,v.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(v.dimension)&&v.dimension>=0?
      {x:v.x,y:v.y,z:v.z,dimension:v.dimension}:null;
  }
  let enabled=false,selected=false,selectedCharacter=null,selectedGeneration=null,state=null,pending=null,needSync=false,last=-Infinity,sequence=0,failures=0,retryAt=-Infinity;
  let blip=null,blipKey=null,routeSet=false,blipRetry=-Infinity,notice=null,recovery=null;
  function clearBlip(){
    const old=blip;blip=null;blipKey=null;routeSet=false;
    try{old?.setRoute?.(false);}catch(_){}
    try{old?.destroy();}catch(_){}
  }
  function reset(){
    enabled=false;selected=false;selectedCharacter=null;selectedGeneration=null;state=null;pending=null;needSync=false;notice=null;recovery=null;last=-Infinity;blipRetry=-Infinity;failures=0;retryAt=-Infinity;clearBlip();
  }
  function change(next){
    const old=state?.point,p=next?.point;
    if(!old||!p||old.x!==p.x||old.y!==p.y||old.z!==p.z||old.dimension!==p.dimension||state.kind!==next.kind){
      clearBlip();blipRetry=-Infinity;
    }
    state=next;
  }
  function scopeCurrent(scope){
    try{return !!scope&&!!scope.actor&&scope.actor===mp.players?.local&&enabled&&selected&&
      scope.characterId===selectedCharacter&&scope.generation===selectedGeneration;}catch(_){return false;}
  }
  function recover(req){
    // Recovery always belongs to the original finish actor and selected
    // generation, never the actor observed later during timeout/retry.
    if(req&&!scopeCurrent(req)||recovery&&!scopeCurrent(recovery))recovery=null;
    if(req?.action==='finish'&&scopeCurrent(req)&&jobId(req.id)&&dollars(req.reward)){
      recovery={id:req.id,reward:req.reward,actor:req.actor,characterId:req.characterId,generation:req.generation,attempts:0,until:now()+30000};
    }
    // Clear an unconfirmed target; failed mutations are never retried, only a fresh read.
    change(null);needSync=true;
    failures=Math.min(5,failures+1);
    retryAt=now()+Math.min(30000,2000*2**(failures-1));
  }
  function confirmed(){failures=0;retryAt=-Infinity;}
  function decode(raw){
    let d;try{if(typeof raw==='string'&&raw.length<=2048)d=JSON.parse(raw);}catch(_){}
    if(!d||typeof d.code!=='string')return null;
    return d;
  }
  function stateFrom(d){
    if(d.job){
      const p=point(d.job.destination);
      return p&&jobId(d.job.jobId)&&dollars(d.job.reward)?{kind:'delivery',point:p,jobId:d.job.jobId,reward:d.job.reward}:null;
    }
    const p=point(d.pickup);
    return p&&dollars(d.reward)?{kind:'pickup',point:p,reward:d.reward}:null;
  }
  function validReceipt(receipt,req){
    return receipt&&receipt.jobId===req.id&&dollars(receipt.reward)&&receipt.reward===req.reward&&
      typeof receipt.balanceAfter==='string'&&/^(?:0|[1-9][0-9]{0,15})$/.test(receipt.balanceAfter)&&Number(receipt.balanceAfter)<=Number.MAX_SAFE_INTEGER;
  }
  function closeToPoint(){
    if(!state||pending||needSync||notice||isMenuOpen()||nearWelcome()||nearGarage())return false;
    try{
      const p=mp.players.local,v=p?.position,t=p?.isTypingInTextChat,target=state.point;
      return isLocalPlayerAlive(p)&&!p.vehicle&&p.dimension===target.dimension&&
        (typeof t==='function'?t.call(p):t)===false&&!mp.gui.cursor.visible&&mp.gui.chat.active!==true&&
        !mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true&&
        [v?.x,v?.y,v?.z].every(Number.isFinite)&&(v.x-target.x)**2+(v.y-target.y)**2+(v.z-target.z)**2<=9;
    }catch(_){return false;}
  }
  function request(action,id){
    if(!enabled||!selected||pending||now()-last<1150)return false;
    const key='c'+now().toString(36)+'_'+(++sequence).toString(36);
    if(action==='recover'&&!scopeCurrent(recovery)){recovery=null;recover();return false;}
    const scope=action==='recover'?recovery:{actor:mp.players?.local,characterId:selectedCharacter,generation:selectedGeneration};
    const req=pending={key,action,id,reward:action==='recover'?recovery.reward:state?.reward,deadline:now()+8000,
      actor:scope.actor,characterId:scope.characterId,generation:scope.generation};
    if(!scopeCurrent(req)){pending=null;recover(req);return false;}
    last=now();if(action==='recover')recovery.attempts++;
    if(action==='sync'||action==='recover')needSync=false;
    try{mp.events.callRemote(ns+action,key,...(id?[id]:[]));return true;}catch(_){pending=null;recover(req);return false;}
  }
  function updateBlip(){
    const p=state?.point;
    if(!p||notice?.kind==='paid'||mp.players?.local?.dimension!==p.dimension){clearBlip();return;}
    const key=[state.kind,p.x,p.y,p.z,p.dimension].join(':');
    if(blipKey!==key&&blip)clearBlip();
    if(!blip){
      if(now()-blipRetry<3000)return;
      blipRetry=now();
      try{
        blip=mp.blips.new(1,new mp.Vector3(p.x,p.y,p.z),{name:state.kind==='pickup'?'Выдача посылки':'Доставка посылки',color:1,shortRange:false,dimension:p.dimension});
        blipKey=key;
      }catch(_){clearBlip();return;}
    }
    if(!routeSet&&blip?.handle>0){
      try{if(typeof blip.setRoute==='function'){blip.setRoute(true);routeSet=true;}}catch(_){clearBlip();blipRetry=now();}
    }
  }
  mp.events.add(ns+'available',()=>{enabled=true;needSync=true;});
  mp.events.add('regal:characters:state',raw=>{
    let d;try{if(typeof raw==='string'&&raw.length<8192)d=JSON.parse(raw);}catch(_){}
    if(d?.status!=='selected')return;
    const id=d.characterId;
    if(typeof id!=='string'||!/^[1-9][0-9]{0,9}$/.test(id)||Number(id)>2147483647){reset();return;}
    if(selected&&selectedCharacter!==id)reset();
    if(!selected)selectedGeneration=Object.freeze({});
    selected=true;selectedCharacter=id;if(enabled)needSync=true;
  });
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  mp.events.add(ns+'result',(key,raw)=>{
    if(!pending||pending.key!==key||!selected||!enabled)return;
    const req=pending;pending=null;
    if(!scopeCurrent(req)||req.action==='recover'&&!scopeCurrent(recovery)){recovery=null;recover();return;}
    if(now()>=req.deadline||req.action==='recover'&&(!recovery||recovery.id!==req.id||now()>=recovery.until)){recover(req);return;}
    const d=decode(raw);
    if(!d){recover(req);return;}
    const code=d.code;
    if((req.action==='sync'&&['ready','active'].includes(code))||(req.action==='start'&&['started','active'].includes(code))){
      const n=stateFrom(d);if(n){change(n);confirmed();}else recover();return;
    }
    if(req.action==='recover'){
      if(code==='unknown'){recovery=null;recover();return;}
      if(code==='recovered'&&validReceipt(d.receipt,req)){
        recovery=null;
        const n=stateFrom(d);if(n){change(n);confirmed();}else recover();
        if(!scopeCurrent(req)){recover();return;}
        notice={kind:'paid',reward:d.receipt.reward,until:now()+3500,scope:req};clearBlip();return;
      }
      recover(req);return;
    }
    if(req.action==='finish'&&['paid','replayed','expired'].includes(code)){
      if(code!=='expired'&&!validReceipt(d.receipt,req)){recover(req);return;}
      const n=stateFrom(d);if(n){change(n);confirmed();}else recover();
      if(code==='paid'){if(!scopeCurrent(req)){recover();return;}notice={kind:'paid',reward:d.receipt.reward,until:now()+3500,scope:req};clearBlip();}
      return;
    }
    if(code==='tooSoon'&&req.action==='finish'&&state?.kind==='delivery'){
      notice={kind:'early',reward:state.reward,until:now()+2200,scope:req};return;
    }
    if(code==='position'&&['start','finish'].includes(req.action))return;
    recover(req);
  });
  function interact(){
    if(closeToPoint())request(state.kind==='pickup'?'start':'finish',state.jobId);
  }
  if(bindKey&&typeof mp.keys?.bind==='function')mp.keys.bind(0x45,false,interact);
  function sample(){
    if(!enabled||!selected)return undefined;
    if(pending&&!scopeCurrent(pending)||recovery&&!scopeCurrent(recovery)){
      pending=null;recovery=null;recover();
    }else if(pending&&now()>=pending.deadline){const req=pending;pending=null;recover(req);}
    if(notice&&!scopeCurrent(notice.scope)){notice=null;recover();}
    else if(notice&&now()>=notice.until)notice=null;
    if(!pending&&recovery&&(recovery.attempts>=3||now()>=recovery.until))recovery=null;
    if(needSync&&!pending&&!isMenuOpen()&&now()>=retryAt&&now()-last>=1150){
      if(recovery)request('recover',recovery.id);else request('sync');
    }
    updateBlip();
    if(notice){
      if(!scopeCurrent(notice.scope)){notice=null;recover();return undefined;}
      return {kind:notice.kind,reward:notice.reward,near:false,route:notice.kind==='early'&&routeSet};
    }
    if(!state)return undefined;
    return {kind:state.kind,reward:state.reward,near:closeToPoint(),route:routeSet};
  }
  sample.interact=interact;
  sample.near=closeToPoint;
  // F3 may mark pickup only while the actual current confirmed courier
  // state is a pickup; active saved delivery/unknown never overwritten.
  sample.canMarkPickup=expected=>{try{const target=point(expected);return !!target&&enabled&&selected&&!pending&&!needSync&&!notice&&state?.kind==='pickup'&&isLocalPlayerAlive(mp.players.local)&&mp.players.local.dimension===state.point.dimension&&target.x===state.point.x&&target.y===state.point.y&&target.z===state.point.z&&target.dimension===state.point.dimension;}catch(_){return false;}};
  return sample;
};
