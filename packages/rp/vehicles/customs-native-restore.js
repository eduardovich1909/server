'use strict';
// Closed host: official server-side indexed Vehicle.getMod/setMod only, on a
// freshly staged generation which a trusted lifecycle has NOT exposed. No
// spawn, release, migration, debit, remote, retry, or permanent-state claim.
const {createCustomsCatalog}=require('./customs');
const {createCustomsRestorePlan}=require('./customs-restore');
const {vehicleId}=require('./ownership');
const object=v=>!!v&&typeof v==='object';
const id=v=>Number.isSafeInteger(v)&&v>=0;
const hash=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295&&(v>>>0)!==0;
const validPoint=p=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000);
const samePoint=(a,b)=>a&&b&&['x','y','z'].every(k=>a[k]===b[k]);
// Conservative documented indexed types only. Excludes toggles, ambiguous
// extensions, and unknown indices. Catalogue alone is not model compatibility.
const indexed=s=>s.kind==='index'&&((s.nativeSlot>=0&&s.nativeSlot<=16)||(s.nativeSlot>=23&&s.nativeSlot<=40)||s.nativeSlot===48);
const matches=(p,q)=>p.owner===q.owner&&p.characterId===q.characterId&&p.id===q.id&&p.session===q.session;
const validClaim=p=>object(p)&&typeof p.owner==='string'&&p.owner.length>0&&p.owner.length<=128&&typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&Number(p.characterId)<=2147483647&&vehicleId(p.id)&&object(p.session);
const result=code=>({code});
const clock=()=>Number(process.hrtime.bigint()/1000000n),TTL=8000;
// Same process, even if a closed host is accidentally constructed twice.
// New native generations after a full restart require a new durable read.
const busy=new WeakSet(),retired=new WeakSet(),busyEntity=new WeakSet(),retiredEntity=new WeakSet();
function createCustomsNativeRestore({mp,catalog:raw,approved,db,nativeRestorationAccepted,quarantineDimension,isCurrent,resolveQuarantined,now=clock}={}){
 const catalog=createCustomsCatalog(raw,approved),vehicles=mp?.vehicles,players=mp?.players;
 if(!catalog||nativeRestorationAccepted!==true||!id(quarantineDimension)||quarantineDimension===0||quarantineDimension>2147483647||typeof mp?.joaat!=='function'||
  ![players,vehicles].every(p=>typeof p?.at==='function'&&typeof p?.exists==='function')||typeof players?.toArray!=='function'||
  typeof now!=='function'||typeof isCurrent!=='function'||typeof resolveQuarantined!=='function'||typeof db?.tx!=='function')throw TypeError('Missing accepted closed indexed restoration host');
 function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_err){return null;}}
 function emptyDimension(){
  const n=players.length,list=players.toArray();
  if(!id(n)||n>512||!Array.isArray(list)||list.length!==n||new Set(list).size!==n)return false;
  for(const p of list){const key=p?.id;if(!id(key)||players.at(key)!==p||players.exists(p)!==true||!id(p.dimension)||p.dimension===quarantineDimension||p.id!==key)return false;}
  return players.length===n;
 }
 function sample(p){
  try{
   if(isCurrent(p)!==true)return null;
   const r=resolveQuarantined(p);
   if(!object(r))return null;
   const {generation,entity:e,model}=r;
   if(!object(generation)||!object(e)||typeof model!=='string')return null;
   const exactRecord=()=>resolveQuarantined(p)===r&&r.state==='quarantined'&&r.owner===p.owner&&r.characterId===p.characterId&&r.vehicleId===p.id&&r.generation===generation&&r.entity===e&&r.model===model;
   if(!exactRecord())return null;
   const key=e.id,expected=mp.joaat(model),point=e.position;
   if(!validPoint(point))return null;
   const position={x:point.x,y:point.y,z:point.z};
   const present=()=>id(key)&&e.id===key&&vehicles.at(key)===e&&vehicles.exists(e)===true&&e.id===key&&hash(e.model)&&hash(expected)&&(e.model>>>0)===(expected>>>0)&&e.dimension===quarantineDimension;
   const stopped=()=>{const v=e.velocity,o=e.getOccupants();return e.engine===false&&v&&[v.x,v.y,v.z].every(n=>n===0)&&Array.isArray(o)&&o.length===0;};
   for(let i=0;i<2;i++)if(!exactRecord()||!present()||!stopped()||!emptyDimension()||!present()||!samePoint(position,e.position)||isCurrent(p)!==true)return null;
   if(!exactRecord()||!present()||!exactRecord()||isCurrent(p)!==true)return null;
   return {record:r,generation,entity:e,key,model,position};
  }catch(_err){return null;}
 }
 function same(a,b){return !!b&&a.record===b.record&&a.generation===b.generation&&a.entity===b.entity&&a.key===b.key&&a.model===b.model&&samePoint(a.position,b.position);}
 async function apply(claim,...extra){
  let p,initial,start;
  try{if(extra.length||!validClaim(claim))return result('denied');p=Object.freeze({owner:claim.owner,characterId:claim.characterId,id:claim.id,session:claim.session});start=time();initial=sample(p);}catch(_err){return result('denied');}
  if(!initial||start===null)return result('denied');
  const {generation,entity}=initial;
  if(retired.has(generation)||retiredEntity.has(entity))return result('attempted');
  if(busy.has(generation)||busyEntity.has(entity))return result('busy');
  busy.add(generation);busyEntity.add(entity);
  let attempted=false,completed=false,expectedValues=null;
  let last=start,lost=false;
  const current=q=>{
   const t=time();if(lost||t===null||t<last||t>=start+TTL||!matches(p,q)||!busy.has(generation)||!busyEntity.has(entity)||!same(initial,sample(p))){lost=true;return false;}
   const after=time();if(after===null||after<t||after>=start+TTL){lost=true;return false;}last=after;return true;
  };
  const retire=()=>{retired.add(generation);retiredEntity.add(entity);attempted=true;};
  function read(slot){
   if(!current(p))throw Error('scope lost');
   const get=entity.getMod;if(typeof get!=='function'||!current(p))throw Error('getter unavailable');
   const value=Reflect.apply(get,entity,[slot.nativeSlot]);
   if(!current(p)||!Number.isInteger(value)||!slot.options.some(o=>o.nativeValue===value))throw Error('unapproved native sample');
   return value;
  }
  function verify(list){return list.every(row=>read(row.slot)===row.value);}
  try{
   const restore=createCustomsRestorePlan({catalog:raw,approved,db,isCurrent:current});
   const answer=await restore.withLockedPlan(p,plan=>{
    const model=catalog.read(initial.model);
    if(!current(p)||!model||plan.model!==model.model||plan.catalogVersion!==catalog.version||plan.catalogDigest!==catalog.digest)return result('denied');
    const list=[];
    for(const entry of plan.entries){
     const slot=model.slots.find(s=>s.key===entry.slot),option=slot?.options.find(o=>o.key===entry.option);
     // No inferred stock or toggle conversion; paid target must have an
     // explicitly accepted bounded index. Raw 255 is not assumed to be stock.
     if(!slot||!indexed(slot)||!option||!Number.isInteger(option.nativeValue)||option.nativeValue<0||option.nativeValue>254)return result('unavailable');
     list.push({slot,value:option.nativeValue});
    }
    let before;
    try{before=list.map(row=>({slot:row.slot,value:read(row.slot)}));if(!verify(before))return result('unavailable');}catch(_err){return result(current(p)?'unavailable':'denied');}
    if(!current(p))return result('denied');
    if(typeof entity.setMod!=='function'||!current(p))return result(current(p)?'unavailable':'denied');
    for(let i=0;i<list.length;i++){
     if(!current(p)||!verify(before))return result(attempted?'uncertain':'unavailable');
     const row=list[i];if(before[i].value===row.value)continue;
     // Retire BEFORE the call. A throw or silent failure may have modified
     // native state. Never compensate/replay on the same entity/generation.
     const set=entity.setMod;if(typeof set!=='function'||!current(p))return result(attempted?'uncertain':'unavailable');
     retire();Reflect.apply(set,entity,[row.slot.nativeSlot,row.value]);before[i]={slot:row.slot,value:row.value};
     if(!current(p)||!verify(before))return result('uncertain');
    }
    if(!current(p)||!verify(list))return result(attempted?'uncertain':'unavailable');
    expectedValues=list;completed=true;retired.add(generation);retiredEntity.add(entity);
    return {code:'sampled',releaseEnabled:false};
   });
   // A successful native readback does not prove SQL acknowledgement,
   // permanence, client visibility or permission to expose the entity.
   if(answer.code==='sampled'&&completed&&current(p)&&verify(expectedValues))return answer;
   return result(attempted||completed?'uncertain':answer.code);
  }catch(_err){return result(attempted||completed?'uncertain':current(p)?'unavailable':'denied');}
  finally{busy.delete(generation);busyEntity.delete(entity);}
 }
 return Object.freeze({apply});
}
module.exports={createCustomsNativeRestore};
