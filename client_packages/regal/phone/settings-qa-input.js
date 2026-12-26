'use strict';
// No native key registration here. The accepted injected adapter must show
// the exact proposed brightness and call confirm only on explicit native input.
const {brightnessCss}=require('./settings-contract');
function createQaSettingsInput({binding,lease,endpoint,arm,current,now=Date.now}){
 let ticket=null,disposed=false,last=-Infinity,lastClock=-Infinity,settling=false;
 function allowed(){try{return !disposed&&current()===true&&binding.pulse(lease,endpoint);}catch(_){return false;}}
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastClock)return null;lastClock=t;return t;}catch(_){return null;}}
 function release(fn){const prior=settling;settling=true;try{fn?.();return true;}catch(_){return false;}finally{settling=prior;}}
 function cancel(){const old=ticket;ticket=null;return release(old?.release);}
 function inTime(t){const n=time();return n!==null&&n>=t.at&&n-t.at<5000;}
 function fresh(t){return allowed()&&inTime(t);}
 function pulse(){if(ticket&&!fresh(ticket))cancel();return allowed();}
 function hint(id,seq,brightness){
  if(settling||!pulse()||ticket||brightnessCss(brightness)===null)return false;
  const s=binding.snapshot(lease,endpoint),at=time();
  if(!s||s.id!==id||s.seq!==seq||s.kind!=='ready'||at===null||at-last<250)return false;
  last=at;const t={id,seq,brightness,at,release:null};ticket=t;
  function confirm(){
   if(settling||ticket!==t||typeof t.release!=='function')return false;
   settling=true;
   try{
    if(!fresh(t)){cancel();return false;}
    // Consume before arbitrary release code; no new hint or confirmation can
    // run until release, current scope and exact post-release snapshot settle.
    if(!cancel()||!allowed())return false;
    const state=binding.snapshot(lease,endpoint);
    if(!state||state.id!==id||state.seq!==seq||state.kind!=='ready'||!allowed()||!inTime(t))return false;
    return binding.change(lease,endpoint,seq,brightness);
   }catch(_){return false;}finally{settling=false;}
  }
  try{
   const unarm=arm(Object.freeze({brightness,expiresMs:5000}),confirm);
   if(typeof unarm!=='function'){cancel();return false;}
   if(ticket!==t||!fresh(t)){cancel();release(unarm);return false;}
   t.release=unarm;return true;
  }catch(_){cancel();return false;}
 }
 function close(){if(disposed)return false;disposed=true;cancel();return binding.close(lease,endpoint);}
 function dispose(){disposed=true;cancel();}
 return Object.freeze({hint,pulse,close,dispose,snapshot:()=>allowed()?binding.snapshot(lease,endpoint):null});
}
module.exports={createQaSettingsInput};
