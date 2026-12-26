'use strict';
// Private owning-host -> exact local CEF endpoint binding. No network
// registrations, browser creation, native focus acquisition or acceptance
// proof. A trusted external transport owns the actual endpoint and lease.
const {createGaragePresenter}=require('./garage-presenter');
const {isMessageText}=require('./messages');
const NS='regal:phoneUI:',LIMIT=16,WINDOW=1000,RAW_LIMIT=160000;
const usedEndpoints=new WeakSet();
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const simple=new Set(['unlock','garage','back','home','close','refresh','next','messages','compose','messagesRefresh','dialogueRefresh','olderMessages','olderThreads','recoverMessage','contacts','contactNoTarget','contactDone','contactRefresh','contactApply','contactCancel']);
function validAction(name,args){
  if(typeof name!=='string')return false;
  if(simple.has(name))return args.length===0;
  if(name==='sendMessage')return args.length===1&&isMessageText(args[0]);
  const bound=name==='inspect'||name==='thread'?25:name==='contactRemove'?100:0;
  return bound>0&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<bound;
}
function createPhoneUiBinding({host,player,focusLease,endpoint,transport,uiAccepted,now=clock}={}){
  if(uiAccepted!==true||!host||typeof host.bindUiLifecycle!=='function'||!object(player)||!object(focusLease)||!object(endpoint)||
    !transport||['isCurrent','isReady','emit','retire'].some(k=>typeof transport[k]!=='function')||typeof now!=='function')throw TypeError('Missing accepted private phone UI transport');
  let cap=null,presenter=null,used=false,closed=false,retired=false,busy=false,generation=null,sequence=0,last=0,bucket=0,count=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<last||t>Number.MAX_SAFE_INTEGER-WINDOW)return null;last=t;return t;}catch(_){return null;}}
  function transportCurrent(){try{return transport.isCurrent(player,focusLease,endpoint)===true&&transport.isReady(player,focusLease,endpoint)===true&&transport.isCurrent(player,focusLease,endpoint)===true;}catch(_){return false;}}
  function retire(){
    if(retired)return;retired=true;
    // Owning transport must target this exact old endpoint even when focus
    // has changed; never hide or release the replacement endpoint/lease.
    try{transport.retire(player,focusLease,endpoint,generation);}catch(_){}
  }
  function closeInternal(){
    if(closed)return false;closed=true;
    if(presenter)presenter.invalidate();
    if(cap)cap.invalidate();
    retire();return true;
  }
  function current(){try{return !closed&&!!cap&&cap.current()===true&&transportCurrent()&&cap.current()===true&&time()!==null;}catch(_){return false;}}
  function check(){if(current())return true;closeInternal();return false;}
  function emit(kind,g,state){
    if(kind==='hide'){closeInternal();return;}
    if(!check()||!token(g))throw Error('Phone transport no longer current');
    if(kind==='bind'){
      if(generation!==null)throw Error('Duplicate phone binding');
      generation=g;
      if(transport.emit(player,focusLease,endpoint,NS+'bind',g)!==true)throw Error('Phone bind unavailable');
    }else if(kind==='state'){
      if(g!==generation||!state||!Number.isSafeInteger(state.seq)||state.seq!==sequence+1)throw Error('Invalid presenter state');
      const raw=JSON.stringify(state);
      if(typeof raw!=='string'||raw.length>RAW_LIMIT)throw Error('Oversized presenter state');
      sequence=state.seq;
      if(transport.emit(player,focusLease,endpoint,NS+'state',g,raw)!==true)throw Error('Phone state unavailable');
    }else throw Error('Unsupported local phone event');
    if(!check())throw Error('Phone transport revoked');
  }
  async function open(){
    if(used||closed||usedEndpoints.has(endpoint)||!transportCurrent()||time()===null)return false;
    try{cap=host.bindUiLifecycle(player,focusLease,closeInternal);}catch(_){return false;}
    if(!cap)return false;
    used=true;usedEndpoints.add(endpoint);
    if(!check())return false;
    // Existing presenter consumes only this exact reserved native lifetime.
    const scoped=Object.freeze({...host,open:p=>p===player?cap.open():Promise.resolve({code:'denied'}),close:(p,h)=>p===player&&cap.close(h)});
    try{presenter=createGaragePresenter({host:scoped,player,current,emit,now});busy=true;
      const ok=await presenter.start();if(!ok||!check()){closeInternal();return false;}return true;
    }catch(_){closeInternal();return false;}finally{busy=false;}
  }
  function exact(source,g,s){return source===endpoint&&token(g)&&g===generation&&Number.isSafeInteger(s)&&s>0&&s===sequence&&check();}
  function allowance(){const t=time();if(t===null)return false;if(t-bucket>=WINDOW){bucket=t;count=0;}return ++count<=LIMIT;}
  async function work(fn){
    if(busy||!check())return false;
    busy=true;try{return await fn();}catch(_){closeInternal();return false;}finally{busy=false;}
  }
  // source is the *actual endpoint reference attached by the owning native
  // transport*, never a field decoded from a CEF/network payload.
  async function command(source,g,s,name,...args){
    if(!validAction(name,args)||!exact(source,g,s))return false;
    if(name==='close')return closeInternal();
    if(busy)return false;if(!allowance()){closeInternal();return false;}
    return work(()=>presenter.action(g,s,name,...args));
  }
  function pulse(){return used&&!closed&&check()&&presenter?.pulse()===true;}
  function close(source,...extra){return !extra.length&&source===endpoint&&closeInternal();}
  // Separate owning-host functions, deliberately absent from command().
  function trusted(source,g,s,method,args){
    if(!exact(source,g,s)||busy||!allowance())return Promise.resolve(false);
    return work(()=>presenter[method](g,s,...args));
  }
  function captureDialoguePresentation(source,g,s,...extra){
    if(extra.length||busy||!exact(source,g,s))return {code:'denied'};
    return presenter.captureDialoguePresentation(g,s);
  }
  return Object.freeze({open,command,pulse,close,captureDialoguePresentation,
    acknowledgeDialogue:(source,g,s,t,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'acknowledgeDialogue',[t]),
    recoverDialogueAcknowledgement:(source,g,s,t,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'recoverDialogueAcknowledgement',[t]),
    requestCurrentGarageRoute:(source,g,s,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'requestCurrentGarageRoute',[]),
    composeFromThread:(source,g,s,i,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'composeFromThread',[i]),
    offerContactFromThread:(source,g,s,i,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'offerContactFromThread',[i]),
    showMessageRecovery:(source,g,s,...extra)=>extra.length?Promise.resolve(false):trusted(source,g,s,'showMessageRecovery',[])});
}
module.exports={createPhoneUiBinding};
