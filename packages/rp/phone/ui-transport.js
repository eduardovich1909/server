'use strict';
// Adapter for the owning trusted local browser (or its explicitly accepted
// transport endpoint). No browser creation, focus acquisition or remotes.
// A server cannot infer an actual client browser from player ID alone.
const NS='regal:phoneUI:',object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
function createPhoneUiTransport({transportAccepted,getEndpoint,isReady,retireEndpoint}={}){
  if(transportAccepted!==true||[getEndpoint,isReady,retireEndpoint].some(f=>typeof f!=='function'))throw TypeError('Missing accepted private browser endpoint');
  const retired=new WeakSet();
  function current(p,lease,endpoint){
    try{return object(endpoint)&&typeof endpoint.call==='function'&&!retired.has(endpoint)&&getEndpoint(p,lease)===endpoint;}catch(_){return false;}
  }
  function ready(p,lease,endpoint){
    try{return current(p,lease,endpoint)&&isReady(p,lease,endpoint)===true&&current(p,lease,endpoint);}catch(_){return false;}
  }
  function emit(p,lease,endpoint,event,...args){
    if(!ready(p,lease,endpoint))return false;
    if(event===NS+'bind'){if(args.length!==1||!token(args[0]))return false;}
    else if(event===NS+'state'){if(args.length!==2||!token(args[0])||typeof args[1]!=='string'||args[1].length>160000)return false;}
    else return false;
    try{
      // Native browser.call is void. This only certifies that the exact
      // local call was dispatched, NEVER actual rendering or user proof.
      endpoint.call(event,...args);return ready(p,lease,endpoint);
    }catch(_){return false;}
  }
  function retire(p,lease,endpoint,g){
    if(!object(endpoint)||retired.has(endpoint))return false;
    retired.add(endpoint);
    // Use original reference even after focus loss, not getEndpoint() which
    // might now be a replacement. External owner must release only this
    // exact lease/browser, including a not-yet-bound or failed endpoint.
    try{if(token(g)&&typeof endpoint.call==='function')endpoint.call(NS+'hide',g);}catch(_){}
    try{retireEndpoint(p,lease,endpoint);}catch(_){}
    return true;
  }
  return Object.freeze({isCurrent:current,isReady:ready,emit,retire});
}
module.exports={createPhoneUiTransport};
