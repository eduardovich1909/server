'use strict';
// Opt-in private host transport. No remote registration, browser creation,
// financial command, focus takeover, or native acceptance claim.
const {randomBytes}=require('crypto');
const {createFleecaPresentation,cashMoveView}=require('./fleeca-presentation');
const NS='regal:fleecaUI:';
const object=v=>v&&typeof v==='object';
const token=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const unavailable=(kind='unavailable',fields={})=>({kind,balance:null,payable:false,...fields});
function createFleecaUiBinding({host,player,siteId,focusLease,getFocusLease,emit,uiAccepted}={}){
  if(uiAccepted!==true||!host||typeof host.bindPresentation!=='function'||!object(player)||typeof siteId!=='string'||
    !object(focusLease)||typeof getFocusLease!=='function'||typeof emit!=='function')throw TypeError('Missing private Fleeca UI contract');
  const presentation=createFleecaPresentation(host);
  let capability=null,generation=null,revision=0,readySeen=false,busy=false,mode=null,choices=[],pendingChoices=[],recover=null,used=false;
  function focus(){try{return getFocusLease(player)===focusLease;}catch(_){return false;}}
  function close(){
    const g=generation;generation=null;readySeen=false;choices=[];pendingChoices=[];recover=null;mode=null;
    if(capability){capability.close();capability=null;}
    if(g)try{emit(NS+'invalidate',g);}catch(_){}
  }
  function check(){
    if(!generation)return false;
    if(!focus()||!capability||!capability.current()){close();return false;}
    return true;
  }
  function publish(view){
    if(!check())return false;
    mode=view.kind;
    try{emit(NS+'state',generation,JSON.stringify({...view,payable:false,revision:++revision}));return true;}
    catch(_){close();return false;}
  }
  function open(){
    if(used||!focus())return null;
    capability=host.bindPresentation(player,siteId,close);
    if(!capability||!capability.current())return null;
    used=true;generation=randomBytes(16).toString('hex');
    try{emit(NS+'bind',generation);return generation;}catch(_){close();return null;}
  }
  async function refresh(){
    choices=[];pendingChoices=[];recover=null;
    const data=await presentation.open(player,siteId);
    if(!check())return false;
    const account=presentation.account(player);
    if(account){
      const transfer=await capability.pendingTransfer(account);
      if(!check())return false;
      const cash=await capability.pendingCashMove(account);
      if(!check())return false;
      // Explicit display order only, not chronological priority. Both exact
      // closures remain selectable through trusted surrounding navigation.
      for(const [p,operation] of [[cash,cash.operation],[transfer,'transfer']]){
        if(p.code==='pending')pendingChoices.push({token:randomBytes(16).toString('hex'),operation,recover:p.recover});
      }
      if(pendingChoices.length)return showPending(pendingChoices[0]);
      if(transfer.code!=='none'||cash.code!=='none')return publish(unavailable('unknown'));
    }
    choices=data.receipts;
    return publish(data.view);
  }
  function showPending(choice){
    recover=choice;
    return publish(unavailable('unknown',{canRecover:true,...(choice.operation==='transfer'?{}:{operation:choice.operation})}));
  }
  async function work(fn){
    if(busy||!check())return false;
    busy=true;
    try{return await fn();}catch(_){return publish(unavailable('unknown'));}finally{busy=false;}
  }
  async function ready(g){
    if(!token(g)||g!==generation||readySeen||!check())return false;
    readySeen=true;return work(refresh);
  }
  async function command(g,action,rev,...extra){
    if(extra.length||!token(g)||g!==generation||!check())return false;
    if(action==='close'){close();return true;}
    if(!readySeen||busy||!Number.isSafeInteger(rev)||rev!==revision)return false;
    if(action==='refresh'&&mode==='receipt')return work(refresh);
    if(action==='recover'&&mode==='unknown'&&recover){
      return work(async()=>{
        const choice=recover,outcome=await choice.recover();
        if(!check())return false;
        if(outcome.code!=='settled')return showPending(choice);
        const r=outcome.receipt;
        pendingChoices=pendingChoices.filter(x=>x!==choice);recover=null;
        if(choice.operation!=='transfer'){
          const view=cashMoveView(r);
          return view&&view.operation===choice.operation?publish(unavailable('receipt',view)):publish(unavailable('unknown'));
        }
        return publish(unavailable('receipt',{amount:r.amount,fee:r.fee,total:r.debited,
          recipient:r.recipient.name,account:r.recipient.accountNumber}));
      });
    }
    return false;
  }
  // The approved A2 panel has no history list. A future trusted surrounding
  // bank navigation can select this exact opaque choice, never a raw key.
  function pendingOperations(){return !busy&&check()?pendingChoices.map(({token,operation})=>({token,operation})):[];}
  function selectPending(g,selection){
    if(g!==generation||!token(selection)||busy||!check())return false;
    const choice=pendingChoices.find(x=>x.token===selection);
    return !!choice&&showPending(choice);
  }
  function history(){return !busy&&check()?choices.map(x=>({...x})):[];}
  async function selectReceipt(g,selection){
    if(g!==generation||!token(selection)||busy||!check()||!choices.some(x=>x.token===selection))return false;
    choices=[];
    return work(async()=>{const r=await presentation.receipt(player,selection);return publish(r.view);});
  }
  return Object.freeze({open,ready,command,history,selectReceipt,pendingOperations,selectPending,check,close});
}
module.exports={createFleecaUiBinding};
