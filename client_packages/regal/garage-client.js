'use strict';
module.exports=function installGarage(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,timing={set:(...args)=>setTimeout(...args),clear:id=>clearTimeout(id)}){
  const ns='regal:garage:',ui='regal:garageUI:';
  const id=(s,zero=false)=>typeof s==='string'&&(zero?/^(0|[1-9][0-9]{0,18})$/:/^[1-9][0-9]{0,18}$/).test(s)&&(s.length<19||s<='9223372036854775807');
  const states=['stored','active','busy','unavailable'];
  let point=null,browser=null,ready=false,ownsCursor=false,pending=null,queued=null,timer=null,loadTimer=null,buffer=null;
  let lastOpen=-Infinity,lastRemote=-Infinity,seq=0,current='0',next=null,rows=new Map();
  function near(){
    if(!point)return false;
    try{
      const p=mp.players.local,v=p?.position,typing=p?.isTypingInTextChat;
      return !!p&&!p.vehicle&&p.dimension===point.dimension&&(typeof typing==='function'?typing.call(p):typing)===false&&
        !mp.game.ui.isPauseMenuActive()&&[v?.x,v?.y,v?.z].every(Number.isFinite)&&
        (v.x-point.x)**2+(v.y-point.y)**2+(v.z-point.z)**2<=4**2;
    }catch(_err){return false;}
  }
  function deliver(data){
    const raw=JSON.stringify(data);
    if(ready&&browser)browser.call(ui+'state',raw);else buffer=raw;
  }
  function clearRequest(){if(timer!==null)timing.clear(timer);timer=null;pending=null;}
  function close(){
    clearRequest();
    if(queued!==null)timing.clear(queued);queued=null;
    if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    const old=browser;browser=null;ready=false;buffer=null;rows.clear();next=null;current='0';lastOpen=-Infinity;
    if(!old&&!ownsCursor)return;
    try{if(old)old.destroy();}finally{focusMenu('garage',false);if(ownsCursor)mp.gui.cursor.show(false,false);ownsCursor=false;}
  }
  function failed(){
    clearRequest();rows.clear();next=null;deliver({status:'unavailable'});
  }
  function request(action,arg,cursor,message){
    if(!browser||pending||queued!==null)return;
    const send=()=>{
      queued=null;
      if(!browser)return;
      if(!near()){failed();return;}
      const key='g'+now().toString(36)+'_'+(++seq).toString(36)+'_'+Math.random().toString(36).slice(2,9);
      pending={key,action,cursor,message};lastRemote=now();
      timer=timing.set(()=>{if(pending?.key===key)failed();},8000);
      try{mp.events.callRemote(ns+action,key,arg);}catch(_err){failed();}
    };
    const wait=1150-(now()-lastRemote);
    if(wait>0)queued=timing.set(send,wait);else send();
  }
  function list(cursor,message){request('list',cursor,cursor,message);}
  mp.events.add(ns+'point',raw=>{
    let p;try{if(typeof raw==='string'&&raw.length<=256)p=JSON.parse(raw);}catch(_err){}
    point=p&&[p.x,p.y,p.z].every(Number.isFinite)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0?p:null;
  });
  if(typeof mp.keys?.bind==='function')mp.keys.bind(0x47,false,()=>{
    try{
      if(browser){close();return;}
      if(!near()||isMenuOpen()||mp.gui.cursor.visible||now()-lastOpen<1000)return;
      lastOpen=now();mp.events.callRemote(ns+'requestOpen');
    }catch(_err){}
  });
  mp.events.add(ns+'open',()=>{
    if(browser||now()-lastOpen>8000||!near()||isMenuOpen()||mp.gui.cursor.visible)return;
    try{
      focusMenu('garage',true);
      browser=mp.browsers.new('http://package/regal/garage/index.html');
      browser.inputEnabled=true;browser.mouseInputEnabled=true;
      mp.gui.cursor.show(true,true);ownsCursor=true;
      loadTimer=timing.set(()=>{if(!ready)close();},10000);
      list('0');
    }catch(_err){focusMenu('garage',false);close();}
  });
  mp.events.add(ui+'ready',()=>{
    if(!browser||ready)return;
    ready=true;if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    if(buffer!==null){browser.call(ui+'state',buffer);buffer=null;}
  });
  mp.events.add(ui+'list',cursor=>{
    if(browser&&ready&&id(cursor,true)&&(cursor==='0'||cursor===next))list(cursor);
  });
  mp.events.add(ui+'action',(action,vehicleId,cursor)=>{
    if(!browser||!ready||!id(vehicleId)||cursor!==current)return;
    const state=rows.get(vehicleId);
    if((action==='spawn'&&state==='stored')||(action==='return'&&state==='active'))request(action,vehicleId,cursor);
  });
  mp.events.add(ns+'snapshot',(key,raw)=>{
    if(!browser||!pending||pending.key!==key||pending.action!=='list'||typeof raw!=='string'||raw.length>8192)return;
    let data;try{data=JSON.parse(raw);}catch(_err){failed();return;}
    const {cursor,message}=pending;
    if(data?.status!=='ready'||!Array.isArray(data.vehicles)||data.vehicles.length>25||
      (data.nextCursor!==null&&!id(data.nextCursor))){failed();return;}
    const seen=new Set(),vehicles=[];
    for(const v of data.vehicles){
      if(!id(v?.id)||seen.has(v.id)||typeof v.label!=='string'||!v.label.length||v.label.length>64||!states.includes(v.state)){failed();return;}
      seen.add(v.id);vehicles.push({id:v.id,label:v.label,state:v.state});
    }
    clearRequest();rows=new Map(vehicles.map(v=>[v.id,v.state]));current=cursor;next=data.nextCursor;
    deliver({status:'ready',vehicles,cursor,nextCursor:next,message});
  });
  const errors={denied:'Доступ не подтверждён.',busy:'Действие ещё выполняется.',unavailable:'Не удалось выполнить действие.',capacity:'Нет свободных мест для выдачи.'};
  mp.events.add(ns+'result',(key,code)=>{
    if(!browser||!pending||key!==pending.key||pending.action==='list')return;
    if(!['spawned','returned','already_active','stored','denied','busy','unavailable','capacity'].includes(code)){failed();return;}
    const cursor=pending.cursor;clearRequest();rows.clear();
    list(cursor,errors[code]);
  });
  mp.events.add(ui+'close',()=>{if(browser)close();});
  mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
  for(const event of ['regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(event,()=>{
    close();if(event!=='regal:appearance:open')point=null;
  });
  return ()=>near()&&!browser&&!isMenuOpen()&&!mp.gui.cursor.visible;
};
