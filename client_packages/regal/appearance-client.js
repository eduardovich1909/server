'use strict';
module.exports=function installStyleClient(mp,makeCamera,makePreview,focusMenu=()=>{}){
  const n='regal:style:', ui='regal:styleUI:';
  let page=null,payload=null,ready=false,own=false,timer=null,draftId=null;
  const camera=makeCamera(mp);
  let flags={camera:false,preview:false};
  const reasons=new Set(['camera-api','camera-busy','camera-position','camera-create','camera-activate','camera-render','camera-aim','ped-stream','ped-create','ped-paint']);
  const preview=makePreview(mp,camera,(cam,canPreview,reason)=>{
    flags={camera:cam,preview:canPreview,...(!canPreview&&reasons.has(reason)?{reason}:{})};
    if(page&&ready)page.call(ui+'view',JSON.stringify(flags));
  });
  function close(notify){
    preview.stop(); flags={camera:false,preview:false};
    const wasOpen=!!page || !!payload; const old=page, draft=draftId;
    page=null;payload=null;ready=false;draftId=null;
    if(timer!==null)clearTimeout(timer); timer=null;
    try{if(old)old.destroy();}finally { focusMenu('appearance',false); if(own){own=false;mp.gui.cursor.show(false,false);}}
    if(notify && wasOpen){if(draft)mp.events.callRemote('regal:characters:cancelDraft',draft);else mp.events.callRemote(n+'cancel');}
  }
  function failed(){
    const creation=Boolean(draftId);
    close(true);
    mp.gui.chat.push(creation?'Regal: экран создания внешности недоступен. Выберите создание ещё раз.':'Regal: экран внешности недоступен. Повторите /style.');
  }
  function open(raw,creation=null){
    if(typeof raw!=='string'||raw.length>4096)return false;
    if(page){
      if(draftId!==creation)return false;
      payload=raw;
      if(ready){page.call(ui+'state',raw);try{const s=JSON.parse(raw);if(s.render&&s.look)preview.start(s.render,s.look);}catch{}}
      return true;
    }
    if(mp.gui.cursor.visible){
      if(creation)mp.events.callRemote('regal:characters:cancelDraft',creation);else mp.events.callRemote(n+'cancel');
      return false;
    }
    payload=raw;draftId=creation;
    try{
      focusMenu('appearance',true);
      page=mp.browsers.new('http://package/regal/appearance/index.html');
      page.inputEnabled=true; page.mouseInputEnabled=true;
      mp.gui.cursor.show(true,true); own=true;
      timer=setTimeout(()=>{if(!ready&&page)failed();},12000);
      return true;
    }catch{failed();return false;}
  }
  function openCreation(data){
    if(!data || typeof data.draftId!=='string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(data.draftId))return false;
    const {rev,look,options,render,draftId:id}=data;
    const raw=JSON.stringify({rev,look,options,render,mode:'creation'});
    if(raw.length>4096){mp.events.callRemote('regal:characters:cancelDraft',id);return false;}
    return open(raw,id);
  }
  mp.events.add(n+'open',raw=>open(raw));
  mp.events.add(ui+'ready',()=>{if(page&&!ready){
    ready=true;clearTimeout(timer);timer=null;page.call(ui+'state',payload);
    let s;try{s=JSON.parse(payload);}catch{return;}
    if(s.render&&s.look)preview.start(s.render,s.look);
  }});
  mp.events.add('entityStreamIn',entity=>preview.streamed(entity));
  mp.events.add(ui+'preview',raw=>{if(!page||!ready||typeof raw!=='string'||raw.length>1024)return;
    try{preview.update(JSON.parse(raw));}catch{}
  });
  mp.events.add(ui+'camera',(angle,zoom,area)=>{if(page&&ready&&flags.camera)camera.move(angle,zoom,area);});
  mp.events.add(ui+'save',(rev,raw)=>{
    if(!page||!ready||!Number.isInteger(rev)||rev<0||typeof raw!=='string'||raw.length>1024)return;
    if(draftId){if(rev===0)mp.events.callRemote('regal:characters:finish',draftId,raw);}
    else mp.events.callRemote(n+'save',rev,raw);
  });
  mp.events.add(ui+'cancel',()=>close(true));
  mp.events.add(n+'error',raw=>{if(!draftId&&page&&ready&&typeof raw==='string'&&raw.length<=128)page.call(ui+'error',raw);});
  mp.events.add(n+'close',()=>{if(!draftId)close(false);});
  mp.events.add('regal:creation:error',raw=>{if(draftId&&page&&ready&&typeof raw==='string'&&raw.length<=256)page.call(ui+'error',raw);});
  for(const name of ['regal:creation:close','regal:characters:open','regal:auth:open'])
    mp.events.add(name,()=>{if(draftId)close(false);});
  mp.events.add('browserLoadingFailed',which=>{if(page&&which===page)failed();});
  return {openCreation};
};
