'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client.js');
// Separate closed profession; no offer, money or route is synthesized on the client.
module.exports=function installOrders(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now){
  const NS='regal:delivery:',UI='regal:deliveryWarehouseUI:',BUI='regal:deliveryBatchUI:';
  const types=new Set(['documents','food','parcel','fragile']),hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
  const routeId=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v),dollars=v=>typeof v==='string'&&/^[1-9][0-9]{0,15}$/.test(v)&&Number(v)<=Number.MAX_SAFE_INTEGER;
  const xp=v=>Number.isInteger(v)&&v>=1&&v<=100000,address=v=>typeof v==='string'&&v.length>=1&&v.length<=64;
  const point=v=>v&&[v.x,v.y,v.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(v.dimension)&&v.dimension>=0?{x:v.x,y:v.y,z:v.z,dimension:v.dimension}:null;
  const same=(a,b)=>a&&b&&a.x===b.x&&a.y===b.y&&a.z===b.z&&a.dimension===b.dimension;
  const ranks=new Set(['trainee','courier','senior','forwarder']);
  const validOffer=o=>o&&(o.scope===undefined||o.scope==='city'&&['documents','parcel'].includes(o.type))&&routeId(o.routeId)&&types.has(o.type)&&address(o.address)&&dollars(o.reward)&&xp(o.xp);
  const offerList=v=>Array.isArray(v)&&v.length<=4&&v.every(validOffer)&&new Set(v.map(o=>o.routeId)).size===v.length&&new Set(v.map(o=>o.type)).size===v.length;
  const remaining=v=>Number.isInteger(v)&&v>=0&&v<=86400;
  const validJob=j=>j&&hex(j.jobId)&&hex(j.shiftId)&&routeId(j.routeId)&&point(j.destination)&&types.has(j.type)&&address(j.address)&&dollars(j.reward)&&xp(j.xp)&&remaining(j.remainingSeconds);
  const unpack=j=>({jobId:j.jobId,shiftId:j.shiftId,routeId:j.routeId,destination:point(j.destination),address:j.address,type:j.type,reward:j.reward,xp:j.xp,remainingSeconds:j.remainingSeconds,confirmedAt:now()});
  const batchOffers=v=>Array.isArray(v)&&v.length<=2&&v.every(o=>o&&routeId(o.groupId)&&Number.isInteger(o.count)&&o.count>=3&&o.count<=5&&dollars(o.reward)&&Number.isInteger(o.xp)&&o.xp>=3&&o.xp<=500000)&&new Set(v.map(o=>o.groupId)).size===v.length;
  const validBatch=b=>b&&hex(b.batchId)&&Number.isInteger(b.total)&&b.total>=3&&b.total<=5&&Number.isInteger(b.paid)&&b.paid>=0&&Number.isInteger(b.expired)&&b.expired>=0&&Array.isArray(b.jobs)&&b.jobs.length>=1&&b.jobs.length===b.total-b.paid-b.expired&&b.jobs.every(j=>validJob(j)&&j.type==='parcel'&&j.shiftId===b.jobs[0].shiftId)&&new Set(b.jobs.map(j=>j.jobId)).size===b.jobs.length;
  const unpackBatch=b=>({batchId:b.batchId,total:b.total,paid:b.paid,expired:b.expired,jobs:b.jobs.map(unpack)});
  const counts=b=>({total:b.total,paid:b.paid,expired:b.expired});
  let initialSync=false,enabled=false,embeddedMap=false,roadLayer=null,selected=false,state=null,pending=null,nextSync=Infinity,seq=0,lastSync=-Infinity,lastOpen=-Infinity,lastMutation=-Infinity;
  let suspended=false;
  let unknownFinish=null; // one bounded, session-local read-only reconciliation
  let inventoryWatch=null; // native inventory only, never a CEF request or authoritative slot list
  let blip=null,blipPoint=null,routeSet=false,blipRetry=-Infinity,notice=null,mapPending=null;
  let browser=null,browserReady=false,ownsCursor=false,loadDeadline=0,displayOffers=[],displayBatches=[],displayRank=null,uiError='',browserMode=null;
  function clearBlip(){const old=blip;blip=null;blipPoint=null;routeSet=false;try{old?.setRoute?.(false);}catch(_){}try{old?.destroy();}catch(_){}}
  function distance(target){
    try{const p=mp.players.local,v=p?.position;if(!p||p.dimension!==target.dimension||![v?.x,v?.y,v?.z].every(Number.isFinite))return null;return Math.hypot(v.x-target.x,v.y-target.y,v.z-target.z);}catch(_){return null;}
  }
  function at(target){
    try{const p=mp.players.local,d=target&&distance(target);return isLocalPlayerAlive(p)&&!p.vehicle&&d!==null&&d!==false&&d<=3;}catch(_){return false;}
  }
  function free(){
    try{const p=mp.players.local,t=p?.isTypingInTextChat;return !isMenuOpen()&&!mp.gui.cursor.visible&&(typeof t==='function'?t.call(p):t)===false&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}catch(_){return false;}
  }
  function change(n){if(!same(state?.point,n?.point)||state?.kind!==n?.kind){mapPending=null;clearBlip();blipRetry=-Infinity;}state=n;}
  const readyState=p=>({kind:'warehouse',point:point(p)});
  const jobState=j=>({kind:'delivery',point:point(j.destination),job:unpack(j)});
  const batchSelection=b=>({kind:'batchSelect',point:null,batch:b});
  const batchDelivery=(b,j)=>({kind:'delivery',point:j.destination,job:j,batch:b});
  function applyBatch(b,choose=null){
    if(!validBatch(b))return false;
    const updated=unpackBatch(b),id=choose||(state?.batch?.batchId===b.batchId?state.job?.jobId:null),j=updated.jobs.find(x=>x.jobId===id&&x.remainingSeconds>0);
    change(j?batchDelivery(updated,j):batchSelection(updated));return true;
  }
  function chooseBatch(id,line){
    const b=state?.batch,j=b?.jobs.find(x=>x.jobId===line);
    if(hasExpired()||!b||b.batchId!==id||!j||seconds(j)<=0||distance(j.destination)===null||!isLocalPlayerAlive(mp.players?.local))return false;
    change(batchDelivery(b,j));notice=null;clearBlip();blipRetry=-Infinity;updateBlip();return true;
  }
  function decode(raw){try{if(typeof raw==='string'&&raw.length<=4096){const d=JSON.parse(raw);if(d&&typeof d.code==='string')return d;}}catch(_){}return null;}
  function close(){
    const old=browser;browser=null;browserReady=false;browserMode=null;displayOffers=[];displayBatches=[];displayRank=null;uiError='';loadDeadline=0;
    if(!old&&!ownsCursor)return;
    try{old?.destroy();}catch(_){}finally{focusMenu('delivery-warehouse',false);if(ownsCursor)mp.gui.cursor.show(false,false);ownsCursor=false;}
  }
  function cancelLookup(){const lookup=pending?.lookup;pending=null;if(lookup)lookup.callback(null);}
  function reset(){suspended=false;inventoryWatch=null;close();clearBlip();enabled=false;embeddedMap=false;roadLayer=null;selected=false;initialSync=false;state=null;cancelLookup();unknownFinish=null;notice=null;mapPending=null;nextSync=Infinity;lastSync=lastOpen=lastMutation=blipRetry=-Infinity;}
  function recover(req=pending){
    if(req?.settlement&&unknownFinish){
      if(unknownFinish.attempts>=3)unknownFinish=null;else unknownFinish.nextAt=now()+2000;
    }
    else if(req?.finishTerms)unknownFinish={...req.finishTerms,attempts:0,nextAt:now()+2000};
    close();change(null);if(notice?.kind!=='paid')notice=null;cancelLookup();nextSync=now()+2000;
  }
  function updateBlip(){
    const p=state?.point;if(hasExpired()||!p||['paid','damaged'].includes(notice?.kind)||mp.players?.local?.dimension!==p.dimension||!isLocalPlayerAlive(mp.players?.local)){clearBlip();return;}
    if(blip&&!same(p,blipPoint))clearBlip();
    if(!blip){
      if(now()-blipRetry<3000)return;blipRetry=now();
      try{blip=mp.blips.new(1,new mp.Vector3(p.x,p.y,p.z),{name:state.kind==='warehouse'?'Склад REGAL DELIVERY':'Получатель REGAL DELIVERY',color:5,shortRange:false,dimension:p.dimension});blipPoint=p;}catch(_){clearBlip();return;}
    }
    if(!routeSet&&blip?.handle>0)try{if(typeof blip.setRoute==='function'){blip.setRoute(true);routeSet=true;}}catch(_){clearBlip();blipRetry=now();}
  }
  function request(action,arg,line,batchId){
    if(!enabled||!selected||suspended||!isLocalPlayerAlive(mp.players?.local)||pending||(action==='settlement'?!unknownFinish:!!unknownFinish))return false;
    const read=action==='sync'||action==='settlement';
    const time=now(),last=read?lastSync:action==='open'?lastOpen:lastMutation;
    if(time-last<1150)return false;
    const key='w'+time.toString(36)+'_'+(++seq).toString(36);pending={key,action,arg,line,deadline:time+8000};
    if(action==='finish'||action==='batchFinish'){
      const j=state?.job,b=state?.batch;
      if(j)pending.finishTerms={jobId:j.jobId,shiftId:j.shiftId,reward:j.reward,xp:j.xp,batchId:b?.batchId??null,...(b?{progress:counts(b)}:{})};
    }
    if(action==='settlement'){pending.settlement=true;unknownFinish.attempts++;}
    if(read)lastSync=time;else if(action==='open')lastOpen=time;else lastMutation=time;
    try{mp.events.callRemote(NS+action,key,...(arg?[arg]:[]),...(line?[line]:[]),...(batchId?[batchId]:[]));return true;}catch(_){recover();return false;}
  }
  function draw(error=''){uiError=error;if(!browser||!browserReady)return;try{browser.call(UI+'state',JSON.stringify({offers:displayOffers,batches:displayBatches,rank:displayRank,error:uiError}));}catch(_){close();}}
  function open(d){
    if(!free()||!at(d.pickup)||!offerList(d.offers))return;
    displayRank=ranks.has(d.rank)?d.rank:null;
    displayBatches=batchOffers(d.batches)?d.batches.map(o=>({groupId:o.groupId,count:o.count,reward:o.reward,xp:o.xp})):[];
    displayOffers=d.offers.map(o=>({routeId:o.routeId,type:o.type,address:o.address,reward:o.reward,xp:o.xp,...(o.scope==='city'?{scope:'city'}:{})}));
    try{focusMenu('delivery-warehouse',true);browserMode='warehouse';browser=mp.browsers.new('http://package/regal/delivery-warehouse/index.html');browser.inputEnabled=true;browser.mouseInputEnabled=true;mp.gui.cursor.show(true,true);ownsCursor=true;loadDeadline=now()+10000;}
    catch(_){focusMenu('delivery-warehouse',false);close();}
  }
  const onFoot=()=>{try{const p=mp.players.local;return isLocalPlayerAlive(p)&&!p.vehicle&&state?.batch?.jobs.every(j=>seconds(j)>0&&distance(j.destination)!==null);}catch(_){return false;}};
  function drawBatch(){
    if(!browser||!browserReady||browserMode!=='batch'||!state?.batch)return;
    const b=state.batch,jobs=b.jobs.filter(j=>seconds(j)>0).map(j=>({jobId:j.jobId,address:j.address,reward:j.reward,xp:j.xp,remainingSeconds:seconds(j),distance:distance(j.destination),...(embeddedMap?{destination:j.destination}:{})}));
    const snapshot={batchId:b.batchId,...counts(b),jobs,selected:state.job?.jobId??null,nativeMap:typeof mp.game.ui.setPauseMenuActive==='function'};
    if(embeddedMap){snapshot.embeddedMap=true;if(roadLayer)snapshot.roadLayer=roadLayer;try{const p=mp.players.local,v=p.position,local=point({x:v.x,y:v.y,z:v.z,dimension:p.dimension});if(local)snapshot.mapPlayer=local;}catch(_){}}
    try{browser.call(BUI+'state',JSON.stringify(snapshot));}catch(_){close();}
  }
  function openBatch(){
    if(browser||pending||notice||!free()||!onFoot())return false;
    try{focusMenu('delivery-warehouse',true);browserMode='batch';browser=mp.browsers.new('http://package/regal/delivery-batch/index.html');browser.inputEnabled=true;browser.mouseInputEnabled=true;mp.gui.cursor.show(true,true);ownsCursor=true;loadDeadline=now()+10000;return true;}
    catch(_){focusMenu('delivery-warehouse',false);close();return false;}
  }
  mp.events.add(NS+'available',(flag,raw)=>{enabled=true;embeddedMap=flag===true;roadLayer=null;try{if(embeddedMap&&typeof raw==='string'&&raw.length<=1024)roadLayer=JSON.parse(raw);}catch(_){}nextSync=now();});
  mp.events.add('regal:characters:state',raw=>{try{if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw)?.status==='selected'){if(!selected)initialSync=true;selected=true;if(enabled)nextSync=now();}}catch(_){}});
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  mp.events.add('regal:appearance:open',close);
  // Local native death/spawn is a distinct interaction lifetime even when
  // the character does not change. Retain only the exact pending settlement
  // terms for a read-only reconciliation, never an old result or route.
  function retireLife(dead,actor){
    if(actor&&actor!==mp.players?.local)return;
    suspended=dead;inventoryWatch=null;recover();notice=null;
  }
  mp.events.add('playerDeath',actor=>retireLife(true,actor));
  mp.events.add('playerSpawn',actor=>retireLife(false,actor));
  mp.events.add('regal:jobs:officeResult',(_key,raw)=>{const d=decode(raw);if(enabled&&d&&['started','active','restored','ended','replayed'].includes(d.code))nextSync=now();});
  mp.events.add(NS+'handoff',(key,raw)=>{
    if(!enabled||!selected||!['finish','batchFinish'].includes(pending?.action)||pending.key!==key||pending.handoff||state?.kind!=='delivery')return;
    let d;try{if(typeof raw==='string'&&raw.length<=256)d=JSON.parse(raw);}catch(_){return;}
    if(d?.jobId!==(pending.action==='batchFinish'?pending.line:pending.arg)||d.jobId!==state.job.jobId||d.durationMs!==1400)return;
    pending.handoff=true;
  });
  function showDamage(id){
    if(!enabled||!selected||state?.kind!=='delivery'||state.job.type!=='fragile'||state.job.jobId!==id)return false;
    cancelLookup();close();change(null);notice={kind:'damaged',jobId:id,until:now()+3500};nextSync=now()+3500;return true;
  }
  mp.events.add(NS+'damaged',id=>{if(hex(id)&&showDamage(id))inventoryWatch?.(null);});
  mp.events.add(NS+'result',(key,raw)=>{
    if(!pending||pending.key!==key||!selected||!enabled||suspended||!isLocalPlayerAlive(mp.players?.local))return;
    const req=pending;pending=null;const d=decode(raw);
    if(req.action==='settlement'){
      const u=unknownFinish;
      if(!u||d?.code!=='settlement'||d.shiftId!==u.shiftId||d.jobId!==u.jobId||d.batchId!==u.batchId||
        !['active','paid','expired','damaged'].includes(d.status)) {recover(req);return;}
      if(d.status==='paid'){
        const r=d.receipt,p=d.progress,prior=u.progress;
        if(!r||r.jobId!==u.jobId||r.reward!==u.reward||r.xp!==u.xp){recover(req);return;}
        const validProgress=prior&&p&&p.total===prior.total&&Number.isInteger(p.paid)&&Number.isInteger(p.expired)&&
          p.paid>=prior.paid+1&&p.expired>=prior.expired&&p.paid+p.expired<=p.total;
        if(prior&&!validProgress){recover(req);return;}
        const progress=validProgress?counts(p):{};
        notice={kind:'paid',jobId:u.jobId,reward:r.reward,xp:r.xp,batchId:u.batchId,...progress,until:now()+3500};
      }
      unknownFinish=null;nextSync=now();return;
    }
    if(req.finishTerms&&(!d||d.code==='unavailable')){recover(req);return;}
    // Only confirmed sync results can request an inventory reread. Never infer
    // slots from a timeout, local deadline, missing result or delivery error.
    if(req.action==='sync'&&inventoryWatch&&d){
      if(d.code==='active'&&validJob(d.job))inventoryWatch([d.job.jobId]);
      else if(d.code==='batch'&&validBatch(d.batch))inventoryWatch(d.batch.jobs.map(j=>j.jobId));
      else if(['offShift','transportRequired'].includes(d.code)||d.code==='ready'&&point(d.pickup))inventoryWatch([]);
    }
    const first=req.action==='sync'&&initialSync;
    if(first&&d&&(['offShift','ready','transportRequired'].includes(d.code)||d.code==='active'&&validJob(d.job)||d.code==='batch'&&validBatch(d.batch)))initialSync=false;
    if(req.lookup){
      const {id,callback}=req.lookup;
      if(d?.code==='active'&&validJob(d.job)&&d.job.remainingSeconds>0&&d.job.jobId===id&&distance(d.job.destination)!==null&&isLocalPlayerAlive(mp.players?.local)){
        change(jobState(d.job));nextSync=now()+15000;
        const confirmed=state,confirmedAt=now();let used=false;
        callback({jobId:id,address:state.job.address},()=>{
          if(used||now()-confirmedAt>1000||!enabled||!selected||state!==confirmed||seconds(confirmed.job)<=0||distance(confirmed.point)===null||!isLocalPlayerAlive(mp.players?.local))return false;
          used=true;clearBlip();blipRetry=-Infinity;updateBlip();return !!blip;
        });return;
      }
      if(d?.code==='batch'&&validBatch(d.batch)){
        applyBatch(d.batch);nextSync=now()+15000;
        const b=state.batch,j=b.jobs.find(x=>x.jobId===id&&seconds(x)>0&&distance(x.destination)!==null);
        if(j&&isLocalPlayerAlive(mp.players?.local)){
          const confirmed=state,confirmedAt=now();let used=false;
          callback({jobId:id,address:j.address},()=>{
            if(used||now()-confirmedAt>1000||!enabled||!selected||state!==confirmed)return false;
            used=true;return chooseBatch(b.batchId,id)&&!!blip;
          });return;
        }
      }
      callback(null);
    }
    if(!d){recover();return;}nextSync=now()+15000;
    if(d.code==='offShift'){close();change(null);if(notice?.kind!=='paid')notice=null;return;}
    if(d.code==='transportRequired'){close();change(null);if(notice?.kind!=='paid')notice=null;if(req.action!=='sync')nextSync=now()+1200;return;}
    if(req.action==='sync'||req.action==='open'){
      if(d.code==='ready'&&point(d.pickup)){change(readyState(d.pickup));if(notice?.kind==='restored')notice=null;return;}
      if(d.code==='active'&&validJob(d.job)){change(jobState(d.job));close();
        if(first&&!req.lookup&&d.job.remainingSeconds>0)notice={kind:'restored',jobId:d.job.jobId,until:now()+8000};
        else if(notice?.kind==='restored'&&notice.jobId!==d.job.jobId)notice=null;
        return;}
      if(d.code==='batch'&&validBatch(d.batch)){applyBatch(d.batch);close();if(first&&!req.lookup)notice={kind:'batchRestored',until:now()+8000};else if(notice?.kind!=='batchRestored'&&notice?.kind!=='paid')notice=null;return;}
      if(req.action==='open'&&d.code==='offers'&&point(d.pickup)&&offerList(d.offers)){change(readyState(d.pickup));open(d);return;}
      if(d.code==='position')return;recover();return;
    }
    if(req.action==='batchStart'){
      if(['started','active'].includes(d.code)&&validBatch(d.batch)){applyBatch(d.batch);close();notice=null;openBatch();return;}
      if(['rankRequired','licenseRequired'].includes(d.code)){displayBatches=displayBatches.filter(o=>o.groupId!==req.arg);if(browser)draw(d.code);else nextSync=now();return;}
      if(['full','busy','invalid','position','missing','conflict','unavailable','recipientUnavailable','denied'].includes(d.code)){if(browser)draw(d.code);else nextSync=now();return;}
      recover();return;
    }
    if(req.action==='batchFinish'){
      const b=state?.batch,j=state?.job;
      if(!b||b.batchId!==req.arg||j?.jobId!==req.line){recover();return;}
      if(['paid','replayed','expired'].includes(d.code)){
        if(d.code!=='expired'&&(!d.receipt||d.receipt.jobId!==req.line||d.receipt.reward!==j.reward||d.receipt.xp!==j.xp)){recover();return;}
        if(d.batch!==undefined&&(!validBatch(d.batch)||d.batch.batchId!==req.arg||d.batch.total!==b.total||d.batch.jobs.some(x=>x.jobId===req.line)||d.batch.paid<b.paid+(d.code==='paid'||d.code==='replayed'?1:0)||d.batch.expired<b.expired)){recover();return;}
        let progress={...counts(b),paid:b.paid+(d.code==='paid'||d.code==='replayed'?1:0)};
        if(d.batch){progress=counts(d.batch);change(batchSelection(unpackBatch(d.batch)));}
        else{change(point(d.pickup)?readyState(d.pickup):null);if(!state)nextSync=now();}
        if(d.code==='paid'){notice={kind:'paid',jobId:req.line,reward:j.reward,xp:j.xp,batchId:b.batchId,...progress,until:now()+3500};clearBlip();}
        return;
      }
      if(d.code==='tooSoon'){notice={kind:'early',until:now()+2200};return;}
      if(['interrupted','animationUnavailable','recipientUnavailable'].includes(d.code)){notice={kind:d.code,until:now()+2200};return;}
      if(d.code==='position')return;recover();return;
    }
    if(req.action==='start'){
      if(['started','active'].includes(d.code)&&validJob(d.job)){change(jobState(d.job));close();return;}
      if(['rankRequired','licenseRequired'].includes(d.code)){displayOffers=displayOffers.filter(o=>o.routeId!==req.arg);displayRank=null;if(browser)draw(d.code);else nextSync=now();return;}
      if(['full','busy','invalid','position','missing','conflict','unavailable','recipientUnavailable','denied','monitorRequired'].includes(d.code)){if(browser)draw(d.code);else nextSync=now();return;}
      recover();return;
    }
    if(req.action==='finish'){
      if(d.code==='damaged'){showDamage(req.arg);return;}
      if(['paid','replayed','expired'].includes(d.code)){
        if(d.code!=='expired'&&(!d.receipt||d.receipt.jobId!==req.arg||!dollars(d.receipt.reward)||!xp(d.receipt.xp)||d.receipt.reward!==state?.job?.reward||d.receipt.xp!==state?.job?.xp)){recover();return;}
        const n=validJob(d.job)?jobState(d.job):point(d.pickup)?readyState(d.pickup):null;
        change(n);if(!n)nextSync=now();
        if(d.code==='paid'){notice={kind:'paid',jobId:req.arg,reward:d.receipt.reward,xp:d.receipt.xp,until:now()+3500};clearBlip();}
        return;
      }
      if(d.code==='tooSoon'&&state?.kind==='delivery'){notice={kind:'early',until:now()+2200};return;}
      if(['interrupted','animationUnavailable','recipientUnavailable','monitorRequired'].includes(d.code)&&state?.kind==='delivery'){notice={kind:d.code,until:now()+2200};return;}
      if(d.code==='position')return;recover();
    }
  });
  mp.events.add(UI+'ready',()=>{if(browser&&browserMode==='warehouse'&&!browserReady){browserReady=true;loadDeadline=0;draw();}});
  mp.events.add(UI+'start',(...args)=>{
    if(args.length!==1||!browser||browserMode!=='warehouse'||!browserReady||!displayOffers.some(o=>o.routeId===args[0])||state?.kind!=='warehouse'||!at(state.point))return;
    if(request('start',args[0]))try{browser.call(UI+'pending');}catch(_){close();}
  });
  mp.events.add(UI+'batchStart',(...args)=>{
    if(args.length!==1||!browser||browserMode!=='warehouse'||!browserReady||!displayBatches.some(o=>o.groupId===args[0])||state?.kind!=='warehouse'||!at(state.point))return;
    if(request('batchStart',args[0]))try{browser.call(UI+'pending');}catch(_){close();}
  });
  mp.events.add(BUI+'ready',()=>{if(browser&&browserMode==='batch'&&!browserReady){browserReady=true;loadDeadline=0;drawBatch();}});
  function selectFromBatch(map,args){
    if(args.length!==2||!browser||browserMode!=='batch'||!browserReady||!onFoot()||map&&typeof mp.game.ui.setPauseMenuActive!=='function')return;
    if(!chooseBatch(args[0],args[1]))return;
    close();if(map){mapPending={batchId:args[0],jobId:args[1],until:now()+2500};tryOpenMap();}
  }
  function tryOpenMap(){
    if(!mapPending)return;
    const target=mapPending;
    if(now()>=target.until||state?.batch?.batchId!==target.batchId||state.job?.jobId!==target.jobId||!onFoot()||!free()){mapPending=null;return;}
    if(routeSet){mapPending=null;try{mp.game.ui.setPauseMenuActive(true);}catch(_){}}
  }
  mp.events.add(BUI+'select',(...args)=>selectFromBatch(false,args));
  mp.events.add(BUI+'map',(...args)=>selectFromBatch(true,args));mp.events.add(BUI+'close',()=>{if(browserMode==='batch')close();});
  mp.events.add(UI+'close',()=>{if(browserMode==='warehouse')close();});mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
  function tick(){
    if(pending&&now()>=pending.deadline)recover();
    if(browser&&((browserMode==='batch'?!onFoot():!at(state?.point))||loadDeadline&&now()>=loadDeadline))close();
    if(notice&&now()>=notice.until)notice=null;
    // Rendering is independent of HUD sampling (e.g. CEF hidden or failed).
    // Remove presentation immediately, but retain the matching in-flight
    // mutation and saved terms until its correlated server result/timeout.
    if(hasExpired()){
      close();clearBlip();mapPending=null;
      if(notice?.kind!=='paid')notice=null;
      nextSync=Math.min(nextSync,now());
    }
    // The inventory is a modal and can hide HUD sampling. Only a native
    // inventory watcher permits these bounded reads while it is open.
    if(inventoryWatch&&enabled&&selected&&!pending&&!browser){
      if(unknownFinish&&now()>=unknownFinish.nextAt)request('settlement',unknownFinish.shiftId,unknownFinish.jobId,unknownFinish.batchId);
      else if(!unknownFinish&&now()>=nextSync)request('sync');
    }
  }
  mp.events.add('render',tick);
  const seconds=j=>Math.max(0,j.remainingSeconds-Math.floor(Math.max(0,now()-j.confirmedAt)/1000));
  const hasExpired=()=>!!(state?.batch?.jobs.some(j=>seconds(j)<=0)||state?.kind==='delivery'&&seconds(state.job)<=0);
  const resumeAvailable=()=>notice?.kind==='restored'&&state?.kind==='delivery'&&notice.jobId===state.job.jobId&&seconds(state.job)>0&&!pending&&!browser&&free()&&distance(state.point)!==null&&isLocalPlayerAlive(mp.players?.local);
  const canChoose=()=>!!state?.batch&&(!notice||notice.kind==='batchRestored')&&!pending&&!browser&&free()&&onFoot()&&(state.kind==='batchSelect'||!at(state.point));
  const near=()=>!hasExpired()&&(canChoose()||resumeAvailable()||!!state&&!notice&&!pending&&!browser&&(state.kind!=='delivery'||seconds(state.job)>0)&&free()&&at(state.point));
  function sample(){
    if(!enabled||!selected)return undefined;
    if(suspended||!isLocalPlayerAlive(mp.players?.local)){clearBlip();return undefined;}tick();
    if(unknownFinish){
      if(!pending&&!browser&&!isMenuOpen()&&now()>=unknownFinish.nextAt)
        request('settlement',unknownFinish.shiftId,unknownFinish.jobId,unknownFinish.batchId);
      return undefined;
    }
    const expired=hasExpired();
    if(!pending&&!browser&&!isMenuOpen()&&now()>=nextSync)request('sync');
    if(!expired){updateBlip();tryOpenMap();}
    // A verified payment is independent of remaining route availability.
    // The next action is projected from the current, unexpired server state,
    // never from the optimistic local expiry estimate.
    if(expired&&notice?.kind!=='paid')return undefined;
    if(notice?.kind==='damaged')return {kind:'damaged',jobId:notice.jobId,near:false};
    if(notice?.kind==='paid')return {kind:'paid',jobId:notice.jobId,reward:notice.reward,xp:notice.xp,nextWarehouse:!expired&&state?.kind==='warehouse',...(notice.total?{total:notice.total,paid:notice.paid,expired:notice.expired,nextBatch:!expired&&state?.kind==='batchSelect'&&state.batch.batchId===notice.batchId}:{}),near:false};
    if(!state)return undefined;
    if(state.kind==='warehouse')return {kind:'warehouse',near:near(),route:routeSet};
    if(state.kind==='batchSelect')return {kind:notice?.kind==='batchRestored'?'batchRestored':'batchSelect',...counts(state.batch),...(notice?.kind==='batchRestored'?{remainingSeconds:Math.min(...state.batch.jobs.map(seconds))}:{}),near:canChoose(),route:false};
    const j=state.job;
    if(notice?.kind==='restored'&&notice.jobId===j.jobId&&seconds(j)>0)return {kind:'restored',jobId:j.jobId,address:j.address,type:j.type,reward:j.reward,xp:j.xp,remainingSeconds:seconds(j),near:resumeAvailable(),route:routeSet};
    const meters=distance(state.point);
    return {kind:pending?.handoff?'handoff':['early','interrupted','animationUnavailable','recipientUnavailable','monitorRequired'].includes(notice?.kind)?notice.kind:'delivery',jobId:j.jobId,address:j.address,type:j.type,reward:j.reward,xp:j.xp,distance:meters===null?null:Math.round(meters),near:near(),route:routeSet,...(state.batch?{...counts(state.batch),chooseAddress:canChoose()}: {})};
  }
  sample.lookupParcel=(id,callback)=>{
    if(!hex(id)||typeof callback!=='function'||!request('sync'))return false;
    pending.lookup={id,callback};return true;
  };
  sample.watchInventory=fn=>{inventoryWatch=typeof fn==='function'?fn:null;};
  sample.near=near;
  sample.interact=()=>{if(resumeAvailable()){clearBlip();blipRetry=-Infinity;updateBlip();notice=null;return;}if(canChoose()){if(notice?.kind==='batchRestored')notice=null;openBatch();return;}if(near()){if(state.batch)request('batchFinish',state.batch.batchId,state.job.jobId);else request(state.kind==='warehouse'?'open':'finish',state.job?.jobId);}};
  return sample;
};
