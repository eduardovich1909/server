'use strict';
const {normalizeBay}=require('../vehicles/native');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const {prepareLicenses,listLicenses}=require('./licenses');
const ns='regal:school:',jobs='regal:jobs:';
const keyOk=k=>typeof k==='string'&&/^[a-zA-Z0-9_.:-]{1,64}$/.test(k);
function install(mp,{settings,getStore,getContext,startExam,now=Date.now,registerDirectory=false}){
  if(!Array.isArray(settings)||settings.length!==2||typeof getStore!=='function'||typeof getContext!=='function'||typeof startExam!=='function'||typeof mp?.peds?.new!=='function'||typeof mp.peds.exists!=='function')throw new Error('Invalid school instructors');
  const groups=[],seen=new Set();
  for(const entry of settings){
    const bay=normalizeBay(entry.bay),category=entry.category;
    if(!bay||!['A','B'].includes(category)||seen.has(category))throw new Error('Invalid instructor category');
    seen.add(category);const office={...bay.kiosk,dimension:bay.dimension};
    const same=groups.find(g=>g.office.x===office.x&&g.office.y===office.y&&g.office.z===office.z&&g.office.dimension===office.dimension);
    if(same){same.categories.push(category);continue;}
    if(groups.some(g=>isWithin(g.office,office,6)))throw new Error('Instructor kiosks overlap');
    groups.push({office,heading:bay.heading,categories:[category]});
  }
  // All-or-nothing physical instructors, never advertise a failed entity.
  try{for(const g of groups){g.npc=mp.peds.new(mp.joaat('s_m_m_autoshop_01'),new mp.Vector3(g.office.x,g.office.y,g.office.z),{dynamic:false,frozen:true,invincible:true,heading:g.heading,dimension:g.office.dimension});if(!g.npc||!mp.peds.exists(g.npc))throw new Error('Instructor unavailable');}}
  catch(e){for(const g of groups)try{g.npc?.destroy?.();}catch(_){}throw e;}
  const requests=new WeakMap(),offers=new WeakMap(),lastDirectory=new WeakMap();let initialization;
  function context(p){try{const c=getContext(p);return c&&typeof c.owner==='string'&&typeof c.characterId==='string'&&Number.isFinite(p.health)&&p.health>0?c:null;}catch(_){return null;}}
  function available(p,near=false){
    if(!context(p))return [];
    const group=groups.filter(g=>{try{return mp.peds.exists(g.npc)&&p.dimension===g.office.dimension&&(!near||isWithin(interactionOrigin(p),g.office,3));}catch(_){return false;}});
    return group.flatMap(g=>g.categories.map(category=>({category,office:g.office})));
  }
  const directory=p=>available(p);
  function announce(p){const schools=directory(p);if(!schools.length)return;try{p.call(ns+'locations',[JSON.stringify(schools)]);p.call(jobs+'available',[]);}catch(_){}}
  function connection(){if(!initialization)initialization=Promise.resolve().then(getStore).then(async s=>{await prepareLicenses(s.connection);return s.connection;}).catch(e=>{initialization=null;throw e;});return initialization;}
  async function open(p,...args){
    const [key]=args,c=context(p);if(args.length!==1||!keyOk(key)||!c||!available(p,true).length)return;
    const t=now(),prior=requests.get(p);if(prior&&(prior.busy||t-prior.at<1000))return;
    offers.delete(p);const request={at:t,busy:true,owner:c.owner,id:c.characterId};requests.set(p,request);
    const current=()=>{const v=context(p);return requests.get(p)===request&&v&&v.owner===request.owner&&v.characterId===request.id;};
    try{
      const licenses=await listLicenses(await connection(),request.owner,request.id);
      if(!current())return;const schools=available(p,true).map(e=>({...e,licensed:licenses.some(l=>l.category===e.category)}));if(!schools.length)return;
      offers.set(p,{key,owner:request.owner,id:request.id,until:now()+30000,categories:schools.filter(e=>!e.licensed).map(e=>e.category)});
      p.call(ns+'officeResult',[key,JSON.stringify({status:'ready',schools})]);
    }catch(_){if(current()&&available(p,true).length)try{p.call(ns+'officeResult',[key,JSON.stringify({status:'unavailable'})]);}catch(_){}}
    finally{if(requests.get(p)===request)request.busy=false;}
  }
  async function start(p,...args){
    const [key,category]=args,c=context(p),offer=offers.get(p);
    if(args.length!==2||!keyOk(key)||!c||!offer||offer.key!==key||offer.owner!==c.owner||offer.id!==c.characterId||now()>offer.until||!offer.categories.includes(category)||!available(p,true).some(e=>e.category===category))return;
    offers.delete(p);await startExam(p,category);
  }
  mp.events.add(ns+'officeOpen',open);mp.events.add(ns+'officeStart',start);
  if(registerDirectory)mp.events.add(jobs+'request',(p,...args)=>{
    const [key]=args;if(args.length!==1||!keyOk(key)||!context(p)||now()-(lastDirectory.get(p)??-Infinity)<1000)return;
    lastDirectory.set(p,now());const schools=directory(p);if(schools.length)try{p.call(jobs+'result',[key,JSON.stringify({status:'ready',jobs:[],schools})]);}catch(_){}
  });
  const clear=p=>{offers.delete(p);requests.delete(p);lastDirectory.delete(p);};
  mp.events.add('playerQuit',clear);mp.events.add('playerDeath',clear);mp.events.add('playerSpawn',clear);
  return {directory,announce};
}
module.exports={install};
