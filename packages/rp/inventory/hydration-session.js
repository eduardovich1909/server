'use strict';
const {MINUTE}=require('./water');
const RETRY_DELAY=10000;
function tracker(service,getContext,p,owner,id,now=Date.now,onChange=()=>{}) {
  let value, revision=-1n, due=now(), pending=false, closed=false;
  const active=()=>{
    if(closed)return false;
    const c=getContext(p);
    return c && c.owner===owner && c.characterId===id;
  };
  const living=()=>{
    if(!active())return false;
    try {const health=p.health;return Number.isFinite(health) && health>0;}
    catch (_) {return false;}
  };
  function accept(next) {
    if(!next || !Number.isInteger(next.thirst) || next.thirst<0 || next.thirst>100 ||
      typeof next.revision!=='string' || !/^[0-9]{1,19}$/.test(next.revision))return;
    const r=BigInt(next.revision);
    if(r<=revision)return;
    const initial=value===undefined, changed=next.thirst!==value;
    value=next.thirst; revision=r;
    if(initial)due=now()+MINUTE;
    if(changed)onChange();
  }
  async function pulse() {
    if(!active())return;
    const first=value===undefined;
    if(!first && !living()){due=now()+MINUTE;return;}
    if(pending || now()<due || value===0)return;
    pending=true;
    try {
      const next=first ? await service.readThirst(owner,id) : await service.advanceThirst(owner,id,living);
      if(!active())return;
      accept(next);
      // One tick per complete live minute. No catch-up after disconnect or stall.
      due=now()+(next?MINUTE:RETRY_DELAY);
    } catch (_) {
      // A transport failure can also mean the debit committed. Never retry
      // that minute early; only the initial read may be freely retried.
      due=now()+(first?RETRY_DELAY:MINUTE);
    }
    finally { pending=false; }
  }
  return {
    pulse,
    observe(characterId,next) {
      if(characterId!==id || !active())return;
      // Coming back from 0 starts a fresh interval rather than charging old time.
      if(value===0 && next && next.thirst>0 && typeof next.revision==='string' &&
        /^[0-9]{1,19}$/.test(next.revision) && BigInt(next.revision)>revision)due=now()+MINUTE;
      accept(next);
    },
    close(){closed=true;},
    get value(){return value;}
  };
}
module.exports={tracker};
