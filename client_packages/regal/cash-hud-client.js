'use strict';
// Passive native snapshot. No CEF input or authority over money.
module.exports=function installCashHud(mp,{now=Date.now,available=()=>false}={}){
 const NS='regal:cash:',INTERVAL=6000,WAIT=8000,TTL=12000,MAX_FAILURES=3;
 const character=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&Number(v)<=2147483647;
 const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number(v)<=9007199254740991;
 const parse=(v,max)=>{try{return typeof v==='string'&&v.length<=max?JSON.parse(v):null;}catch(_){return null;}};
 const nonce=Math.random().toString(36).slice(2,12);
 let selected=null,seq=0,pending=null,value=null,failures=0,nextAt=-Infinity,lastSent=-Infinity;
 function visible(){try{return available()===true;}catch(_){return false;}}
 function suspend(){pending=null;value=null;}
 function reset(){suspend();selected=null;failures=0;nextAt=-Infinity;}
 function failed(){suspend();failures++;nextAt=now()+INTERVAL*2**Math.min(failures,2);}
 function sample(){
  if(!selected||!visible()){suspend();return undefined;}
  const t=now();
  if(value&&t>=value.until)value=null;
  if(pending&&t>=pending.at+WAIT)failed();
  if(!pending&&failures<MAX_FAILURES&&t>=nextAt&&t-lastSent>=INTERVAL){
   const key='cash_'+nonce+'_'+t.toString(36)+'_'+(++seq).toString(36);
   const request={key,at:t,selected};pending=request;lastSent=t;
   try{mp.events.callRemote(NS+'request',key);}catch(_){if(pending===request)failed();}
  }
  return value?.amount;
 }
 mp.events.add('regal:characters:state',raw=>{
  const d=parse(raw,8192);if(d?.status!=='selected')return;
  if(!character(d.characterId)||d.cashHud!==true){reset();return;}
  if(selected!==d.characterId){reset();selected=d.characterId;}
 });
 for(const event of ['regal:auth:open','regal:characters:open'])mp.events.add(event,reset);
 mp.events.add('playerDeath',suspend);
 mp.events.add(NS+'result',(...args)=>{
  const [key,raw]=args,r=pending;
  if(!r||key!==r.key||r.selected!==selected)return;
  if(!visible()){suspend();return;}
  if(now()>=r.at+WAIT){failed();return;}
  const d=args.length===2?parse(raw,128):null;
  if(!d||d.kind!=='balance'||!amount(d.amount)||Object.keys(d).length!==2){failed();return;}
  pending=null;failures=0;nextAt=-Infinity;value={amount:d.amount,until:r.at+TTL};
 });
 return {sample,suspend};
};
