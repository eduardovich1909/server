'use strict';
// CEF adapter over the single construction session. No coordinates, IDs or
// payment values cross back from the browser. One shared E/HUD boot.
module.exports=function installOffice(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,createSession=require('./construction-client')){
 const UI='regal:constructionOfficeUI:',session=createSession(mp,isMenuOpen,now);
 let browser=null,ready=false,owned=false,loadDeadline=0,lastFrame=-Infinity,shown='',mode=null;
 function close(){
  session.closeOffice();session.closeReport();const old=browser;browser=null;ready=false;shown='';mode=null;loadDeadline=0;
  if(!old&&!owned)return;
  try{old?.destroy();}catch(_){}finally{focusMenu('construction-office',false);if(owned)try{mp.gui.cursor.show(false,false);}catch(_){}owned=false;}
 }
 function project(s){
  if(!s)return null;
  if(s.kind==='report')return {mode:'report',report:s.report};
  if(s.kind==='error')return {mode:'error',code:s.code};
  if(!s.officeOpen||!['offShift','pickup','carrying'].includes(s.kind))return null;
  return {mode:s.kind==='offShift'?'start':'active',...(typeof s.xp==='string'?{xp:s.xp}:{}),
   ...(s.uniformStatus?{uniformStatus:s.uniformStatus}:{}),...(s.kind!=='offShift'?{canEnd:s.kind==='pickup'}:{}),pending:!!s.pending};
 }
 function draw(d){
  if(!d||!browser||!ready)return;const raw=JSON.stringify(d);
  if(raw===shown)return;shown=raw;mode=d.mode;
  try{browser.call(UI+'state',raw);}catch(_){close();}
 }
 function open(d){
  if(browser||isMenuOpen()||mp.gui.cursor.visible||!session.atOffice())return false;
  try{
   focusMenu('construction-office',true);
   browser=mp.browsers.new('http://package/regal/construction-office/index.html');browser.inputEnabled=true;browser.mouseInputEnabled=true;
   owned=true;mp.gui.cursor.show(true,true);loadDeadline=now()+10000;mode=d.mode;return true;
  }catch(_){focusMenu('construction-office',false);close();return false;}
 }
 function sample(){
  const s=session.sample(),d=project(s);
  if(browser){
   if(!session.atOffice()||(!ready&&now()>=loadDeadline)){close();return s;}
   if(!d){if(mode!=='error')close();return s;}
   // Retain a confirmed error until ESC rather than showing a stale action.
   draw(d);
  }else if(d?.mode==='start'||d?.mode==='active'){
   if(!open(d))session.closeOffice();
  }else if(d?.mode==='report'){
   // The user closed the modal before its response. Do not steal focus or
   // repeat the ending request; the authoritative report remains in DB.
   session.closeReport();
  }
  return s;
 }
 mp.events.add(UI+'ready',(...args)=>{
  if(args.length||!browser||ready||!session.atOffice())return;
  const d=project(session.sample());if(!d){close();return;}ready=true;loadDeadline=0;draw(d);
 });
 function action(which,args){
  if(args.length||!browser||!ready||!session.atOffice()||mode!==(which==='start'?'start':'active'))return;
  const d=project(session.sample());
  if(!d||d.pending||d.mode!==mode||which==='end'&&d.canEnd!==true)return;
  if(session.choose(which))draw({...d,pending:true});
  else {shown='';draw({...d,pending:false});}
 }
 mp.events.add(UI+'start',(...args)=>action('start',args));
 mp.events.add(UI+'end',(...args)=>action('end',args));
 mp.events.add(UI+'close',(...args)=>{if(!args.length&&browser)close();});
 for(const n of ['regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(n,close);
 for(const n of ['playerDeath','playerSpawn'])mp.events.add(n,actor=>{if(!actor||actor===mp.players?.local)close();});
 mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
 // Native HUD sampling continues to be the caller's job. While this modal
 // owns focus, keep result/readiness/expiry live with a bounded 10Hz check.
 mp.events.add('render',()=>{if(browser&&now()-lastFrame>=100){lastFrame=now();sample();}});
 return Object.freeze({sample,suspendPresentation:()=>session.suspendPresentation(),resumePresentation:()=>session.resumePresentation(),near:()=>!browser&&session.near(),interaction:()=>browser?null:session.interaction(),interact:expected=>!browser&&session.interact(expected)});
};
