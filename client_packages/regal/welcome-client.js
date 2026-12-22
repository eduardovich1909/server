'use strict';
module.exports=function installWelcome(mp,now=Date.now,bindKey=true) {
  let point=null, last=-Infinity;
  function nearby() {
    if(!point || !mp.keys || typeof mp.keys.bind!=='function')return false;
    try {
      const p=mp.players.local;
      if(!p || p.vehicle || p.isTypingInTextChat===true || mp.gui.cursor.visible || mp.gui.chat.active===true || mp.game.ui.isPauseMenuActive() || mp.game.ui.isTextChatActive?.()===true)return false;
      const v=p.position;
      return !!v && (v.x-point.x)**2+(v.y-point.y)**2+(v.z-point.z)**2<=3**2;
    } catch(_) { return false; }
  }
  mp.events.add('regal:welcome:point',raw=>{
    let p;
    try { if(typeof raw==='string' && raw.length<=128)p=JSON.parse(raw); } catch(_) { /* clear malformed point */ }
    point=p && [p.x,p.y,p.z].every(Number.isFinite)?p:null;
  });
  for(const event of ['regal:auth:open','regal:characters:open'])mp.events.add(event,()=>{point=null;last=-Infinity;});
  function claim(){
    const time=now();
    if(!nearby() || time-last<1000)return;
    last=time;mp.events.callRemote('regal:welcome:claim');
  }
  if(bindKey&&mp.keys && typeof mp.keys.bind==='function')mp.keys.bind(0x45,false,claim);
  nearby.claim=claim;
  return nearby;
};
