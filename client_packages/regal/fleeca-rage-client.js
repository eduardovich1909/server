'use strict';
// Passive read-only RAGE dispatcher. No new key, payment, raw identity or
// authority in CEF: global callbacks are untrusted navigation requests.
const {createFleecaClientOwner}=require('./fleeca/native-client');
const {createFleecaAvailabilityReceiver}=require('./fleeca/availability-client');
const NS='regal:fleeca:',UI='regal:fleecaUI:',installed=new WeakSet();
const token=v=>typeof v==='string'&&v.length===32&&!/[^a-f0-9]/.test(v);
function installFleecaRageClient(mp,{clientUiAccepted,focusMenu,isMenuOpen,ownsFocus,now=Date.now,nextNonce}={}){
 if(clientUiAccepted!==true||!mp||installed.has(mp)||typeof mp.events?.add!=='function'||typeof mp.events.callRemote!=='function'||[focusMenu,isMenuOpen,ownsFocus,now].some(f=>typeof f!=='function')||(nextNonce!==undefined&&typeof nextNonce!=='function'))return null;
 let selection=null,wire=null,retiredWire=null,serial=0;
 const nonce=nextNonce||(()=> (++serial).toString(16).padStart(16,'0')+Array.from({length:16},()=>Math.floor(Math.random()*16).toString(16)).join(''));
 function remote(name,...args){mp.events.callRemote(NS+name,...args);return true;}
 function controls(){try{return mp.gui.chat?.active!==true&&mp.game.ui.isTextChatActive?.()!==true&&mp.game.ui.isPauseMenuActive()===false;}catch(_){return false;}}
 const availability=createFleecaAvailabilityReceiver(mp,{clientUiAccepted:true,getSelectedGeneration:()=>selection,controlsAllowed:controls,now});
 const owner=createFleecaClientOwner(mp,{clientUiAccepted:true,focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration:()=>selection,getAvailability:availability.getAvailability,
  nextNonce:nonce,now,requestAdmission:n=>{
   if(wire||!controls())return false;
   const w={nonce:n,generation:null,endpoint:null,player:mp.players.local,selection};wire=w;
   const old=retiredWire;if(old&&old.player===w.player&&old.selection===w.selection)try{remote('cancel',old.nonce,old.generation);}catch(_){}
   if(wire!==w||mp.players.local!==w.player||selection!==w.selection||!controls())return false;
   return remote('interact',n);
  },
  forwardReady:(n,g)=>wire?.nonce===n&&wire.generation===g&&controls()&&remote('ready',n,g),
  forwardCommand:(n,g,action,revision)=>wire?.nonce===n&&wire.generation===g&&['close','refresh','recover'].includes(action)&&controls()&&remote('command',n,g,action,revision),
  onRetire:(n,g)=>{const w=wire;if(!w||w.nonce!==n||w.generation!==g)return;wire=null;retiredWire={nonce:n,generation:g,player:w.player,selection:w.selection};try{remote('cancel',n,g);}catch(_){}}
 });
 function close(){const w=wire;if(!w)return false;return w.endpoint?owner.close(w.endpoint.lease,w.endpoint.browser):owner.refuse(w.nonce);}
 function reset(){close();retiredWire=null;availability.reset();selection=null;}
 function exact(n,g){const w=wire;return w&&w.nonce===n&&token(g)&&w.generation===g&&w.endpoint?w:null;}
 mp.events.add(NS+'availability',(raw,...extra)=>{if(!extra.length&&selection)availability.receive(mp.players.local,selection,raw);});
 mp.events.add(NS+'admitted',(n,g,...extra)=>{
  const w=wire;if(extra.length||!w||w.nonce!==n||w.generation!==null||!token(g))return;
  // Owner rechecks the exact nonce, current native player, focus, selection
  // and fresh availability. Never adopt an endpoint from an event argument.
  const endpoint=owner.admit(n,g);if(!endpoint||wire!==w){if(wire===w){wire=null;try{remote('cancel',n,g);}catch(_){}}return;}
  w.generation=g;w.endpoint=endpoint;retiredWire=null;
 });
 mp.events.add(NS+'refused',(n,...extra)=>{const w=wire;if(!extra.length&&w?.nonce===n&&w.generation===null){wire=null;owner.refuse(n);}});
 mp.events.add(NS+'state',(n,g,raw,...extra)=>{const w=exact(n,g);if(!extra.length&&w)owner.deliver(w.endpoint.lease,w.endpoint.browser,UI+'state',g,raw);});
 mp.events.add(NS+'invalidate',(n,g,...extra)=>{const w=exact(n,g);if(!extra.length&&w){wire=null;owner.deliver(w.endpoint.lease,w.endpoint.browser,UI+'invalidate',g);}});
 mp.events.add('browserDomReady',(b,...extra)=>{if(!extra.length)owner.browserDomReady(b);});
 mp.events.add('browserLoadingFailed',(b,...extra)=>{if(!extra.length)owner.browserLoadingFailed(b);});
 // RAGE CEF global events do not prove which browser sent them. These are
 // limited to read-only navigation with exact private generation, after
 // observed own DOM readiness and native focus. They never call a mutation.
 mp.events.add(UI+'ready',(g,...extra)=>{const w=wire;if(!extra.length&&w?.endpoint&&g===w.generation&&controls())owner.ready(w.endpoint.lease,w.endpoint.browser,g);});
 mp.events.add(UI+'command',(g,action,revision,...extra)=>{const w=wire;if(!extra.length&&w?.endpoint&&g===w.generation&&['close','refresh','recover'].includes(action)&&controls())owner.command(w.endpoint.lease,w.endpoint.browser,g,action,revision);});
 mp.events.add('regal:characters:state',raw=>{
  try{const d=typeof raw==='string'&&raw.length<=8192?JSON.parse(raw):null;if(d?.status!=='selected')return;
   const id=d.characterId,epoch=d.backpackVisualEpoch??null;
   if(typeof id!=='string'||!/^[1-9][0-9]{0,9}$/.test(id)||/\s/.test(id)||Number(id)>2147483647||epoch!==null&&!token(epoch)){reset();return;}
   if(selection?.id===id&&selection.epoch===epoch)return;
   reset();selection=Object.freeze({id,epoch});
  }catch(_){}
 });
 for(const n of ['regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(n,reset);
 mp.events.add('playerDeath',()=>{close();retiredWire=null;availability.reset();});
 mp.events.add('render',()=>{
  if(!controls())close();availability.pulse();owner.pulse();
  // This is a read-only request for a new hint generation, not an
  // admission or UI action. Never send it inside another modal.
  try{if(!wire&&controls()&&isMenuOpen()===false&&mp.gui.cursor.visible===false){
   const g=availability.refreshRequest();if(g!==null){
    // A prior read-only cancel may have been lost. Repeat ONLY its exact
    // old nonce/generation, never the active/new endpoint. The server
    // independently checks both capabilities. Bounded by hint attempts.
    const old=retiredWire;if(old&&old.selection===selection&&old.player===mp.players.local)try{remote('cancel',old.nonce,old.generation);}catch(_){}
    remote('refreshAvailability',g);
   }
  }}catch(_){}
 });
 installed.add(mp);
 return Object.freeze({interaction:()=>controls()?owner.interaction():null,interact:(expected,...extra)=>!extra.length&&controls()&&!!owner.interact(expected),close});
}
module.exports={installFleecaRageClient};
