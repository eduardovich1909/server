'use strict';
// Server-only provisional price model. The distance is a planar/3D straight-line
// lower bound, never a road length or a reward for speed or player-reported travel.
const {validRoute}=require('./courier');
const {routeScope}=require('./progression');
const TYPES=['documents','food','parcel','fragile','batch'];
const MAX_QUOTE=1000000;
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
function normalizeRates(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==TYPES.length)return null;
  const result={};
  for(const type of TYPES){
    if(!Object.prototype.hasOwnProperty.call(raw,type))return null;
    const r=raw[type];
    if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==3||
      !int(r.base,1,100000)||!int(r.per100m,1,1000)||!int(r.complexity,0,100000))return null;
    result[type]=Object.freeze({base:r.base,per100m:r.per100m,complexity:r.complexity});
  }
  return Object.freeze(result);
}
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const same=(a,b)=>a.x===b.x&&a.y===b.y&&a.z===b.z&&a.dimension===b.dimension;
// Validate actual server route independently of any old fixed reward field.
const validGeometry=r=>r&&validRoute({...r,reward:'1'})&&routeScope(r,true);
function total(rate,meters,count){
  const n=rate.base+rate.per100m*Math.ceil(meters/100)+rate.complexity*count;
  return int(n,count,MAX_QUOTE)?n:null;
}
function quoteSingle(route,raw){
  const cfg=normalizeRates(raw);
  if(!cfg||!validGeometry(route)||!TYPES.slice(0,4).includes(route.type))return null;
  const distanceMeters=Math.ceil(2*distance(route.pickup,route.dropoff));
  const price=total(cfg[route.type],distanceMeters,1);
  return price===null?null:{reward:String(price),distanceMeters};
}
// Maximum five stops, so exact permutation search is bounded (120 paths).
// Include a return to the same warehouse. This avoids charging for each
// individual warehouse round trip in a multi-stop tour; the actual player's
// chosen order is free and does not change the already quoted total.
function shortestLoop(pickup,stops){
  let best=Infinity;
  function walk(last,rest,length){
    if(length>=best)return;
    if(rest.length===0){best=Math.min(best,length+distance(last,pickup));return;}
    for(let i=0;i<rest.length;i++)walk(rest[i],rest.filter((_,k)=>k!==i),length+distance(last,rest[i]));
  }
  walk(pickup,stops,0);return Math.ceil(best);
}
function quoteBatch(routes,raw){
  const cfg=normalizeRates(raw);
  if(!cfg||!Array.isArray(routes)||routes.length<3||routes.length>5||!routes.every(r=>validGeometry(r)&&r.type==='parcel')||
    new Set(routes.map(r=>r.id)).size!==routes.length||!routes.every(r=>same(r.pickup,routes[0].pickup)))return null;
  for(let i=0;i<routes.length;i++)for(let j=0;j<i;j++)if(distance(routes[i].dropoff,routes[j].dropoff)<=6)return null;
  const distanceMeters=shortestLoop(routes[0].pickup,routes.map(r=>r.dropoff)),price=total(cfg.batch,distanceMeters,routes.length);
  if(price===null)return null;
  const share=Math.floor(price/routes.length),remainder=price%routes.length;
  // Stable remainder assignment by server route ID regardless of input order;
  // every address has an immutable independent receipt, never a completion bonus.
  const lines=routes.map(r=>r.id).sort().map((id,i)=>({id,reward:String(share+(i<remainder?1:0))}));
  return {reward:String(price),distanceMeters,lines};
}
module.exports={normalizeRates,quoteSingle,quoteBatch};
