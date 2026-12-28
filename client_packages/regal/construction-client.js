'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client');
// Session bridge: the foreman modal and passive HUD consume confirmed state.
module.exports=function installConstruction(mp,isMenuOpen=()=>false,now=Date.now){
 const NS='regal:construction:',hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
 const numberText=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,20})$/.test(v);
 const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
 const point=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&integer(p.dimension,0,2147483647)?{x:p.x,y:p.y,z:p.z,dimension:p.dimension}:null;
 const separation=(a,b)=>a&&b&&a.dimension===b.dimension?Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z):Infinity;
 const same=(a,b)=>a&&b&&a.x===b.x&&a.y===b.y&&a.z===b.z&&a.dimension===b.dimension;
 const date=v=>typeof v==='string'&&v.length<=32&&Number.isFinite(Date.parse(v));
 const reward=v=>numberText(v)&&Number(v)>0&&Number(v)<=1000000;
 const xp=v=>integer(v,1,100000);
 const statuses=(d)=>({uniformStatus:['worn','available','unavailable'].includes(d.uniformStatus)?d.uniformStatus:undefined,materialStatus:['published','inactive','hidden','unavailable'].includes(d.materialStatus)?d.materialStatus:undefined});
 let office=null,selected=false,selectedId=null,unknownBuild=null,pending=null,state=null,offer=null,notice=null,report=null,nextSync=Infinity,seq=0,lastSync=-Infinity,lastOffice=-Infinity,lastMutation=-Infinity;
 let blip=null,blipPoint=null,routeSet=false,retry=-Infinity,wasAlive=false,suspended=false,presentation=true;
 const parse=raw=>{try{return typeof raw==='string'&&raw.length<=4096?JSON.parse(raw):null;}catch(_){return null;}};
 const distance=t=>{try{const p=mp.players.local,v=p.position;return t&&p.dimension===t.dimension&&[v.x,v.y,v.z].every(Number.isFinite)?Math.hypot(v.x-t.x,v.y-t.y,v.z-t.z):Infinity;}catch(_){return Infinity;}};
 const alive=()=>{try{return selected&&!!office&&!suspended&&isLocalPlayerAlive(mp.players.local)&&mp.players.local.dimension===office.dimension;}catch(_){return false;}};
 const at=t=>alive()&&!mp.players.local.vehicle&&distance(t)<=3;
 const free=()=>{try{const p=mp.players.local,t=p.isTypingInTextChat;return !isMenuOpen()&&!mp.gui.cursor.visible&&(typeof t==='function'?t.call(p):t)===false&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}catch(_){return false;}};
 function shiftOf(s,ended=false){
  if(!s||!hex(s.shiftId)||!same(point(s.office),office)||!date(s.startedAt)||s.state!==(ended?'ended':'active')||(ended?(!date(s.endedAt)||Date.parse(s.endedAt)<Date.parse(s.startedAt)):s.endedAt!==null))return null;
  return {shiftId:s.shiftId,office:point(s.office),state:s.state,startedAt:s.startedAt,endedAt:s.endedAt};
 }
 function taskOf(t,s,confirmedAt=now()){
  const p=point(t?.pickup),site=point(t?.site);
  if(!t||!hex(t.taskId)||t.shiftId!==s?.shiftId||typeof t.routeId!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(t.routeId)||
    typeof t.material!=='string'||t.material.trim()!==t.material||t.material.length<1||t.material.length>64||/[\x00-\x1f\x7f]/.test(t.material)||!p||!site||p.dimension!==office.dimension||site.dimension!==office.dimension||
    separation(p,office)<=6||separation(p,office)>100||separation(site,office)<=6||separation(site,office)>200||separation(p,site)<=6||separation(p,site)>150||
    !reward(t.reward)||!xp(t.xp)||!integer(t.buildSeconds,2,12)||!integer(t.remainingSeconds,0,3600))return null;
  return {taskId:t.taskId,shiftId:t.shiftId,routeId:t.routeId,material:t.material,pickup:p,site,reward:t.reward,xp:t.xp,buildSeconds:t.buildSeconds,remainingSeconds:t.remainingSeconds,confirmedAt};
 }
 const seconds=t=>Math.max(0,t.remainingSeconds-Math.ceil(Math.max(0,now()-t.confirmedAt)/1000));
 function snapshot(d,officeOpen=false,confirmedAt=now()){
  if(!d)return null;
  if(d.code==='offShift'&&!officeOpen||officeOpen&&d.code==='ready'&&d.shift===undefined&&d.task===undefined&&d.pickup===undefined)
    return {kind:'offShift',...(numberText(d.xp)?{xp:d.xp}:{}),...statuses(d)};
  if(officeOpen?d.code!=='ready':!['ready','carrying'].includes(d.code))return null;
  const shift=shiftOf(d.shift);if(!shift||!numberText(d.xp)||d.completed!==undefined&&!integer(d.completed,0,2147483647))return null;
  const completed=integer(d.completed,0,2147483647)?{completed:d.completed}:{};
  if(d.task){
   const task=taskOf(d.task,shift,confirmedAt);
   return task&&(officeOpen||d.code==='carrying')&&d.pickup===null?{kind:'carrying',shift,task,xp:d.xp,...completed,...statuses(d)}:null;
  }
  const pickup=point(d.pickup);
  return d.task===null&&d.code==='ready'&&pickup?.dimension===office.dimension&&separation(pickup,office)>6&&separation(pickup,office)<=100?{kind:'pickup',shift,pickup,xp:d.xp,...completed,...statuses(d)}:null;
 }
 function clearRoute(){const old=blip;blip=null;blipPoint=null;routeSet=false;try{old?.setRoute(false);}catch(_){}try{old?.destroy();}catch(_){}}
 function change(next){const old=state?.task?.site||state?.pickup,target=next?.task?.site||next?.pickup;if(!same(old,target)){clearRoute();retry=-Infinity;}state=next;}
 function recover(delay=1600,keepNotice=false){pending=null;offer=null;change(null);if(!keepNotice)notice=null;nextSync=now()+delay;}
 function recoverBuild(req){
  if(req?.action==='build'&&req.finishTerms&&req.finishTerms.characterId===selectedId){
   unknownBuild={...req.finishTerms,attempts:0,nextAt:now()+2000,until:now()+30000};
  }else if(req?.action==='receipt'&&unknownBuild){
   if(unknownBuild.attempts>=3||now()>=unknownBuild.until)unknownBuild=null;else unknownBuild.nextAt=now()+2000;
  }
  recover();
 }
 function reset(){office=null;selected=false;selectedId=null;unknownBuild=null;wasAlive=false;suspended=false;pending=null;offer=null;notice=null;report=null;change(null);clearRoute();nextSync=Infinity;lastSync=lastOffice=lastMutation=retry=-Infinity;}
 function route(){
  const target=state?.task?.site||state?.pickup;
  if(!presentation||!target||!alive()||state?.task&&seconds(state.task)<=0||notice?.kind==='paid'){clearRoute();return;}
  if(blip&&!same(blipPoint,target))clearRoute();
  if(!blip&&now()-retry>=3000){
   retry=now();try{blip=mp.blips.new(1,new mp.Vector3(target.x,target.y,target.z),{name:state.task?'Строительство • Участок':'Строительство • Материалы',color:1,shortRange:false,dimension:target.dimension});blipPoint=target;}catch(_){clearRoute();}
  }
  if(blip&&!routeSet&&blip.handle>0)try{if(typeof blip.setRoute==='function'){blip.setRoute(true);routeSet=true;}}catch(_){clearRoute();}
 }
 function request(action,...args){
  if(!alive()||pending||(action==='receipt'?!unknownBuild:!!unknownBuild))return false;
  const t=now(),last=['sync','receipt'].includes(action)?lastSync:action==='officeOpen'?lastOffice:lastMutation;
  if(t-last<1150)return false;
  const key='c'+t.toString(36)+'_'+(++seq).toString(36);
  pending={key,action,args,at:t,deadline:t+8000};
  if(action==='build'&&selectedId&&state?.task)pending.finishTerms={characterId:selectedId,shiftId:state.shift.shiftId,taskId:state.task.taskId,reward:state.task.reward,xp:state.task.xp};
  if(action==='receipt'){unknownBuild.attempts++;pending.deadline=Math.min(pending.deadline,unknownBuild.until);}
  if(['sync','receipt'].includes(action))lastSync=t;else if(action==='officeOpen')lastOffice=t;else lastMutation=t;
  try{mp.events.callRemote(NS+action,key,...args);return true;}catch(_){recoverBuild(pending);return false;}
 }
 function tick(){
  if(!alive()){
   if(wasAlive){recoverBuild(pending);report=null;clearRoute();}wasAlive=false;return false;
  }
  if(!wasAlive){wasAlive=true;nextSync=now();}
  if(pending&&now()>=pending.deadline)recoverBuild(pending);
  if(unknownBuild&&now()>=unknownBuild.until){unknownBuild=null;recover(0);}
  if(offer&&(now()>=offer.until||!at(office)))offer=null;
  if(notice&&now()>=notice.until)notice=null;
  if(state?.task&&seconds(state.task)<=0&&!pending){offer=null;change(null);nextSync=now();}
  if(!pending&&!offer&&!notice&&!isMenuOpen()){if(unknownBuild&&now()>=unknownBuild.nextAt)request('receipt',unknownBuild.shiftId,unknownBuild.taskId);else if(!unknownBuild&&now()>=nextSync)request('sync');}
  route();return true;
 }
 function readReport(d,req){
  const shift=shiftOf(d.shift,true),r=d.report;
  return shift?.shiftId===req.args[0]&&r&&integer(r.completed,0,2147483647)&&numberText(r.earned)&&numberText(r.xp)&&integer(r.seconds,0,Number.MAX_SAFE_INTEGER)?
   {completed:r.completed,earned:r.earned,xp:r.xp,seconds:r.seconds}:null;
 }
 mp.events.add(NS+'available',raw=>{
  const p=point(parse(raw)?.office);if(!p)return;
  if(office&&!same(office,p)){unknownBuild=null;recover(0);report=null;}
  office=p;nextSync=now();
 });
 mp.events.add('regal:characters:state',raw=>{const d=parse(raw);if(d?.status==='selected'){
  const id=typeof d.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(d.characterId)&&Number(d.characterId)<=2147483647?d.characterId:null;
  if(!selected)nextSync=now();
  if(selected&&selectedId!==id){unknownBuild=null;recover(0);report=null;}
  selectedId=id;selected=true;
 }});

 for(const n of ['regal:auth:open','regal:characters:open'])mp.events.add(n,reset);
 mp.events.add('regal:appearance:open',()=>{offer=null;});
 // Reject stale responses even if respawn reuses the same selected wrapper.
 // Keep only the exact pending settlement for a bounded read-only check.
 function retireLife(dead,actor){if(actor&&actor!==mp.players?.local)return;suspended=dead;recoverBuild(pending);report=null;wasAlive=false;clearRoute();}
 mp.events.add('playerDeath',actor=>retireLife(true,actor));
 mp.events.add('playerSpawn',actor=>retireLife(false,actor));
 mp.events.add(NS+'building',(key,raw)=>{
  if(!alive()||pending?.action!=='build'||pending.key!==key||now()>=pending.deadline||pending.build||state?.kind!=='carrying')return;
  const d=parse(raw),t=state.task;
  if(d?.taskId!==pending.args[1]||d.taskId!==t.taskId||d.durationMs!==t.buildSeconds*1000)return;
  pending.build={at:now(),durationMs:d.durationMs};pending.deadline=now()+d.durationMs+8000;
 });
 mp.events.add(NS+'result',(key,raw)=>{
  if(!pending||pending.key!==key||!alive()||now()>=pending.deadline)return;
  const req=pending;pending=null;const d=parse(raw);nextSync=now()+15000;
  if(req.action==='receipt'){
   const u=unknownBuild;
   if(!u||u.characterId!==selectedId||d?.code!=='receipt'||d.shiftId!==u.shiftId||d.taskId!==u.taskId||!['carrying','paid','expired'].includes(d.status)){recoverBuild(req);return;}
   if(d.status==='paid'){
    const r=d.receipt;
    if(!r||r.taskId!==u.taskId||r.reward!==u.reward||r.xp!==u.xp||!numberText(r.balanceAfter)||Number(r.balanceAfter)>Number.MAX_SAFE_INTEGER){recoverBuild(req);return;}
    notice={kind:'paid',reward:r.reward,xp:r.xp,nextPickup:false,until:now()+3500};clearRoute();
   }
   unknownBuild=null;nextSync=now();return;
  }
  if(!d||typeof d.code!=='string'||req.action==='build'&&d.code==='unavailable'){recoverBuild(req);return;}
  if(req.action==='sync'||req.action==='officeOpen'){
   const n=snapshot(d,req.action==='officeOpen',req.at);if(!n){recover();return;}
   change(n);if(req.action==='officeOpen'&&at(office)&&free())offer={until:now()+30000,kind:n.kind,shiftId:n.shift?.shiftId};return;
  }
  offer=null;
  if(req.action==='start'){
   // An existing shift can have an active material. Always recover via sync.
   if(['started','active'].includes(d.code)&&shiftOf(d.shift)){recover(0);return;}
   recover(1600);notice={kind:'error',code:['activityBusy','busy','position','unavailable'].includes(d.code)?d.code:'unavailable',until:now()+2000};return;
  }
  if(req.action==='pickup'&&['started','active'].includes(d.code)&&state?.kind==='pickup'){
   const t=taskOf(d.task,state.shift,req.at);
   if(t&&same(t.pickup,state.pickup)&&state.shift.shiftId===req.args[0]){change({kind:'carrying',shift:state.shift,task:t,xp:state.xp,...(integer(state.completed,0,2147483647)?{completed:state.completed}:{}),...statuses(d)});return;}
  }
  if(req.action==='build'&&['paid','replayed','expired'].includes(d.code)&&state?.task?.taskId===req.args[1]&&state.shift.shiftId===req.args[0]){
   const t=state.task,r=d.receipt;
   if(d.code!=='expired'&&(!r||r.taskId!==t.taskId||r.reward!==t.reward||r.xp!==t.xp||!numberText(r.balanceAfter))){recoverBuild(req);return;}
   const next=snapshot(d.next,false,req.at);
   // Never accept the just-completed material as a new active task.
   if(next?.task?.taskId===t.taskId||next?.shift&&next.shift.shiftId!==req.args[0]){recoverBuild(req);return;}
   change(next);if(!next)nextSync=now();
   if(d.code==='paid'){notice={kind:'paid',reward:r.reward,xp:r.xp,...(next?.shift?.shiftId===req.args[0]&&integer(next.completed,1,2147483647)?{completed:next.completed}:{}),nextPickup:next?.kind==='pickup',until:now()+3500};clearRoute();}
   return;
  }
  if(req.action==='end'&&['ended','replayed'].includes(d.code)){
   const r=readReport(d,req);if(!r){recover();return;}
   report=r;recover(0);return;
  }
  if(['tooSoon','interrupted','animationUnavailable','activityBusy','busy','position','unavailable'].includes(d.code)){
   recover(1600);notice={kind:'error',code:d.code,until:now()+2000};return;
  }
  recoverBuild(req);
 });
 function target(){return state?.kind==='carrying'&&seconds(state.task)>0?state.task.site:state?.kind==='pickup'?state.pickup:null;}
 function interaction(){
  if(!alive()||!state||pending||unknownBuild||offer||notice||report||!free())return null;
  return at(office)?'officeOpen':at(target())?(state.kind==='pickup'?'pickup':'build'):null;
 }
 const near=()=>!!interaction();
 function interact(expected){
  if(!tick())return false;const action=interaction();if(!action||expected!==undefined&&expected!==action)return false;
  if(action==='officeOpen')return request('officeOpen');
  return state.kind==='pickup'?request('pickup',state.shift.shiftId):request('build',state.shift.shiftId,state.task.taskId);
 }
 function choose(action){
  if(!offer||!alive()||!at(office)||now()>=offer.until||pending)return false;
  // The trusted native modal may own focus here; its own readiness and
  // zero-argument action checks are the responsibility of the CEF adapter.
  if(action==='start'&&offer.kind==='offShift'&&state?.kind==='offShift')return request('start');
  if(action==='end'&&offer.kind==='pickup'&&state?.kind==='pickup'&&offer.shiftId===state.shift.shiftId)return request('end',offer.shiftId);
  return false;
 }
 function sample(){
  if(!tick())return undefined;
  if(report)return {kind:'report',report:{...report},near:false};
  if(notice?.kind==='paid')return {kind:'paid',reward:notice.reward,xp:notice.xp,...(notice.completed!==undefined?{completed:notice.completed}:{}),nextPickup:notice.nextPickup===true,near:false};
  if(notice?.kind==='error')return {kind:'error',code:notice.code,near:false};
  if(!state)return {kind:'syncing',near:false};
  const meters=distance(target()),build=pending?.build;
  return {kind:build?'building':state.kind,near:!!near(),action:interaction()??undefined,officeNear:at(office),officeOpen:!!offer,route:routeSet,pending:pending?.action,
   ...(state.shift?{shift:{...state.shift,office:{...state.shift.office}}}:{}),...(numberText(state.xp)?{xp:state.xp}:{}),
   ...(state.task?{task:{...state.task,pickup:{...state.task.pickup},site:{...state.task.site},remainingSeconds:seconds(state.task)}}:{}),
   ...(Number.isFinite(meters)?{distance:Math.round(meters)}:{}),
   ...(build?{progress:Math.min(1,Math.max(0,(now()-build.at)/build.durationMs))}:{}),
   ...statuses(state)};
 }
 return Object.freeze({sample,near,interaction,interact,choose,suspendPresentation:()=>{presentation=false;clearRoute();retry=-Infinity;},resumePresentation:()=>{presentation=true;},atOffice:()=>at(office),closeOffice:()=>{offer=null;},closeReport:()=>{report=null;}});
};
