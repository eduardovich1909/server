'use strict';
// Shared pure client/CEF validation. No server query or transfer authority.
(function(factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(typeof window!=='undefined')window.RegalGroundPreviewWire=api;
})(function(){
  const unavailable=Object.freeze({mode:'preview',status:'unavailable'});
  const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&
    keys.every(k=>Object.prototype.hasOwnProperty.call(o,k));
  function validate(raw){
    try{
      if(raw?.mode!=='preview')return null;
      if(raw.status==='unavailable')return exact(raw,['mode','status'])?unavailable:null;
      if(!exact(raw,['mode','status','items'])||raw.status!=='ready'||!Array.isArray(raw.items)||raw.items.length>30)return null;
      const rows=[];
      for(let i=0;i<raw.items.length;i++){
        const r=raw.items[i];
        if(!exact(r,['viewSlot','item','label','quantity'])||r.viewSlot!==i+1||
          typeof r.item!=='string'||!/^[a-z][a-z0-9_-]{0,47}$/.test(r.item)||r.item==='delivery_parcel'||
          typeof r.label!=='string'||r.label.length<1||r.label.length>64||r.label.trim()!==r.label||/[\x00-\x1f\x7f<>]/.test(r.label)||
          !Number.isInteger(r.quantity)||r.quantity<1||r.quantity>9999)return null;
        rows.push(Object.freeze({viewSlot:r.viewSlot,item:r.item,label:r.label,quantity:r.quantity}));
      }
      return Object.freeze({mode:'preview',status:'ready',items:Object.freeze(rows)});
    }catch(_){return null;}
  }
  return Object.freeze({validate,unavailable});
});
