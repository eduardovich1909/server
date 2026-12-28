'use strict';
// Closed RAGE transport for the existing CEF owner. Shared client entry may
// use interaction()/interact() in its sole E arbitration after native acceptance.
// This module never registers an E key, starts itself, or trusts client fuel data.
const {installRefuelBrowserOwner}=require('./refuel-browser-owner');
const {driverVehicle}=require('./hud-telemetry');
const {isLocalPlayerAlive}=require('./phone/native-client');
const NS='regal:refuel:',UI='regal:refuelUI:',MENU='refuel',MAX=4096;
const installed=new WeakSet();
const token=x=>typeof x==='string'&&x.length===32&&!/[^a-f0-9]/.test(x);
const char=x=>typeof x==='string'&&/^[1-9][0-9]{0,9}$/.test(x)&&!/\s/.test(x)&&Number(x)<=2147483647;
const point=x=>x&&[x.x,x.y,x.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(x.dimension)&&x.dimension>=0?Object.freeze({x:x.x,y:x.y,z:x.z,dimension:x.dimension}):null;
const dist=(a,b)=>a&&b&&a.dimension===b.dimension?Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z):Infinity;
function pointsOf(raw){
 try{if(typeof raw!=='string'||raw.length>16000)return [];const data=JSON.parse(raw);if(!Array.isArray(data)||data.length<1||data.length>64)return [];
  const out=[],seen=new Set();for(const d of data){const p=point(d?.point);if(!p||typeof d.id!=='string'||!/^[a-z][a-z0-9_.:-]{0,47}$/.test(d.id)||/\s/.test(d.id)||seen.has(d.id)||!Number.isFinite(d.radius)||d.radius<=0||d.radius>100||out.some(x=>dist(x.point,p)<=x.radius+d.radius))return [];seen.add(d.id);out.push(Object.freeze({id:d.id,point:p,radius:d.radius}));}return out;
 }catch(_err){return [];}
}
function installRefuelRageClient(mp,{clientUiAccepted,focusMenu,isMenuOpen,ownsFocus,now=Date.now,nextNonce}={}){
 if(clientUiAccepted!==true||!mp||installed.has(mp)||typeof mp.events?.add!=='function'||typeof mp.events.callRemote!=='function'||[focusMenu,isMenuOpen,ownsFocus,now].some(f=>typeof f!=='function')||(nextNonce!==undefined&&typeof nextNonce!=='function'))throw TypeError('Missing accepted closed RAGE refuel client');
 let selection=null,points=[],held=null,wire=null,serial=0;const used=new Set();
 const nonce=nextNonce||(()=> (++serial).toString(16).padStart(16,'0')+Array.from({length:16},()=>Math.floor(Math.random()*16).toString(16)).join(''));
 function controls(){try{const p=mp.players.local,t=p.isTypingInTextChat;return (typeof t==='function'?t.call(p):t)===false&&mp.gui.chat?.active!==true&&mp.game.ui.isPauseMenuActive()===false&&mp.game.ui.isTextChatActive?.()!==true;}catch(_err){return false;}}
 function sample(){
  try{const p=mp.players.local,selected=selection;if(!selected||!isLocalPlayerAlive(p)||!controls())return null;
   const d=driverVehicle(mp.game,p);if(!d||d.car.getSpeed()!==0||d.car.getIsEngineRunning()!==false||p.dimension!==d.car.dimension)return null;
   const first=point({...d.car.position,dimension:d.car.dimension}),x=points.find(a=>dist(a.point,first)<=a.radius),again=driverVehicle(mp.game,p),last=point({...d.car.position,dimension:d.car.dimension});
   if(!x||!again||mp.players.local!==p||selection!==selected||again.car!==d.car||again.carHandle!==d.carHandle||again.pedHandle!==d.pedHandle||!first||dist(first,last)!==0||d.car.getSpeed()!==0||d.car.getIsEngineRunning()!==false||!controls())return null;
   return {selected,player:p,car:d.car,carHandle:d.carHandle,pedHandle:d.pedHandle,station:x};
  }catch(_err){return null;}
 }
 function same(a,b){return !!a&&!!b&&a.selected===b.selected&&a.player===b.player&&a.car===b.car&&a.carHandle===b.carHandle&&a.pedHandle===b.pedHandle&&a.station===b.station;}
 function free(){try{return !held&&isMenuOpen()===false&&mp.gui.cursor.visible===false&&controls();}catch(_err){return false;}}
 function current(lease,admission){try{return held?.lease===lease&&held.admission===admission&&same(admission,sample())&&isMenuOpen()===true&&ownsFocus()===true&&held?.lease===lease;}catch(_err){return false;}}
 function acquire(admission){if(!free()||!same(admission,sample()))return null;const lease=Object.freeze({});held={lease,admission};try{focusMenu(MENU,true);if(current(lease,admission))return lease;}catch(_err){}release(lease,admission);return null;}
 function release(lease,admission){if(held?.lease!==lease||held.admission!==admission)return;held=null;try{focusMenu(MENU,false);}catch(_err){}}
 function remote(name,...args){mp.events.callRemote(NS+name,...args);return true;}
 function cutoff(w,notify){if(!w||w.closed)return;w.closed=true;if(wire===w)wire=null;if(notify)try{remote('cancel',w.nonce,w.generation);}catch(_err){} }
 function connect(input){
  if(wire||!current(input.lease,input.admission)||used.size>=MAX)throw Error('refuel scope');
  const n=nonce();if(!token(n)||used.has(n))throw Error('refuel nonce');used.add(n);
  const w={input,nonce:n,generation:null,closed:false};wire=w;
  try{remote('interact',n);}catch(err){cutoff(w,true);throw err;}
  const exact=g=>wire===w&&!w.closed&&token(g)&&g===w.generation&&current(input.lease,input.admission);
  return Object.freeze({ready:g=>{if(!exact(g))throw Error('refuel generation');return remote('ready',n,g);},command:(g,...args)=>{if(!exact(g))throw Error('refuel generation');return remote('command',n,g,...args);},close:()=>cutoff(w,true)});
 }
 const owner=installRefuelBrowserOwner(mp,{acquireFocus:acquire,isCurrent:current,releaseFocus:release,connect,now});
 function close(){owner.close();if(wire)cutoff(wire,true);}
 function reset(){close();points=[];selection=null;}
 mp.events.add(NS+'points',(raw,...args)=>{if(args.length||!selection)return;const next=pointsOf(raw);if(JSON.stringify(next)===JSON.stringify(points))return;close();points=next;});
 mp.events.add(NS+'admitted',(n,g,...args)=>{const w=wire;if(!w||w.nonce!==n||w.generation!==null||!token(g)||args.length)return;w.generation=g;if(!w.input.receive(UI+'bind',g))close();});
 mp.events.add(NS+'state',(n,g,raw,...args)=>{const w=wire;if(!w||w.nonce!==n||g!==w.generation||!token(g)||args.length)return;if(!w.input.receive(UI+'state',g,raw))close();});
 mp.events.add(NS+'refused',(n,...args)=>{const w=wire;if(w&&w.nonce===n&&w.generation===null&&!args.length){cutoff(w,false);w.input.retire(null);}});
 mp.events.add(NS+'invalidate',(n,g,...args)=>{const w=wire;if(w&&w.nonce===n&&token(g)&&g===w.generation&&!args.length){cutoff(w,false);w.input.retire(g);}});
 mp.events.add('regal:characters:state',raw=>{try{const d=JSON.parse(raw);if(d?.status==='selected'){if(!char(d.characterId)){reset();return;}if(d.characterId!==selection){reset();selection=d.characterId;}}}catch(_err){}});
 for(const n of ['regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(n,reset);
 mp.events.add('playerDeath',close);
 function interaction(){return free()?sample()?.station.id??null:null;}
 function interact(expected,...args){const s=free()?sample():null;return !args.length&&!!s&&s.station.id===expected&&owner.open(s);}
 installed.add(mp);return Object.freeze({interaction,interact,close});
}
module.exports={installRefuelRageClient};
