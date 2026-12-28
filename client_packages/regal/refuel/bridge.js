'use strict';
// Closed host-side adapter: use inside trusted server lifecycle only. No transport installed.
const {normalizeSnapshot,select,quoteMatches,receiptMatches,recoveryQuote}=require('./view');
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
function createRefuelBridge({station,player,identity,now,emit,durableRecovery=false}){
  if(!station||['open','refresh','quote','pay','recover','close'].some(k=>typeof station[k]!=='function')||!player||typeof identity!=='function'||typeof now!=='function'||typeof emit!=='function')throw new TypeError('Invalid private refuel host');
  if(durableRecovery===true&&['discoverRecovery','recoverOriginal'].some(k=>typeof station[k]!=='function'))throw new TypeError('Missing durable refuel recovery');
  let selected=null,id=null,snapshot=null,q=null,pending=false,unknown=false,closed=true,epoch=0,last=0,refreshRequired=false,sequence=0;
  function clock(){try{const t=now();if(Number.isSafeInteger(t)&&t>=last){last=t;return t;}}catch(_e){}return null;}
  function same(){try{return !!selected&&identity(player)===selected;}catch(_e){return false;}}
  const publish=(kind,extra={})=>emit({kind,snapshot,...extra});
  function close(){epoch++;closed=true;if(id)station.close(player,id);id=null;snapshot=null;if(!unknown)q=null;refreshRequired=false;publish('closed');}
  function projected(){return q?{revision:q.revision,type:q.type,policyVersion:q.policyVersion,quantityMl:q.quantityMl,pricePerLitre:q.pricePerLitre,expectedCost:q.expectedCost,remainingMs:Math.max(0,Math.min(30000,q.expiresAt-last))}:null;}
  async function openFresh(skipDiscovery=false,expectedSelection=null){
    if(pending)return false;
    // Reopening during an unresolved mutation must never issue a fresh station
    // session or replace the private receipt key. Only the same trusted selection
    // may redisplay the retained, read-only recovery intent.
    if(unknown){
      if(!q||!same())return false;
      close();closed=false;publish('unknown',{quote:projected()});return true;
    }
    close();try{selected=identity(player);}catch(_e){selected=null;}if(!selected||(expectedSelection!==null&&selected!==expectedSelection)||clock()===null)return false;
    closed=false;const generation=epoch;pending=true;publish('opening');
    try{
      if(durableRecovery===true&&!skipDiscovery){
        const d=await station.discoverRecovery(player);
        if(epoch!==generation||closed||!same())return false;
        if(d&&d.code==='discovered'){const original=recoveryQuote(d.quote);
          if(!original||!d.recovery||typeof d.recovery!=='object'||typeof d.pending!=='boolean'){publish('unavailable');return false;}
          q=Object.freeze({...original,revision:String(++sequence),expiresAt:last,recovery:d.recovery});unknown=true;publish('unknown',{quote:projected()});return true;
        }
        if(!d||d.code!=='none'){publish('unavailable');return false;}
      }
      const r=await station.open(player);if(epoch!==generation||closed||!same()){if(r&&token(r.sessionId))station.close(player,r.sessionId);return false;}
      snapshot=r&&r.code==='opened'&&token(r.sessionId)&&normalizeSnapshot(r.snapshot);
      if(!snapshot){if(r&&token(r.sessionId))station.close(player,r.sessionId);publish('unavailable');return false;}
      id=r.sessionId;publish('ready');return true;
    }catch(_e){if(epoch===generation&&!closed)publish('unavailable');return false;}finally{pending=false;}
  }
  async function command(action,...args){
    if(action==='close'&&!args.length){close();return true;}
    if(pending)return false;if(!same()){close();return false;}
    if(action==='recover'&&!closed&&args.length===1&&unknown&&q&&args[0]===q.revision){
      pending=true;const generation=epoch;if(!closed)publish('recovering',{quote:projected()});
      try{const r=await (q.recovery?station.recoverOriginal(player,q.recovery):station.recover(player,q.quoteId));if(!same()||epoch!==generation)return false;
        if(r&&r.code==='settled'&&(!q.recovery||r.historical===true)&&receiptMatches(q,r.receipt)){
          closed=false;refreshRequired=true;publish('settled',{receipt:r.receipt,quote:projected(),...(q.recovery?{historical:true}:{})});unknown=false;q=null;return true;
        }if(q.recovery&&r&&r.code==='released'){closed=false;refreshRequired=true;publish('rejected',{quote:projected(),historical:true});unknown=false;q=null;return true;
        }if(!closed)publish('unknown',{quote:projected()});return false;
      }catch(_e){if(!closed&&same()&&epoch===generation)publish('unknown',{quote:projected()});return false;}finally{pending=false;}
    }
    if(action==='refresh'&&!args.length&&!closed&&!id&&!unknown)return openFresh(refreshRequired);
    if(closed||!id||unknown)return false;
    const generation=epoch;
    if(action==='quote'&&!refreshRequired&&args.length===2&&select(snapshot,args[0],args[1])){
      const [type,quantityMl]=args;q=null;pending=true;publish('quoting',{type,quantityMl});
      try{const r=await station.quote(player,id,type,quantityMl),t=clock();
        if(epoch!==generation||closed||!same())return false;
        // A denied station read can mean its fixed 30-second lease expired.
        // Refresh only the read-only snapshot for the same selected actor; a
        // fresh explicit quote (and then payment) is still required.
        if(r&&r.code==='denied'&&t!==null){const prior=selected;pending=false;await openFresh(true,prior);return false;}
        if(t===null||!quoteMatches(snapshot,r,type,quantityMl)||!token(r.quoteId)||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=t||r.expiresAt-t>30000){publish('quoteError',{type,quantityMl});return false;}
        q=Object.freeze({...r,revision:String(++sequence)});publish('quoted',{quote:projected()});return true;
      }catch(_e){if(epoch===generation&&!closed&&same())publish('quoteError',{type,quantityMl});return false;}finally{pending=false;}
    }
    if(action==='pay'&&args.length===1&&q&&args[0]===q.revision&&quoteMatches(snapshot,q,q.type,q.quantityMl)){
      const t=clock();if(t===null||t>=q.expiresAt){publish('expired',{quote:projected()});q=null;return false;}
      pending=true;unknown=true;publish('paying',{quote:projected()});
      try{const r=await station.pay(player,id,q.quoteId);if(epoch!==generation||closed||!same())return false;
        // Retain the exact read-only recovery intent until the DTO is delivered.
        // A lost transport response after COMMIT is not a second payment.
        if(r&&r.code==='applied'&&receiptMatches(q,r.receipt)){refreshRequired=true;publish('settled',{quote:projected(),receipt:r.receipt});unknown=false;q=null;return true;}
        if(r&&['stale','denied','bounds','insufficient','capacity','ineligible','uninitialized','busy','invalid'].includes(r.code)){
          refreshRequired=true;publish(['stale','insufficient','capacity'].includes(r.code)?r.code:'rejected',{quote:projected()});unknown=false;q=null;return false;
        }publish('unknown',{quote:projected()});return false;
      }catch(_e){if(epoch===generation&&!closed&&same())publish('unknown',{quote:projected()});return false;}finally{pending=false;}
    }
    if(action==='refresh'&&!args.length){q=null;pending=true;publish('opening');
      try{const r=await station.refresh(player,id);if(epoch!==generation||closed||!same())return false;
        if(r&&r.code==='denied'){const prior=selected;pending=false;return await openFresh(true,prior);}
        snapshot=normalizeSnapshot(r);refreshRequired=false;publish(snapshot?'ready':'unavailable');return !!snapshot;
      }catch(_e){if(epoch===generation&&!closed&&same()){snapshot=null;publish('unavailable');}return false;}finally{pending=false;}
    }
    return false;
  }
  return {open:()=>openFresh(),command,close};
}
module.exports={createRefuelBridge};
