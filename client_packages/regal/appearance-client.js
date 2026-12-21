'use strict';
module.exports=function installStyleClient(mp,makeCamera,makePreview,focusMenu=()=>{}){
  const n='regal:style:', ui='regal:styleUI:';
  let page=null,payload=null,ready=false,own=false,timer=null;
  const camera=makeCamera(mp);
  let flags={camera:false,preview:false};
  const preview=makePreview(mp,camera,(cam,canPreview)=>{
    flags={camera:cam,preview:canPreview};
    if(page&&ready)page.call(ui+'view',JSON.stringify(flags));
  });
  function close(notify){
    preview.stop(); flags={camera:false,preview:false};
    const wasOpen=!!page || !!payload; const old=page;
    page=null;payload=null;ready=false;
    if(timer!==null)clearTimeout(timer); timer=null;
    try{if(old)old.destroy();}finally { focusMenu('appearance',false); if(own){own=false;mp.gui.cursor.show(false,false);}}
    if(notify && wasOpen)mp.events.callRemote(n+'cancel');
  }
  function failed(){close(true);mp.gui.chat.push('Regal: экран внешности недоступен. Повторите /style.');}
  mp.events.add(n+'open',raw=>{
    if(typeof raw!=='string'||raw.length>4096)return;
    if(page){payload=raw;if(ready){page.call(ui+'state',raw);try{const s=JSON.parse(raw);if(s.render&&s.look)preview.start(s.render,s.look);}catch{}}return;}
    if(mp.gui.cursor.visible){mp.events.callRemote(n+'cancel');return;}
    payload=raw;
    try{
      focusMenu('appearance',true);
      page=mp.browsers.new('http://package/regal/appearance/index.html');
      page.inputEnabled=true; page.mouseInputEnabled=true;
      mp.gui.cursor.show(true,true); own=true;
      timer=setTimeout(()=>{if(!ready&&page)failed();},12000);
    }catch{failed();}
  });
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
    if(page&&ready&&Number.isInteger(rev)&&rev>=0&&typeof raw==='string'&&raw.length<=1024)mp.events.callRemote(n+'save',rev,raw);
  });
  mp.events.add(ui+'cancel',()=>close(true));
  mp.events.add(n+'error',raw=>{if(page&&ready&&typeof raw==='string'&&raw.length<=128)page.call(ui+'error',raw);});
  mp.events.add(n+'close',()=>close(false));
  mp.events.add('browserLoadingFailed',which=>{if(page&&which===page)failed();});
};
