'use strict';
// Closed SELECT-only own-nearby projection. No preparation, write adapter,
// native/network events, identity grants or transfer handles.
const {isWithin}=require('./world-proximity');
const LIMIT=30,RADIUS=3,WORLD_BOUND=100000,MAX_DIMENSION=4294967295;
const UNAVAILABLE=Object.freeze({mode:'preview',status:'unavailable'});
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&
  keys.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const characterId=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&Number(v)<=2147483647;
const dropId=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&(v.length<19||v<='9223372036854775807');
const dimension=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_DIMENSION;
const coord=v=>Number.isFinite(v)&&Math.abs(v)<=WORLD_BOUND;
const item=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,47}$/.test(v)&&v!=='delivery_parcel';
const label=v=>typeof v==='string'&&v.length>=1&&v.length<=64&&v.trim()===v&&!/[\x00-\x1f\x7f<>]/.test(v);
const quantity=v=>Number.isInteger(v)&&v>=1&&v<=9999;
function validateNearbyPreview(raw){
  try{
    if(raw?.mode!=='preview')return null;
    if(raw.status==='unavailable')return exact(raw,['mode','status'])?UNAVAILABLE:null;
    if(!exact(raw,['mode','status','items'])||raw.status!=='ready'||!Array.isArray(raw.items)||raw.items.length>LIMIT)return null;
    const rows=[];
    for(let i=0;i<raw.items.length;i++){
      const r=raw.items[i];
      if(!exact(r,['viewSlot','item','label','quantity'])||r.viewSlot!==i+1||!item(r.item)||!label(r.label)||!quantity(r.quantity))return null;
      rows.push(Object.freeze({viewSlot:r.viewSlot,item:r.item,label:r.label,quantity:r.quantity}));
    }
    return Object.freeze({mode:'preview',status:'ready',items:Object.freeze(rows)});
  }catch(_){return null;}
}
function point(sample){
  try{
    const p=sample(),{x,y,z,dimension:d}=p;
    return [x,y,z].every(coord)&&dimension(d)?{x,y,z,dimension:d}:null;
  }catch(_){return null;}
}
const fields=['characterId','dropId','x','y','z','dimension','item','label','quantity'];
function project(rows,id,after){
  // No matched character/migration is UNKNOWN, not an empty world. The sole
  // SQL LEFT JOIN sentinel establishes the owner row and no own stacks.
  if(!Array.isArray(rows)||rows.length===0||rows.length>LIMIT)return UNAVAILABLE;
  const visible=[],ids=new Set();
  for(const r of rows){
    if(!exact(r,fields)||r.characterId!==id)return UNAVAILABLE;
    if(r.dropId===null){
      if(rows.length!==1||fields.slice(1).some(k=>r[k]!==null))return UNAVAILABLE;
      continue;
    }
    if(!dropId(r.dropId)||ids.has(r.dropId)||r.dimension!==String(after.dimension)||
      ![r.x,r.y,r.z].every(coord)||!item(r.item)||!label(r.label)||!quantity(r.quantity))return UNAVAILABLE;
    ids.add(r.dropId);
    if(isWithin(after,{x:r.x,y:r.y,z:r.z,dimension:after.dimension},RADIUS))
      visible.push({viewSlot:visible.length+1,item:r.item,label:r.label,quantity:r.quantity});
  }
  return validateNearbyPreview({mode:'preview',status:'ready',items:visible})||UNAVAILABLE;
}
async function readNearbyPreview(c,owner,id,sample){
  // The trusted host samples actual native on-foot/live position and checks
  // the same selected session each time; never use client coordinates.
  if(typeof c?.query!=='function'||typeof owner!=='string'||owner.length<1||owner.length>128||!characterId(id)||typeof sample!=='function')
    return UNAVAILABLE;
  const before=point(sample);if(!before)return UNAVAILABLE;
  try{
    // Include the selected character as the left side. The explicit migration
    // marker prevents an orphan schema from becoming an affirmative empty view.
    // Read all bounded own stacks in the sampled dimension; final filtering
    // uses the newly observed point, not the pre-await position.
    const result=await c.query(`SELECT ch.id::text AS "characterId",g.id::text AS "dropId",g.x,g.y,g.z,
      g.dimension::text AS dimension,g.item_key AS item,cat.label,g.quantity
      FROM regal_characters ch
      LEFT JOIN regal_ground_items g ON g.character_id=ch.id AND g.dimension=$3
      LEFT JOIN regal_inventory_catalog cat ON cat.item_key=g.item_key
      WHERE ch.id=$1 AND ch.owner_id=$2 AND EXISTS(SELECT 1 FROM regal_migrations WHERE version=45)
      ORDER BY g.id LIMIT 31`,[id,owner,before.dimension]);
    const after=point(sample);
    if(!after||after.dimension!==before.dimension)return UNAVAILABLE;
    return project(result?.rows,id,after);
  }catch(_){return UNAVAILABLE;}
}
module.exports={readNearbyPreview,validateNearbyPreview};
