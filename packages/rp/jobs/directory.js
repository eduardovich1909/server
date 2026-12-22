'use strict';
const {testConfig}=require('../characters/domain');
const ns='regal:jobs:';
function position(p){if(!p||![p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||!Number.isSafeInteger(p.dimension)||p.dimension<0)return null;return {x:p.x,y:p.y,z:p.z,dimension:p.dimension};}
function normalize(raw){const p=position(raw);return p&&Number.isFinite(raw.heading)&&raw.heading>=0&&raw.heading<360?Object.freeze({...p,heading:raw.heading}):null;}
function options(env,config){
  if(env?.REGAL_DELIVERY_OFFICE_ENABLED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL)return null;
  const raw=env.REGAL_DELIVERY_OFFICE_POINT;if(typeof raw!=='string'||raw.length===0||raw.length>512)return null;
  try{testConfig(env.REGAL_TEST_DATABASE_URL,config);return normalize(JSON.parse(raw));}catch(_){return null;}
}
function install(mp,{office:configured,getContext,now=Date.now}){
  const office=normalize(configured);if(!office||typeof getContext!=='function')throw new Error('Invalid delivery office');
  // The actual dispatcher is a native static ped; no fake workplace is
  // advertised if it could not be instantiated. Verified coordinates required.
  const npc=mp.peds.new(mp.joaat('s_m_m_postal_01'),new mp.Vector3(office.x,office.y,office.z),{dynamic:false,frozen:true,invincible:true,heading:office.heading,dimension:office.dimension});
  if(!npc||typeof mp.peds.exists!=='function'||!mp.peds.exists(npc)){try{npc?.destroy?.();}catch(_){}throw new Error('Dispatcher unavailable');}
  const requests=new WeakMap();
  const allowed=p=>{try{return !!getContext(p)&&p.dimension===office.dimension&&mp.peds.exists(npc);}catch(_){return false;}};
  function announce(p){if(allowed(p))try{p.call(ns+'available',[]);}catch(_){};}
  mp.events.add(ns+'request',(p,...args)=>{
    const [key]=args;if(args.length!==1||typeof key!=='string'||!/^[a-zA-Z0-9_.:-]{1,64}$/.test(key)||!allowed(p)||!Number.isFinite(p.health)||p.health<=0)return;
    const t=now();if(t-(requests.get(p)??-Infinity)<1000)return;requests.set(p,t);
    // Only public job identity plus server-confirmed office; no price, XP or permission claims.
    try{p.call(ns+'result',[key,JSON.stringify({status:'ready',jobs:[{id:'courier',office:position(office)}]})]);}catch(_){}
  });
  mp.events.add('playerQuit',p=>requests.delete(p));
  return {announce};
}
module.exports={options,install};
