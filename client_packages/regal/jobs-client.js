'use strict';
module.exports=function installJobs(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,timing={set:(...a)=>setTimeout(...a),clear:id=>clearTimeout(id)}){
  const ns='regal:jobs:',ui='regal:jobsUI:';
  let enabled=false,selected=false,pending=null,requestTimer=null,loadTimer=null,browser=null,ready=false,ownsCursor=false,office=null,receivedAt=0,seq=0,last=-Infinity;
  let native=null;
  const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
  function alive(){try{const p=mp.players.local;return p&&Number.isFinite(p.health)&&p.health>0;}catch(_){return false;}}
  function controlsFree(){try{const p=mp.players.local,t=p?.isTypingInTextChat;return alive()&&!isMenuOpen()&&!mp.gui.cursor.visible&&(typeof t==='function'?t.call(p):t)!==true&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}catch(_){return false;}}
  function clearRequest(){if(requestTimer!==null)timing.clear(requestTimer);requestTimer=null;pending=null;}
  function close(){
    clearRequest();if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    const old=browser;browser=null;ready=false;office=null;receivedAt=0;
    if(!old&&!ownsCursor)return;
    try{old?.destroy();}catch(_){}finally{focusMenu('jobs',false);if(ownsCursor)mp.gui.cursor.show(false,false);ownsCursor=false;}
  }
  function clearNative(){
    const old=native;native=null;
    try{old?.blip?.destroy();}catch(_){}
  }
  function nativeAvailable(){return typeof mp.blips?.new==='function'&&typeof mp.Vector3==='function'&&typeof mp.game.ui.setPauseMenuActive==='function';}
  function validSession(point,at){return enabled&&selected&&alive()&&mp.players.local.dimension===point.dimension&&now()-at<=30000;}
  function reset(){clearNative();close();enabled=false;selected=false;last=-Infinity;}
  mp.events.add(ns+'available',()=>{enabled=true;});
  mp.events.add('regal:characters:state',raw=>{try{if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw)?.status==='selected')selected=true;}catch(_){}});
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  mp.events.add('regal:appearance:open',()=>{clearNative();close();});
  if(typeof mp.keys?.bind==='function')mp.keys.bind(0x72,false,()=>{
    if(browser||pending){close();return;}
    if(native)return;
    if(!enabled||!selected||!controlsFree()||now()-last<1150)return;
    const key='j'+now().toString(36)+'_'+(++seq).toString(36);pending=key;last=now();
    requestTimer=timing.set(()=>{if(pending===key)clearRequest();},8000);
    try{mp.events.callRemote(ns+'request',key);}catch(_){clearRequest();}
  });
  mp.events.add(ns+'result',(key,raw)=>{
    if(!pending||pending!==key)return;
    clearRequest();if(!enabled||!selected||!controlsFree()||typeof raw!=='string'||raw.length>2048)return;
    let d;try{d=JSON.parse(raw);}catch(_){return;}
    if(d?.status!=='ready'||!Array.isArray(d.jobs)||d.jobs.length!==1||d.jobs[0]?.id!=='courier'||!validPoint(d.jobs[0].office))return;
    const point=d.jobs[0].office;if(mp.players.local.dimension!==point.dimension)return;
    office={x:point.x,y:point.y,z:point.z,dimension:point.dimension};receivedAt=now();
    try{
      focusMenu('jobs',true);browser=mp.browsers.new('http://package/regal/jobs/index.html');
      browser.inputEnabled=true;browser.mouseInputEnabled=true;mp.gui.cursor.show(true,true);ownsCursor=true;
      loadTimer=timing.set(()=>{if(!ready)close();},10000);
    }catch(_){focusMenu('jobs',false);close();}
  });
  mp.events.add(ui+'ready',()=>{if(!browser||ready||!office)return;ready=true;if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;try{browser.call(ui+'state',JSON.stringify({status:'ready',job:'courier',nativeMap:nativeAvailable()}));}catch(_){close();}});
  mp.events.add(ui+'mark',(...args)=>{
    if(args.length||!browser||!ready||!office)return;
    const p=mp.players.local;if(!enabled||!selected||!alive()||p.dimension!==office.dimension||now()-receivedAt>30000){close();return;}
    try{mp.game.ui.setNewWaypoint(office.x,office.y);close();}catch(_){try{browser.call(ui+'state',JSON.stringify({status:'unavailable'}));}catch(_){close();}}
  });
  // The Figma raster is decorative, not a geographical projection. Only the
  // native map gets a real, selectable marker, from the correlated directory.
  mp.events.add(ui+'map',(...args)=>{
    if(args.length||!browser||!ready||!office||!nativeAvailable())return;
    if(!validSession(office,receivedAt)){close();return;}
    const point=office,at=receivedAt;
    close();clearNative();
    native={point,at,deadline:now()+2000,blip:null,opening:false,seen:false};
  });
  mp.events.add('render',()=>{
    if(!native)return;
    const n=native;
    try{
      if(!validSession(n.point,n.at)||isMenuOpen()&&n.opening){clearNative();return;}
      if(n.opening){
        if(mp.game.ui.isPauseMenuActive())n.seen=true;
        else if(n.seen||now()>n.deadline)clearNative();
        return;
      }
      if(now()>n.deadline){clearNative();return;}
      // The shared modal lock releases on render; never steal another modal.
      if(!controlsFree())return;
      if(!n.blip)n.blip=mp.blips.new(1,new mp.Vector3(n.point.x,n.point.y,n.point.z),{name:'Курьер • Офис REGAL DELIVERY',color:5,shortRange:false,dimension:n.point.dimension});
      if(!n.blip||!Number.isFinite(n.blip.handle)||n.blip.handle<=0)return;
      n.blip.setDisplay(3);
      mp.game.ui.setPauseMenuActive(true);
      n.opening=true;n.deadline=now()+2000;
      n.seen=mp.game.ui.isPauseMenuActive()===true;
    }catch(_){clearNative();}
  });
  mp.events.add(ui+'close',()=>{if(browser)close();});
  mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
};
