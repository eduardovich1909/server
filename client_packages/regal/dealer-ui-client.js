'use strict';
// Closed browser owner. Entry must provide the shared E arbitration and modal
// lock; this module never installs another E binding or opens on a response.
module.exports=function installDealerUI(mp,{focusMenu=()=>{},isMenuOpen=()=>true,ownsFocus=()=>false,now=Date.now,nextGeneration,createSession=require('./dealer-client'),createPreview=require('./dealer-preview')}={}){
 const UI='regal:dealerUI:',MENU='dealer',WAIT=10000;
 let serial=0;
 const newGeneration=nextGeneration||(()=> (++serial).toString(16).padStart(16,'0')+Array.from({length:16},()=>Math.floor(Math.random()*16).toString(16)).join(''));
 let browser=null,claimed=false,cursor=false,point=null,generation=null,previous=null,dom=false,ready=false,deadline=0,seq=0,previewSeq=0,controlSeq=0,presented=null,previewShown='null',lastControl=-Infinity,lastFrame=-Infinity,shown='',selected=null;
 const own=()=>{try{return claimed&&ownsFocus()===true&&isMenuOpen()===true;}catch(_){return false;}};
 const session=createSession(mp,{isMenuOpen,ownsFocus:own,now});
 // Keep one controller across browser generations so bounded cleanup and
 // quarantine cannot be bypassed by reopening. No scene crosses into CEF.
 const preview=createPreview(mp,{now,getContext:()=>{
  const displayed=currentOffer();if(!displayed||!presented)return null;
  const context=session.previewContext();
  if(!context||context.dealerId!==displayed.dealerId||JSON.stringify(context.models)!==JSON.stringify(displayed.offers.map(o=>o.model)))return null;
  return {...context,generation};
 }});
 function close(){
  if(!claimed&&!browser)return;
  preview.stop();const old=browser,release=cursor&&own();browser=null;generation=null;point=null;dom=false;ready=false;shown='';seq=0;previewSeq=0;controlSeq=0;presented=null;previewShown='null';lastControl=-Infinity;deadline=0;
  session.close();
  try{old?.destroy();}catch(_){}
  if(claimed){claimed=false;try{focusMenu(MENU,false);}catch(_){}}
  cursor=false;if(release)try{mp.gui.cursor.show(false,false);}catch(_){}
 }
 function valid(){return !!browser&&own()&&session.atPoint(point);}
 function project(s){
  if(!s)return null;
  if(s.kind==='offers')return {kind:s.kind,dealerId:s.dealerId,balance:s.balance,remainingMs:s.remainingMs,offers:s.offers.map(({model,label,price})=>({model,label,price}))};
  if(['purchased','acknowledging','recovering','recoveryUnknown'].includes(s.kind)){
   const r=s.receipt;return {kind:s.kind,...(r?{receipt:{vehicle:{id:r.vehicle.id,model:r.vehicle.model,label:r.vehicle.label},price:r.price,balanceAfter:r.balanceAfter}}:{})};
  }
  if(['opening','buying','settling','unknown','error'].includes(s.kind))return {kind:s.kind};
  return null;
 }
 function call(name,...args){try{browser.call(UI+name,generation,...args);return true;}catch(_){close();return false;}}
 function draw(s){
  if(!browser)return;
  if(!valid()||!ready&&now()>=deadline){close();return;}
  const d=project(s);if(!d){close();return;}
  if(!ready)return;
  const raw=JSON.stringify(d);if(shown===raw)return;
  if(shown&&terms(s)!==displayedTerms()){preview.stop();}
  shown=raw;call('state',raw);
 }
 // Compare the last displayed terms, excluding only the shrinking local TTL.
 function terms(s){const d=project(s);if(d?.kind==='offers')delete d.remainingMs;return JSON.stringify(d);}
 function displayedTerms(){
  if(!shown)return null;const d=JSON.parse(shown);if(d.kind==='offers')delete d.remainingMs;return JSON.stringify(d);
 }
 function currentOffer(){
  if(!browser||!dom||!ready||!valid()||!shown)return null;
  const s=session.sample();
  if(s?.kind!=='offers'||s.remainingMs<=0||!valid()||terms(s)!==displayedTerms())return null;
  return s;
 }
 function previewState(){
  const s=currentOffer();if(!s||!presented||!s.offers.some(o=>o.model===presented))return null;
  const c=preview.controls?.();if(!c||c.model!==presented)return null;
  return c;
 }
 function publishPreview(){
  if(!browser||!dom||!ready)return;
  const c=previewState(),raw=JSON.stringify(c?{selectionId:String(previewSeq),model:c.model,zoom:c.zoom}:null);
  if(raw===previewShown)return;previewShown=raw;call('previewStatus',raw);
 }
 function sample(){const s=session.sample();draw(s);return s;}
 function interaction(){if(browser||claimed)return null;return session.resumeInteraction()||session.interaction();}
 function interact(expected){
  const target=interaction();if(!target||target!==expected)return false;
  const resume=session.resumeInteraction()===target;
  if(!resume&&!session.interact(target))return false;
  try{
   const g=newGeneration();
   if(typeof g!=='string'||!/^[0-9a-f]{32}$/.test(g)||g===previous)throw Error('generation');
   generation=previous=g;point=target;claimed=true;deadline=now()+WAIT;
   focusMenu(MENU,true);if(!own())throw Error('focus');
   browser=mp.browsers.new('http://package/regal/dealer/index.html');
   if(!browser)throw Error('browser');
   browser.inputEnabled=true;browser.mouseInputEnabled=true;
   // Mark before calling: a throw may occur after acquiring the cursor.
   cursor=true;mp.gui.cursor.show(true,true);
   if(!valid())throw Error('context');
   return true;
  }catch(_){if(claimed||browser)close();else session.close();return false;}
 }
 mp.events.add('browserDomReady',b=>{
  if(!browser||b!==browser||dom)return;
  if(!valid()||now()>=deadline){close();return;}
  dom=true;call('bind');
 });
 mp.events.add(UI+'ready',(g,...extra)=>{
  if(!browser||!dom||ready||g!==generation||extra.length)return;
  if(!valid()||now()>=deadline){close();return;}ready=true;sample();
 });
 // Presentation never consumes a purchase ID or sends a mutation.
 mp.events.add(UI+'preview',(g,id,model,...extra)=>{
  if(g!==generation||extra.length||typeof id!=='string'||!/^([1-9][0-9]{0,8})$/.test(id)||Number(id)!==previewSeq+1||
   typeof model!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(model))return;
  const s=currentOffer();if(!s||!s.offers.some(o=>o.model===model))return;
  previewSeq++;controlSeq=0;
  if(model===presented){publishPreview();return;}
  presented=model;preview.select(model);publishPreview();
 });
 // Only current active preview controls, separate from both selection
 // and purchase IDs. Consume a valid click even if throttled; never replay.
 mp.events.add(UI+'control',(g,id,selectionId,model,action,...extra)=>{
  if(!browser||g!==generation||!dom||!ready||extra.length||typeof id!=='string'||!/^([1-9][0-9]{0,8})$/.test(id)||Number(id)!==controlSeq+1||
   selectionId!==String(previewSeq)||model!==presented||!['left','right','in','out'].includes(action))return;
  controlSeq++;
  const c=previewState();if(!c||previewShown!==JSON.stringify({selectionId,model,zoom:c.zoom})){publishPreview();return;}
  if(now()-lastControl<100)return;lastControl=now();
  if(action==='left'||action==='right')preview.rotate((c.angle+(action==='left'?330:30))%360);
  else if(action==='in'&&c.zoom<100)preview.zoom(Math.min(100,c.zoom+10));
  else if(action==='out'&&c.zoom>0)preview.zoom(Math.max(0,c.zoom-10));
  publishPreview();
 });
 mp.events.add(UI+'command',(g,id,action,...args)=>{
  if(!browser||!ready||!dom||g!==generation)return;
  if(!valid()){close();return;}
  if(typeof id!=='string'||!/^([1-9][0-9]{0,8})$/.test(id)||Number(id)!==seq+1)return;
  const s=session.sample();
  if(!valid()||!shown){close();return;}
  if(terms(s)!==displayedTerms()){close();return;}
  let invoke;
  if(action==='choose'&&args.length===1&&typeof args[0]==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(args[0]))invoke=()=>session.choose(args[0]);
  else if(action==='acknowledge'&&!args.length&&s?.kind==='purchased')invoke=()=>session.acknowledge();
  else if(action==='retrySettlement'&&!args.length&&s?.kind==='unknown')invoke=()=>session.retrySettlement();
  else if(action==='retryRecovery'&&!args.length&&s?.kind==='recoveryUnknown')invoke=()=>session.retryRecovery();
  else {close();return;}
  if(action==='choose'&&s?.kind!=='offers'){close();return;}
  seq++;
  try{const sent=invoke();if(sent!==false)preview.stop();if(sent===false&&browser)call('rejected',id);sample();publishPreview();}
  catch(_){close();} // Unknown send: never tell CEF that no mutation occurred.
 });
 mp.events.add(UI+'close',(g,...extra)=>{if(browser&&dom&&ready&&g===generation&&!extra.length)close();});
 mp.events.add('browserLoadingFailed',b=>{if(browser&&b===browser)close();});
 for(const n of ['regal:auth:open','regal:characters:open','regal:appearance:open','playerDeath'])mp.events.add(n,()=>{if(n==='regal:auth:open'||n==='regal:characters:open')selected=null;close();});
 mp.events.add('regal:characters:state',raw=>{
  try{const d=JSON.parse(raw);if(d?.status==='selected'&&d.characterId!==selected){selected=d.characterId;close();}}catch(_){}
 });
 // The session keeps bounded recovery reads even after the browser is closed;
 // no native modal or mutation is initiated by render.
 mp.events.add('render',()=>{if(now()-lastFrame>=200){lastFrame=now();sample();preview.tick();publishPreview();}});
 return Object.freeze({sample,interaction,interact,close});
};
