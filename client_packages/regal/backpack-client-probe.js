'use strict';
// Read-only local native observation. Server inventory is authoritative; this
// reports neither mesh visibility nor equipment ownership and never writes clothes.
const {isLocalPlayerAlive}=require('./phone/native-client');
const COMPONENT=5,DRAWABLE=53,TEXTURE=9,PALETTE=0;
// RAGE documented local getters:
// https://wiki.rage.mp/wiki/Player%3A%3AgetDrawableVariation
// https://wiki.rage.mp/wiki/Player%3A%3AisComponentVariationValid
// https://wiki.rage.mp/wiki/Player%3A%3AgetNumberOfDrawableVariations
// https://wiki.rage.mp/wiki/Console%3A%3AlogInfo
const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const hash=n=>integer(n,-2147483648,4294967295)?n>>>0:null;
const version=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,18})$/.test(v)&&!/\s/.test(v)&&(v.length<19||v<='9223372036854775807');
function createBackpackClientProbe(mp,{getSelected,now=Date.now}={}){
  const proofs=new WeakMap();
  let last=-Infinity,windowStart=null,reports=0,signature=null;
  function actor(){
    try{
      const generation=getSelected(),p=mp.players.local;
      if(!generation||typeof generation!=='object'||!p||typeof p!=='object'||!integer(p.handle,1,Number.MAX_SAFE_INTEGER)||!isLocalPlayerAlive(p))return null;
      return {generation,p,handle:p.handle,model:hash(p.model)};
    }catch(_){return null;}
  }
  const same=(a,b)=>!!a&&!!b&&a.generation===b.generation&&a.p===b.p&&a.handle===b.handle&&a.model===b.model;
  function capture(){const a=actor();if(!a)return null;const proof=Object.freeze({});proofs.set(proof,a);return proof;}
  function nativeSnapshot(a){
    const report={code:'nativeUnavailable',component:COMPONENT,modelMatch:null,slot:null,drawableCount:null,textureCount:null,candidateValid:null};
    let expected=null;try{expected=hash(mp.game.joaat('mp_m_freemode_01'));}catch(_){}
    if(expected===null||a.model===null)return report;
    report.modelMatch=a.model===expected;
    if(!report.modelMatch){report.code='modelMismatch';return report;}
    const p=a.p;
    function read(name,args,min,max){
      try{if(typeof p[name]!=='function')return null;const value=p[name](...args);return integer(value,min,max)?value:null;}catch(_){return null;}
    }
    const drawable=read('getDrawableVariation',[COMPONENT],0,65535),
      texture=read('getTextureVariation',[COMPONENT],0,255),palette=read('getPaletteVariation',[COMPONENT],0,3);
    if(drawable!==null&&texture!==null&&palette!==null)report.slot={drawable,texture,palette};
    report.drawableCount=read('getNumberOfDrawableVariations',[COMPONENT],0,65536);
    if(report.drawableCount!==null&&report.drawableCount<=DRAWABLE){report.code='invalidCandidate';return report;}
    report.textureCount=read('getNumberOfTextureVariations',[COMPONENT,DRAWABLE],0,65536);
    try{if(typeof p.isComponentVariationValid==='function'){
      const valid=p.isComponentVariationValid(COMPONENT,DRAWABLE,TEXTURE);if(typeof valid==='boolean')report.candidateValid=valid;
    }}catch(_){}
    if(report.candidateValid===false||report.textureCount!==null&&report.textureCount<=TEXTURE){report.code='invalidCandidate';return report;}
    if(!report.slot||report.drawableCount===null||report.textureCount===null||report.candidateValid!==true)return report;
    report.code=drawable===DRAWABLE&&texture===TEXTURE&&palette===PALETTE?'matching':drawable===0?'empty':'occupied';
    return report;
  }
  function observe(proof,msg){
    const a=proofs.get(proof);if(!a)return;proofs.delete(proof);
    if(!msg||msg.status!=='ready'||msg.canBackpack!==true||!version(msg.version)||msg.backpack?.equipped!==true||
      !Array.isArray(msg.backpack.items)||msg.backpack.items.length>30||!same(a,actor()))return;
    try{
      const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t-last<1000||typeof mp.console?.logInfo!=='function')return;
      last=t;
      if(windowStart===null||t-windowStart>=60000){windowStart=t;reports=0;signature=null;}
      if(reports>=8)return;
      const report=nativeSnapshot(a);if(!same(a,actor()))return;
      const text=JSON.stringify(report);if(text===signature)return;
      reports++;signature=text;
      // F11 console only; no saving to a log file, remote, chat or client claim.
      mp.console.logInfo('[Regal backpack client] '+text,false,false);
    }catch(_){}
  }
  return Object.freeze({capture,observe});
}
module.exports={createBackpackClientProbe};
