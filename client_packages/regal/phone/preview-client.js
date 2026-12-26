'use strict';
// Real Arrow Up entry for the explicitly installed private read-only server.
// The global CEF action event is ONLY a local, untrusted navigation request.
// Never pass it to the provenance-requiring native owner's command() or to
// the trusted phone mutation/presentation lifecycle.
const {createPhoneClientOwner}=require('./native-client');
const {parse,token}=require('./state-wire');
const NS='regal:phonePreview:',UI='regal:phoneUI:',LIFE=60000,WAIT=8000;
module.exports=function install(mp,{focusMenu,isMenuOpen,ownsFocus,now=Date.now}={}){
 if(!mp?.players||[mp.keys?.bind,mp.events?.add,mp.events?.callRemote,mp.browsers?.new,mp.gui?.cursor?.show,mp.game?.ui?.isPauseMenuActive,focusMenu,isMenuOpen,ownsFocus,now].some(f=>typeof f!=='function'))return null;
 let request=null,active=null,counter=0,owner;
 const clock=()=>{const t=now();return Number.isSafeInteger(t)&&t>=0?t:null;};
 const alive=()=>{try{return mp.players.local.health>0&&mp.game.ui.isPauseMenuActive()===false;}catch(_){return false;}};
 const valid=a=>{const t=clock();return !!a&&active===a&&t!==null&&t>=a.at&&t-a.at<LIFE&&alive();};
 const close=()=>{request=null;const a=active;if(!a)return;active=null;if(a.opened)owner.close(a.opened.lease,a.opened.endpoint);};
 const show=(a,s)=>{
  if(!valid(a)||!a.opened)return false;
  const frame={...s,seq:a.seq+1};
  if(!parse(JSON.stringify(frame))||!owner.deliver(a.opened.lease,a.opened.endpoint,UI+'state',a.g,JSON.stringify(frame))){close();return false;}
  a.seq=frame.seq;a.state=frame;return true;
 };
 owner=createPhoneClientOwner(mp,{clientUiAccepted:true,focusMenu,isMenuOpen,ownsFocus,getSelectedGeneration:()=>active?.selection,canUsePhone:()=>valid(active),now,
  onReady:(lease,b)=>{const a=active;if(!a||a.opened?.lease!==lease||a.opened.endpoint!==b)return false;
   return owner.deliver(lease,b,UI+'bind',a.g)&&show(a,{kind:'lock'});},
  // Untrusted global CEF cannot invoke this provenance-bearing callback.
  forwardCommand:()=>false,onRetire:(lease,b)=>{if(active?.opened?.lease===lease&&active.opened.endpoint===b)active=null;}
 });
 function toggle(){
  if(active){close();return;}
  const t=clock();if(t===null||!alive()||isMenuOpen()!==false||mp.gui.cursor.visible!==false)return;
  if(request&&t>=request.at&&t-request.at<WAIT)return;
  const id=t.toString(36)+(++counter).toString(36);request={id,at:t,player:mp.players.local};
  try{mp.events.callRemote(NS+'open',id);}catch(_){request=null;}
 }
 function opened(...args){
  if(args.length!==2||!request||args[0]!==request.id)return;
  const r=request;request=null;const t=clock(),g=args[1];
  if(!token(g)||t===null||t<r.at||t-r.at>=WAIT||mp.players.local!==r.player||!alive()||isMenuOpen()!==false)return;
  const a={g,selection:{},seq:0,readSeq:0,at:r.at,state:null,pending:null,list:null};active=a;
  a.opened=owner.open();if(!a.opened)close();
 }
 function read(a,kind){
  if(a.pending)return;
  const t=clock();if(t===null)return close();
  a.pending={seq:++a.readSeq,at:t};
  if(!show(a,{kind:'loading'}))return;
  try{mp.events.callRemote(NS+'read',a.g,a.pending.seq,kind);}catch(_){close();}
 }
 function page(...args){
  const a=active,t=clock();if(args.length!==3||!valid(a)||!a.pending||args[0]!==a.g||args[1]!==a.pending.seq)return;
  const elapsed=t-a.pending.at;a.pending=null;
  if(elapsed<0||elapsed>=WAIT)return close();
  const s=parse(args[2]);if(!s||s.seq!==1||!['list','error'].includes(s.kind))return close();
  if(s.kind==='list'){
   const remainingMs=Math.min(s.remainingMs-elapsed,WAIT-elapsed,LIFE-(t-a.at));if(remainingMs<1)return close();
   a.list={vehicles:s.vehicles,hasMore:s.hasMore,expires:t+remainingMs};show(a,{kind:'list',vehicles:s.vehicles,hasMore:s.hasMore,remainingMs});
  }else{a.list=null;show(a,{kind:'error'});}
 }
 function action(g,seq,name,...args){
  const a=active,t=clock();if(!valid(a)||!a.state||g!==a.g||seq!==a.seq||!owner.isReady(a.opened.lease,a.opened.endpoint))return;
  if(name==='close'&&args.length===0)return close();
  if(a.pending)return;
  const k=a.state.kind,l=a.list,remaining=l?l.expires-t:0;
  if(name==='inspect'&&k==='list'&&args.length===1&&Number.isInteger(args[0])&&remaining>0&&args[0]>=0&&args[0]<l.vehicles.length)return show(a,{kind:'detail',vehicle:l.vehicles[args[0]],remainingMs:remaining});
  if(args.length!==0)return;
  if(name==='unlock'&&k==='lock'||name==='home'&&['list','detail','error'].includes(k)||name==='back'&&['list','error'].includes(k)){a.list=null;return show(a,{kind:'home'});}
  if(name==='garage'&&k==='home'||name==='refresh'&&['list','detail','error'].includes(k))return read(a,'garage');
  if(name==='next'&&k==='list'&&remaining>0&&l.hasMore)return read(a,'next');
  if(name==='back'&&k==='detail')return remaining>0?show(a,{kind:'list',vehicles:l.vehicles,hasMore:l.hasMore,remainingMs:remaining}):read(a,'garage');
 }
 mp.keys.bind(0x26,false,toggle);
 mp.events.add(NS+'opened',opened);mp.events.add(NS+'page',page);
 mp.events.add(UI+'action',action);
 mp.events.add('browserDomReady',b=>owner.browserDomReady(b));
 mp.events.add('browserLoadingFailed',b=>owner.browserLoadingFailed(b));
 for(const event of ['regal:auth:open','regal:characters:open','regal:appearance:open','playerDeath'])mp.events.add(event,close);
 mp.events.add('render',()=>{
  const t=clock();if(request&&(t===null||t<request.at||t-request.at>=WAIT||!alive()||mp.players.local!==request.player||isMenuOpen()!==false))request=null;
  const a=active;if(!a)return;
  if(!valid(a)||!owner.pulse()||a.pending&&(t<a.pending.at||t-a.pending.at>=WAIT))return close();
  if(a.list&&t>=a.list.expires&&['list','detail'].includes(a.state?.kind)){a.list=null;show(a,{kind:'error'});}
 });
 return Object.freeze({close});
};
