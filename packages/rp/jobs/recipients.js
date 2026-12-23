'use strict';
// Static server-owned recipient entities only. No client-reported entity IDs or coordinates.
const {isWithin}=require('../inventory/world-proximity');
const key=p=>JSON.stringify([p.x,p.y,p.z,p.dimension]);
function recipientPoints(warehouse,office=null){
  const groups=new Map();
  for(const route of [...warehouse.routes,...warehouse.batches.flatMap(g=>g.routes)]){
    const p=route.dropoff,k=key(p);
    if(groups.has(k))continue;
    if(office&&isWithin(p,office,6)||[...groups.values()].some(q=>isWithin(p,q,6)))return null;
    groups.set(k,p);
  }
  return groups;
}
function createRecipients(mp,warehouse){
  const points=recipientPoints(warehouse);
  if(!points||typeof mp?.peds?.new!=='function'||typeof mp.peds.exists!=='function'||typeof mp.peds.at!=='function'||typeof mp.joaat!=='function'||typeof mp.Vector3!=='function')throw new Error('Invalid recipient setup');
  const model=mp.joaat('a_m_y_business_01'),records=new Map(),created=[];
  if(!Number.isInteger(model))throw new Error('Invalid recipient model');
  function live(record){
    if(!record)return false;
    try{
      const {ped,id,point}=record;
      return mp.peds.exists(ped)===true&&mp.peds.at(id)===ped&&ped.id===id&&Number.isInteger(ped.model)&&(ped.model>>>0)===(model>>>0)&&isWithin({x:ped.position.x,y:ped.position.y,z:ped.position.z,dimension:ped.dimension},point,1);
    }catch(_){return false;}
  }
  try{
    for(const [k,p] of points){
      const ped=mp.peds.new(model,new mp.Vector3(p.x,p.y,p.z),{dynamic:false,frozen:true,invincible:true,heading:0,dimension:p.dimension});
      if(ped)created.push(ped);
      const record={ped,id:ped?.id,point:p};
      if(!Number.isInteger(record.id)||record.id<0||!live(record))throw new Error('Recipient unavailable');
      records.set(k,record);
    }
  }catch(e){for(const ped of created)try{if(mp.peds.exists(ped)&&mp.peds.at(ped.id)===ped)ped.destroy();}catch(_){}throw e;}
  return {available:p=>{try{return live(records.get(key(p)));}catch(_){return false;}}};
}
module.exports={recipientPoints,createRecipients};
