'use strict';
// Trusted server-only host facade around createCustomsSession. No remotes,
// native preview, install, payment, receipt or CEF registration installed.
const {normalizeSnapshot,normalizeQuote,selection}=require('./view');
const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
function createCustomsBridge({session,player,identity,now,emit}={}){
  if(!session||['open','refresh','quote','close','invalidate'].some(k=>typeof session[k]!=='function')||!player||typeof player!=='object'||
    typeof identity!=='function'||typeof now!=='function'||typeof emit!=='function')throw new TypeError('Invalid private customs bridge');
  let selected=null,id=null,snapshot=null,pending=false,closed=true,refreshRequired=false,epoch=0,last=0,lastCommand=0,revision=0;
  function time(){try{const t=now();if(Number.isSafeInteger(t)&&t>=last){last=t;return t;}}catch(_e){}return null;}
  function same(){try{return !!selected&&identity(player)===selected;}catch(_e){return false;}}
  const publish=(kind,body={})=>emit({kind,revision:String(++revision),...body});
  function close(){epoch++;closed=true;try{if(id)session.close(player,id);else session.invalidate(player);}catch(_e){}
    id=null;snapshot=null;refreshRequired=false;publish('closed');}
  function current(g){if(g!==epoch||closed)return false;if(!same()||time()===null){close();return false;}return true;}
  function ready(r){snapshot=normalizeSnapshot(r);refreshRequired=!snapshot;publish(snapshot?'ready':'unavailable',snapshot?{snapshot}:{});return !!snapshot;}
  async function open(){
    if(pending)return false;close();try{selected=identity(player);}catch(_e){selected=null;}
    if(!selected||time()===null)return false;
    closed=false;const g=epoch;pending=true;publish('loading');
    try{
      const r=await session.open(player);if(!current(g)){if(r&&token(r.sessionId))session.close(player,r.sessionId);return false;}
      if(!r||r.code!=='opened'||!token(r.sessionId)){publish('unavailable');return false;}
      id=r.sessionId;return ready(r.snapshot);
    }catch(_e){if(current(g))publish('unavailable');return false;}finally{pending=false;}
  }
  async function command(seq,action,...args){
    if(typeof seq!=='string'||!/^[1-9][0-9]{0,9}$/.test(seq)||Number(seq)>2147483647||Number(seq)<=lastCommand)return false;
    lastCommand=Number(seq);
    if(action==='close'&&!args.length){close();return true;}
    if(pending||closed||!same()){if(!same()&&!closed)close();return false;}
    const g=epoch;
    if((action==='refresh'||action==='cancel')&&!args.length){
      if(!id)return open();
      pending=true;snapshot=null;refreshRequired=true;publish('loading');
      try{const r=await session.refresh(player,id);if(!current(g))return false;
        if(r?.code==='denied'){session.close(player,id);id=null;}
        return ready(r);
      }catch(_e){if(current(g))publish('unavailable');return false;}finally{pending=false;}
    }
    if(action!=='estimate'||args.length!==2||refreshRequired||!id)return false;
    const [slot,option]=args,o=selection(snapshot,slot,option);if(!o?.canEstimate)return false;
    pending=true;publish('estimating');
    try{
      const r=await session.quote(player,id,slot,option),t=time();
      if(!current(g))return false;
      if(r?.code==='quoted'&&token(r.quoteId)&&t!==null&&Number.isSafeInteger(r.expiresAt)){
        const q=normalizeQuote(snapshot,{...r,remainingMs:r.expiresAt-t});
        if(q&&q.slot===slot&&q.option===option){publish('estimated',{snapshot,quote:q});return true;}
      }
      refreshRequired=true;
      if(r?.code==='denied'){session.close(player,id);id=null;}
      publish(r?.code==='insufficient'?'insufficient':['stale','quoted','ineligible','alreadyInstalled','unknownInstalled','unknownPrice'].includes(r?.code)?'stale':'unavailable');return false;
    }catch(_e){if(current(g)){refreshRequired=true;publish('unavailable');}return false;}finally{pending=false;}
  }
  return Object.freeze({open,command,close});
}
module.exports={createCustomsBridge};
