'use strict';
// An opt-in private profile, not a balance mutation API. Request ids are only
// correlations; the server's frozen selected identity is the authority.
const {testConfig}=require('../characters/domain');
const {options:qaOptions}=require('../qa/features');
const {prepareCash,readCash}=require('./cash');
const NS='regal:cash:',INTERVAL=5000,MAX_PENDING=4,MAX_AGE=8000;
const requestId=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(v);
const validIdentity=c=>c&&typeof c.owner==='string'&&c.owner.length>=1&&c.owner.length<=128&&
  typeof c.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(c.characterId)&&Number(c.characterId)<=2147483647;
const validAmount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740991n;
function ordinaryEnabled(env,config){
  if(env?.REGAL_CASH_HUD_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||env.REGAL_QA_DIAGNOSTICS_ENABLED==='1')return false;
  try {testConfig(env.REGAL_TEST_DATABASE_URL,config);return true;}catch(_){return false;}
}
function enabled(env,config){
  return ordinaryEnabled(env,config)||Boolean(qaOptions(env,config,'cash'));
}
function install(mp,{env,config,getStore,getIdentity,now=Date.now}){
  const qa=qaOptions(env,config,'cash');
  if(!qa&&!ordinaryEnabled(env,config))return null;
  if(typeof getStore!=='function'||typeof getIdentity!=='function')throw new TypeError('Invalid cash snapshot adapter');
  const states=new WeakMap(),retired=new WeakSet(),active=new Set();
  const identity=p=>{try{const c=retired.has(p)?null:getIdentity(p);return validIdentity(c)&&(!qa||qa.allows(c.owner))?c:null;}catch(_){return null;}};
  let ready;
  function connection(){
    if(!ready)ready=Promise.resolve().then(getStore).then(async s=>{
      const c=s.connection;await prepareCash(c);return c;
    }).catch(e=>{ready=null;throw e;});
    return ready;
  }
  async function handle(p,...args){
    if(args.length!==1||!requestId(args[0]))return;
    const c=identity(p);if(!c)return;
    const key=JSON.stringify([c.owner,c.characterId]),time=now(),previous=states.get(p);
    if(active.size>=MAX_PENDING||active.has(key)||previous?.pending||previous&&time-previous.time<INTERVAL)return;
    const state={time,pending:true};states.set(p,state);active.add(key);
    const current=()=>states.get(p)===state&&identity(p)===c;
    try{
      let result={kind:'unavailable'};
      try{
        const db=await connection();
        if(!current()||now()-time>=MAX_AGE)return;
        const amount=await readCash(db,c.owner,c.characterId);
        if(validAmount(amount))result={kind:'balance',amount};
      }catch(_){ /* No raw SQL error, identity or fallback zero in the reply. */ }
      if(current()&&now()-time<MAX_AGE)try{p.call(NS+'result',[args[0],JSON.stringify(result)]);}catch(_){}
    }finally{
      state.pending=false;active.delete(key);
    }
  }
  mp.events.add(NS+'request',handle);
  mp.events.add('playerQuit',p=>{retired.add(p);states.delete(p);});
  return true;
}
module.exports={install,enabled};
