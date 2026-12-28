'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client.js');
module.exports=function installJobs(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,timing={set:(...a)=>setTimeout(...a),clear:id=>clearTimeout(id)},canMarkTrial=()=>false){
  const ns='regal:jobs:',ui='regal:jobsUI:',school='regal:school:';
  let enabled=false,selected=false,pending=null,requestType=null,requestTimer=null,loadTimer=null,browser=null,ready=false,ownsCursor=false,office=null,receivedAt=0,seq=0,last=-Infinity,lastSchool=-Infinity;
  let trial=false,construction=null,native=null,locations=[],schools=[],mode='directory',offerKey=null,embeddedMap=false,roadLayer=null;
  const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
  const point=p=>({x:p.x,y:p.y,z:p.z,dimension:p.dimension});
  function trialAllowed(expected=office){try{return validPoint(expected)&&canMarkTrial(expected)===true;}catch(_){return false;}}
  function alive(){try{const p=mp.players.local;return isLocalPlayerAlive(p);}catch(_){return false;}}
  function controlsFree(){try{const p=mp.players.local,t=p?.isTypingInTextChat;return alive()&&!isMenuOpen()&&!mp.gui.cursor.visible&&(typeof t==='function'?t.call(p):t)!==true&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}catch(_){return false;}}
  function at(p){try{const q=mp.players.local,v=q.position;return alive()&&!q.vehicle&&q.dimension===p.dimension&&[v?.x,v?.y,v?.z].every(Number.isFinite)&&Math.hypot(v.x-p.x,v.y-p.y,v.z-p.z)<=3;}catch(_){return false;}}
  function parseSchools(data,exam=false){
    if(!Array.isArray(data)||data.length>2)return null;const categories=new Set(),out=[];
    for(const entry of data){if(!entry||!['A','B'].includes(entry.category)||categories.has(entry.category)||!validPoint(entry.office)||exam&&typeof entry.licensed!=='boolean')return null;
      categories.add(entry.category);if(entry.office.dimension===mp.players.local.dimension)out.push({category:entry.category,office:point(entry.office),...(exam?{licensed:entry.licensed}:{})});}
    return out;
  }
  function clearRequest(){if(requestTimer!==null)timing.clear(requestTimer);requestTimer=null;pending=null;requestType=null;}
  function close(){
    clearRequest();if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    const old=browser;browser=null;ready=false;office=null;trial=false;construction=null;schools=[];mode='directory';offerKey=null;receivedAt=0;embeddedMap=false;roadLayer=null;
    if(!old&&!ownsCursor)return;
    try{old?.destroy();}catch(_){}finally{focusMenu('jobs',false);if(ownsCursor)mp.gui.cursor.show(false,false);ownsCursor=false;}
  }
  function clearNative(){const old=native;native=null;try{old?.blip?.destroy();}catch(_){}}
  function nativeAvailable(){return typeof mp.blips?.new==='function'&&typeof mp.Vector3==='function'&&typeof mp.game.ui.setPauseMenuActive==='function';}
  function validSession(p,atTime){return enabled&&selected&&alive()&&mp.players.local.dimension===p.dimension&&now()-atTime<=30000;}
  function reset(){clearNative();close();enabled=false;selected=false;locations=[];last=lastSchool=-Infinity;}
  function openBrowser(){
    receivedAt=now();try{focusMenu('jobs',true);browser=mp.browsers.new('http://package/regal/jobs/index.html');browser.inputEnabled=true;browser.mouseInputEnabled=true;mp.gui.cursor.show(true,true);ownsCursor=true;loadTimer=timing.set(()=>{if(!ready)close();},10000);}catch(_){focusMenu('jobs',false);close();}
  }
  function request(type){
    if(pending||browser||native||!selected||!enabled||!controlsFree())return;
    const t=now();if(t-(type==='exam'?lastSchool:last)<1150)return;
    const key=(type==='exam'?'s':'j')+t.toString(36)+'_'+(++seq).toString(36);pending=key;requestType=type;if(type==='exam')lastSchool=t;else last=t;
    requestTimer=timing.set(()=>{if(pending===key)clearRequest();},8000);
    try{mp.events.callRemote(type==='exam'?school+'officeOpen':ns+'request',key);}catch(_){clearRequest();}
  }
  mp.events.add(ns+'available',()=>{enabled=true;});
  mp.events.add(school+'locations',raw=>{try{if(typeof raw==='string'&&raw.length<=1024){const d=parseSchools(JSON.parse(raw));if(d)locations=d;}}catch(_){}});
  mp.events.add('regal:characters:state',raw=>{try{if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw)?.status==='selected')selected=true;}catch(_){}});
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  mp.events.add('regal:appearance:open',()=>{clearNative();close();});
  if(typeof mp.keys?.bind==='function')mp.keys.bind(0x72,false,()=>{if(browser||pending){close();return;}request('directory');});
  mp.events.add(ns+'result',(key,raw)=>{
    if(!pending||pending!==key||requestType!=='directory')return;clearRequest();
    if(!enabled||!selected||!controlsFree()||typeof raw!=='string'||raw.length>2048)return;
    let d;try{d=JSON.parse(raw);}catch(_){return;}
    if(d?.status!=='ready'||!Array.isArray(d.jobs)||d.jobs.length>2)return;
    const known=new Set();
    for(const entry of d.jobs){if(!entry||!['courier','trial-courier','construction'].includes(entry.id)||known.has(entry.id)||!validPoint(entry.id==='trial-courier'?entry.pickup:entry.office)||entry.id==='construction'&&typeof entry.uniform!=='boolean')return;known.add(entry.id);}
    if(known.has('trial-courier')&&(known.size!==1||d.roadLayer!==undefined||d.schools?.length))return;
    const entries=parseSchools(d.schools??[]);if(!entries)return;
    trial=known.has('trial-courier');const p=trial?d.jobs.find(e=>e.id==='trial-courier').pickup:d.jobs.find(e=>e.id==='courier')?.office,b=d.jobs.find(e=>e.id==='construction');office=p&&p.dimension===mp.players.local.dimension?point(p):null;construction=b&&b.office.dimension===mp.players.local.dimension?{office:point(b.office),uniform:b.uniform}:null;schools=entries;locations=entries;if(!office&&!construction&&!schools.length)return;
    embeddedMap=d.embeddedMap===true;roadLayer=embeddedMap&&d.roadLayer&&typeof d.roadLayer==='object'?d.roadLayer:null;mode='directory';openBrowser();
  });
  mp.events.add(school+'officeResult',(key,raw)=>{
    if(!pending||pending!==key||requestType!=='exam')return;clearRequest();
    if(!enabled||!selected||!controlsFree()||typeof raw!=='string'||raw.length>2048)return;
    let d;try{d=JSON.parse(raw);}catch(_){return;}
    if(d?.status!=='ready')return;const entries=parseSchools(d.schools,true);if(!entries?.length||entries.some(e=>!at(e.office)))return;
    schools=entries;office=null;construction=null;mode='exam';offerKey=key;openBrowser();
  });
  mp.events.add(ui+'ready',()=>{
    if(!browser||ready||!office&&!construction&&!schools.length)return;ready=true;if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    const snapshot={status:'ready',job:office?(trial?'trial-courier':'courier'):null,...(construction?{construction:{uniform:construction.uniform}}:{}),nativeMap:mode==='directory'&&nativeAvailable()&&(!trial||trialAllowed()),...(trial?{trialRouteEnabled:trialAllowed()}:{}),...(schools.length?{schools:schools.map(e=>({category:e.category,...(mode==='exam'?{licensed:e.licensed}:{})}))}:{}),...(mode==='exam'?{mode:'exam'}:{})};
    if(mode==='directory'&&embeddedMap&&(!trial||trialAllowed())){
      if(roadLayer)snapshot.roadLayer=roadLayer;
      snapshot.mapPoints=[...(office?[{id:'courier',label:trial?'Выдача посылки':'Курьер',...office}]:[]),...(construction?[{id:'construction',label:'Стройплощадка',...construction.office}]:[]),...schools.map(e=>({id:'school:'+e.category,label:'Автошкола '+e.category,...e.office}))];
      try{const p=mp.players.local,v=p.position,local={x:v.x,y:v.y,z:v.z,dimension:p.dimension};if(validPoint(local))snapshot.mapPlayer=local;}catch(_){}
    }
    try{browser.call(ui+'state',JSON.stringify(snapshot));}catch(_){close();}
  });
  function target(args){if(args.length===0&&office)return {point:office,name:trial?'Курьер • Выдача посылки':'Курьер • Офис REGAL DELIVERY',color:5,trial};if(args.length!==1)return null;if(args[0]==='construction'&&construction)return {point:construction.office,name:'Строитель • Стройплощадка',color:1};const e=schools.find(e=>e.category===args[0]);return e?{point:e.office,name:'Автошкола • Категория '+e.category,color:1}:null;}
  function denyTrial(){if(!trial||trialAllowed())return false;try{browser.call(ui+'state',JSON.stringify({status:'ready',job:'trial-courier',nativeMap:false,trialRouteEnabled:false}));}catch(_){close();}return true;}
  mp.events.add(ui+'mark',(...args)=>{
    if(!browser||!ready||mode!=='directory'||denyTrial())return;const t=target(args);if(!t)return;if(!validSession(t.point,receivedAt)){close();return;}
    try{mp.game.ui.setNewWaypoint(t.point.x,t.point.y);close();}catch(_){try{browser.call(ui+'state',JSON.stringify({status:'unavailable'}));}catch(_){close();}}
  });
  mp.events.add(ui+'map',(...args)=>{
    if(!browser||!ready||mode!=='directory'||!nativeAvailable()||denyTrial())return;const t=target(args);if(!t)return;if(!validSession(t.point,receivedAt)){close();return;}
    const atTime=receivedAt;close();clearNative();native={...t,at:atTime,deadline:now()+2000,blip:null,opening:false,seen:false};
  });
  mp.events.add(ui+'startExam',(...args)=>{
    if(args.length!==1||!browser||!ready||mode!=='exam'||!offerKey)return;
    const entry=schools.find(e=>e.category===args[0]&&e.licensed===false);if(!entry)return;
    if(!validSession(entry.office,receivedAt)||!at(entry.office)){close();return;}
    const key=offerKey;close();try{mp.events.callRemote(school+'officeStart',key,entry.category);}catch(_){}
  });
  mp.events.add('render',()=>{
    if(browser&&((mode==='exam'&&!schools.some(e=>at(e.office)))||mode==='directory'&&![(office||null),construction?.office,...schools.map(e=>e.office)].some(p=>p&&validSession(p,receivedAt))||now()-receivedAt>30000))close();
    if(!native)return;const n=native;
    try{if(n.trial&&!trialAllowed(n.point)||!validSession(n.point,n.at)||isMenuOpen()&&n.opening){clearNative();return;}
      if(n.opening){if(mp.game.ui.isPauseMenuActive())n.seen=true;else if(n.seen||now()>n.deadline)clearNative();return;}
      if(now()>n.deadline){clearNative();return;}if(!controlsFree())return;
      if(!n.blip)n.blip=mp.blips.new(1,new mp.Vector3(n.point.x,n.point.y,n.point.z),{name:n.name,color:n.color,shortRange:false,dimension:n.point.dimension});
      if(!n.blip||!Number.isFinite(n.blip.handle)||n.blip.handle<=0)return;n.blip.setDisplay(3);mp.game.ui.setPauseMenuActive(true);n.opening=true;n.deadline=now()+2000;n.seen=mp.game.ui.isPauseMenuActive()===true;
    }catch(_){clearNative();}
  });
  mp.events.add(ui+'close',()=>{if(browser)close();});mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
  const near=()=>enabled&&selected&&!browser&&!pending&&!native&&controlsFree()&&locations.some(e=>at(e.office));
  near.interact=()=>{if(near())request('exam');};return near;
};
