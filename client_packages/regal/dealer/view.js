'use strict';
// CEF presentation only. The native bridge owns identity, focus, quotes,
// expiry, cash and all remote requests; no credentials or tokens enter CEF.
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory();
 else root.RegalDealerView=factory();
})(typeof window==='object'?window:globalThis,function(){
 const model=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v);
 const dealer=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
 const label=v=>typeof v==='string'&&v.trim().length>0&&v.length<=64&&!/[\x00-\x1f\x7f]/.test(v);
 const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number(v)<=Number.MAX_SAFE_INTEGER;
 const price=v=>amount(v)&&v!=='0';
 const vehicle=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&(v.length<19||v<='9223372036854775807');
 function receiptOf(r){const v=r?.vehicle;return v&&vehicle(v.id)&&model(v.model)&&label(v.label)&&price(r.price)&&amount(r.balanceAfter)?{vehicle:{id:v.id,model:v.model,label:v.label},price:r.price,balanceAfter:r.balanceAfter}:null;}
 function read(raw){
  let d;try{if(typeof raw==='string'&&raw.length<=16384)d=JSON.parse(raw);}catch(_){return null;}
  if(!d||typeof d!=='object')return null;
  if(d.kind==='offers'){
   if(!dealer(d.dealerId)||!amount(d.balance)||!Number.isSafeInteger(d.remainingMs)||d.remainingMs<0||d.remainingMs>30000||!Array.isArray(d.offers)||d.offers.length>25)return null;
   const rows=[],used=new Set();
   for(const o of d.offers){if(!model(o?.model)||!label(o.label)||!price(o.price)||used.has(o.model))return null;used.add(o.model);rows.push({model:o.model,label:o.label,price:o.price});}
   return {kind:'offers',dealerId:d.dealerId,balance:d.balance,remainingMs:d.remainingMs,offers:rows};
  }
  if(['purchased','acknowledging','recovering','recoveryUnknown'].includes(d.kind)){
   const r=receiptOf(d.receipt);
   if(!r&&(d.receipt!==undefined||d.kind==='purchased'||d.kind==='acknowledging'))return null;
   return {kind:d.kind,...(r?{receipt:r}:{})};
  }
  if(['idle','opening','buying','settling','unknown','error'].includes(d.kind))return {kind:d.kind};
  return null;
 }
 function createDealerView({now=Date.now,emit=()=>{}}={}){
  let state={kind:'idle'},deadline=null,selected=null,confirmation=null,pending=null,closed=false,seq=0,previewSeq=0,presented=null,controlSeq=0,activePreview=null;
  const row=()=>state.kind==='offers'?state.offers.find(o=>o.model===selected):undefined;
  const key=()=>{const r=row();return r?JSON.stringify([state.dealerId,state.balance,r.model,r.label,r.price]):null;};
  const validOffer=()=>state.kind==='offers'&&deadline!==null&&now()<deadline;
  const affordable=()=>{const r=row();return r&&Number(r.price)<=Number(state.balance);};
  function update(raw){
   if(closed)return;
   const n=read(raw);
   // A bad snapshot is not a trusted rejection of an outstanding action.
   if(!n){state={kind:'invalid'};confirmation=null;return;}
   if(pending&&n.kind!==pending.base)pending=null;
   if(n.kind==='offers'){
    const limit=now()+n.remainingMs;deadline=deadline===null?limit:Math.min(deadline,limit);
    state=n;if(!row())selected=n.offers[0]?.model??null;
    if(confirmation!==key())confirmation=null;
   }else{state=n;deadline=null;selected=null;confirmation=null;}
  }
  function sample(){
   if(closed||state.kind==='idle')return {kind:'hidden'};
   if(state.kind==='invalid'||state.kind==='error')return {kind:'error'};
   if(pending&&state.kind===pending.base){
    const r=state.receipt;return {kind:pending.wait,...(r?{receipt:receiptOf(r)}:{})};
   }
   if(state.kind==='offers'){
    if(!validOffer())return {kind:'error'};
    if(!state.offers.length)return {kind:'empty',dealerId:state.dealerId};
    const r=row();if(!r)return {kind:'error'};
    const kind=!affordable()?'insufficient':confirmation&&confirmation===key()?'confirm':'offer';
    return {kind,dealerId:state.dealerId,model:{...r},price:r.price,balance:state.balance,index:state.offers.indexOf(r)+1,count:state.offers.length,remainingMs:Math.max(0,deadline-now())};
   }
   return {kind:state.kind,...(state.receipt?{receipt:receiptOf(state.receipt)}:{})};
  }
  // Called only after painting the current row. A timer or confirmation
 // repaint cannot restart an attempted preview; presentation has its own IDs.
 function present(){
  const s=sample();
  if(!['offer','insufficient'].includes(s.kind)||s.model.model===presented)return false;
  presented=s.model.model;activePreview=null;controlSeq=0;
  try{emit('preview',String(++previewSeq),presented);}catch(_){/* No automatic retry. */}
  return true;
 }
 function previewStatus(raw){
  if(closed)return false;
  let d;try{if(typeof raw!=='string'||raw.length>256)throw Error('status');d=JSON.parse(raw);}catch(_){activePreview=null;return false;}
  if(d===null){activePreview=null;return true;}
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).length!==3||typeof d.selectionId!=='string'||!model(d.model)||!Number.isInteger(d.zoom)||d.zoom<0||d.zoom>100){activePreview=null;return false;}
  if(d.selectionId!==String(previewSeq)||d.model!==presented)return false;
  activePreview={model:d.model,selectionId:d.selectionId,zoom:d.zoom};return true;
 }
 function controls(){
  const s=sample();
  return activePreview&&['offer','insufficient'].includes(s.kind)&&s.model.model===activePreview.model?{...activePreview}:null;
 }
 function control(action){
  const c=controls();if(!c||!['left','right','in','out'].includes(action)||action==='in'&&c.zoom>=100||action==='out'&&c.zoom<=0)return false;
  try{emit('control',String(++controlSeq),c.selectionId,c.model,action);}catch(_){/* Local preview command is never retried automatically. */}
  return true;
 }
 function move(delta){
   if(closed||pending||confirmation||!validOffer()||![-1,1].includes(delta)||state.offers.length<2)return false;
   const i=state.offers.findIndex(o=>o.model===selected);selected=state.offers[(i+delta+state.offers.length)%state.offers.length].model;return true;
  }
  function begin(){if(closed||pending||confirmation||!validOffer()||!affordable())return false;confirmation=key();return !!confirmation;}
  function cancel(){if(closed||pending||!confirmation)return false;confirmation=null;return true;}
  function command(action,wait,...args){
   if(closed||pending)return false;
   const id=String(++seq);pending={id,base:state.kind,wait};
   try{emit('command',id,action,...args);}catch(_){/* Delivery unknown. Never unlock/retry a mutation by guessing. */}
   return true;
  }
  function confirm(){if(!validOffer()||!affordable()||!confirmation||confirmation!==key())return false;return command('choose','buying',selected);}
  function acknowledge(){return state.kind==='purchased'&&!!state.receipt&&command('acknowledge','acknowledging');}
  function retry(){
   if(state.kind==='unknown')return command('retrySettlement','settling');
   if(state.kind==='recoveryUnknown')return command('retryRecovery','recovering');
   return false;
  }
  // Native may reject only a command it did NOT send. A timeout/error or
  // lost remote response is handled by the dealer-client recovery state.
  function rejected(id){if(closed||!pending||pending.id!==id)return false;pending=null;return true;}
  function close(){if(closed)return false;closed=true;state={kind:'idle'};pending=null;confirmation=null;try{emit('close');}catch(_){}return true;}
  return Object.freeze({update,sample,present,previewStatus,controls,control,move,begin,cancel,confirm,acknowledge,retry,rejected,close});
 }
 return {createDealerView};
});
