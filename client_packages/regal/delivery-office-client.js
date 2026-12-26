'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client.js');
// Server-confirmed office; E is dispatched in the shared entry point, not bound twice.
module.exports=function installDeliveryOffice(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,timing={set:(...a)=>setTimeout(...a),clear:id=>clearTimeout(id)}){
  const ns='regal:jobs:',ui='regal:deliveryOfficeUI:';
  let selected=false,office=null,browser=null,ownsCursor=false,ready=false,state=null,pending=null,requestTimer=null,loadTimer=null,lastOpen=-Infinity,lastMutation=-Infinity,seq=0;
  const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(p.dimension)&&p.dimension>=0;
  const validShift=s=>s&&typeof s.shiftId==='string'&&/^[0-9a-f]{32}$/.test(s.shiftId)&&['walk','scooter','van'].includes(s.transport)&&['active','ended'].includes(s.state)&&typeof s.startedAt==='string'&&Number.isFinite(Date.parse(s.startedAt))&&(s.state==='active'?s.endedAt===null:typeof s.endedAt==='string'&&Number.isFinite(Date.parse(s.endedAt)));
  const uniformFields=d=>['available','worn','unavailable'].includes(d?.uniformStatus)?{uniformStatus:d.uniformStatus}:{};
  const rankLabels={trainee:'Стажёр',courier:'Курьер',senior:'Старший курьер',forwarder:'Экспедитор'};
  const digits=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,99})$/.test(v);
  function serviceFields(d){
    const s=d?.service,r=s?.rank;
    if(!s||!digits(s.xp)||!r||!Object.prototype.hasOwnProperty.call(rankLabels,r.id)||r.label!==rankLabels[r.id]||r.level!==Object.keys(rankLabels).indexOf(r.id)+1||
      !digits(r.minXp)||!(r.nextXp===null&&r.level===4||digits(r.nextXp)&&r.level<4)||typeof s.scooter!=='boolean'||typeof s.van!=='boolean'||typeof s.assigned!=='boolean'||typeof s.transportAvailable!=='boolean')return {};
    const xp=BigInt(s.xp),min=BigInt(r.minXp),next=r.nextXp===null?null:BigInt(r.nextXp);
    if((r.level===1?min!==0n:min<=0n)||xp<min||next!==null&&(next<=min||xp>=next)||
      !s.transportAvailable&&(s.scooter||s.van||s.assigned)||s.van&&r.level!==4)return {};
    return {service:{xp:s.xp,rank:{id:r.id,label:r.label,level:r.level,minXp:r.minXp,nextXp:r.nextXp},scooter:s.scooter,van:s.van,assigned:s.assigned,transportAvailable:s.transportAvailable}};
  }
  const validReport=r=>r&&Number.isSafeInteger(r.deliveries)&&r.deliveries>=0&&Number.isSafeInteger(r.seconds)&&r.seconds>=0&&[r.earned,r.xp].every(v=>typeof v==='string'&&/^[0-9]{1,30}$/.test(v));
  function near(){
    try{const p=mp.players.local,v=p?.position;return !!(selected&&office&&isLocalPlayerAlive(p)&&!p.vehicle&&p.dimension===office.dimension&&[v?.x,v?.y,v?.z].every(Number.isFinite)&&(v.x-office.x)**2+(v.y-office.y)**2+(v.z-office.z)**2<=9);}
    catch(_){return false;}
  }
  function free(){
    try{const p=mp.players.local,t=p?.isTypingInTextChat;return !isMenuOpen()&&!mp.gui.cursor.visible&&(typeof t==='function'?t.call(p):t)===false&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}
    catch(_){return false;}
  }
  function clearRequest(){if(requestTimer!==null)timing.clear(requestTimer);requestTimer=null;pending=null;}
  function close(){
    clearRequest();if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;
    const old=browser;browser=null;state=null;ready=false;
    if(!old&&!ownsCursor)return;
    try{old?.destroy();}catch(_){}finally{focusMenu('delivery-office',false);if(ownsCursor)mp.gui.cursor.show(false,false);ownsCursor=false;}
  }
  function reset(){close();selected=false;office=null;lastOpen=lastMutation=-Infinity;}
  function draw(d){state=d;if(ready&&browser)try{browser.call(ui+'state',JSON.stringify(state));}catch(_){close();}}
  function request(action,arg){
    if(pending||!near())return false;
    const opening=action==='officeOpen';
    if(now()-(opening?lastOpen:lastMutation)<1150){
      if(browser&&ready)try{browser.call(ui+'cooldown');}catch(_){close();}
      return false;
    }
    const key='o'+now().toString(36)+'_'+(++seq).toString(36);
    pending={key,action};if(opening)lastOpen=now();else lastMutation=now();requestTimer=timing.set(()=>{if(pending?.key===key){clearRequest();if(browser)close();}},8000);
    try{mp.events.callRemote(ns+action,key,...(arg?[arg]:[]));return true;}catch(_){clearRequest();if(browser)close();return false;}
  }
  mp.events.add(ns+'officeLocation',raw=>{
    let p;try{if(typeof raw==='string'&&raw.length<=256)p=JSON.parse(raw);}catch(_){}
    office=validPoint(p)?{x:p.x,y:p.y,z:p.z,dimension:p.dimension}:null;
  });
  mp.events.add('regal:characters:state',raw=>{try{if(typeof raw==='string'&&raw.length<=8192&&JSON.parse(raw)?.status==='selected')selected=true;}catch(_){}});
  for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
  mp.events.add('regal:appearance:open',close);
  mp.events.add('render',()=>{if(browser&&!near())close();});
  mp.events.add(ns+'officeResult',(key,raw)=>{
    if(!pending||pending.key!==key)return;
    const action=pending.action;clearRequest();if(!near()){close();return;}
    let d;try{if(typeof raw==='string'&&raw.length<=2048)d=JSON.parse(raw);}catch(_){}
    if(!d||typeof d.code!=='string'){close();return;}
    if(action==='officeOpen'){
      if(!free())return;
      if(d.code==='ready'&&(d.shift===null||(validShift(d.shift)&&d.shift.state==='active')))state={code:'ready',shift:d.shift,...(d.ordersReady===true?{ordersReady:true}:{}),...uniformFields(d),...serviceFields(d)};
      else if(d.code==='unavailable')state={code:'notReady',shift:null};
      else return;
      try{focusMenu('delivery-office',true);browser=mp.browsers.new('http://package/regal/delivery-office/index.html');browser.inputEnabled=true;browser.mouseInputEnabled=true;mp.gui.cursor.show(true,true);ownsCursor=true;loadTimer=timing.set(()=>{if(!ready)close();},10000);}
      catch(_){focusMenu('delivery-office',false);close();}return;
    }
    if(!browser||!ready)return;
    if(d.code==='unavailable'){draw({code:'notReady',shift:null});return;}
    if((action==='officeStart'&&['started','active'].includes(d.code)||action==='officeRestore'&&['restored','ready'].includes(d.code))&&validShift(d.shift)&&d.shift.state==='active'){draw({code:d.code,shift:d.shift,...(d.ordersReady===true?{ordersReady:true}:{}),...uniformFields(d),...serviceFields(d)});return;}
    if(action==='officeEnd'&&['ended','replayed'].includes(d.code)&&validShift(d.shift)&&d.shift.state==='ended'&&validReport(d.report)){draw({code:d.code,shift:d.shift,report:d.report,...serviceFields(d)});return;}
    if(['activityBusy','busy','invalid','denied','conflict','licenseRequired','rankRequired','returnRequired','transportRequired','capacity','blocked','occupied','returnPending'].includes(d.code)){draw({code:d.code,shift:state?.shift??null,...(state?.ordersReady?{ordersReady:true}:{}),...uniformFields(state),...serviceFields(d)});return;}
    close();
  });
  mp.events.add(ui+'ready',()=>{if(!browser||ready||!state)return;ready=true;if(loadTimer!==null)timing.clear(loadTimer);loadTimer=null;draw(state);});
  mp.events.add(ui+'start',(...args)=>{
    const mode=args.length===0?'walk':args.length===1?args[0]:null;
    if(!browser||!ready||state?.shift||!['ready','activityBusy','invalid','denied','conflict','licenseRequired','rankRequired','capacity','blocked','busy','occupied'].includes(state?.code)||
      !(mode==='walk'||['scooter','van'].includes(mode)&&state?.service?.[mode]===true))return;
    if(request('officeStart',mode))try{browser.call(ui+'pending');}catch(_){close();}
  });
  mp.events.add(ui+'restore',(...args)=>{
    if(args.length||!browser||!ready||state?.shift?.state!=='active'||state.shift.transport==='walk'||state?.service?.[state.shift.transport]!==true||state.service.assigned)return;
    if(request('officeRestore',state.shift.shiftId))try{browser.call(ui+'pending');}catch(_){close();}
  });
  mp.events.add(ui+'end',(...args)=>{if(args.length||!browser||!ready||state?.shift?.state!=='active'||state.shift.transport!=='walk'&&state.service?.transportAvailable!==true)return;if(request('officeEnd',state.shift.shiftId))try{browser.call(ui+'pending');}catch(_){close();}});
  mp.events.add(ui+'close',()=>{if(browser)close();});
  mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
  const sample=()=>near()&&free();
  sample.interact=()=>{if(sample())request('officeOpen');};
  return sample;
};
