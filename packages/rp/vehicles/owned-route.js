'use strict';
// Private one-shot route request from an actual trusted observed garage row.
// No events, network route claims, native setters, focus close or boot.
const {vehicleId}=require('./ownership');
const TTL=8000,MAX_PENDING=4,clock=()=>Number(process.hrtime.bigint()/1000000n);
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const scope=i=>object(i)&&typeof i.owner==='string'&&i.owner.length>=1&&i.owner.length<=128&&
  typeof i.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(i.characterId)&&!/\s/.test(i.characterId)&&Number(i.characterId)<=2147483647;
const binding=b=>object(b)&&vehicleId(b.vehicleId)&&!/\s/.test(b.vehicleId)&&typeof b.model==='string'&&
  /^[a-z][a-z0-9_]{0,31}$/.test(b.model)&&!/\s/.test(b.model)&&object(b.lease);
const pointValid=p=>p&&Number.isSafeInteger(p.dimension)&&p.dimension>=0&&['x','y','z'].every(k=>Number.isFinite(p.position?.[k])&&Math.abs(p.position[k])<=100000);
const result=code=>({code});
function createOwnedVehicleRoute({garage,getIdentity,resolveObservedRow,canUseRoute,nativeWaypointAccepted,placeWaypoint,now=clock}={}){
  if(nativeWaypointAccepted!==true||!garage||typeof garage.withOwnedNativeLocation!=='function'||
    [getIdentity,resolveObservedRow,canUseRoute,placeWaypoint,now].some(f=>typeof f!=='function'))throw new TypeError('Missing accepted private waypoint contract');
  const pending=new WeakSet(),actors=new Set(),spent=new WeakSet(),active=new WeakMap();
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_e){return null;}}
  function observe(p,row){
    try{
      const i=getIdentity(p);if(!scope(i)||canUseRoute(p,i,row)!==true)return null;
      const owner=i.owner,characterId=i.characterId,b=resolveObservedRow(p,i,row);
      if(!binding(b)||getIdentity(p)!==i||i.owner!==owner||i.characterId!==characterId)return null;
      return {identity:i,owner,characterId,id:b.vehicleId,model:b.model,lease:b.lease};
    }catch(_e){return null;}
  }
  function current(p,s){
    if(active.get(p)!==s)return false;
    const t=time();if(t===null||t<s.last||t>=s.deadline){active.delete(p);return false;}
    const a=observe(p,s.row);
    if(!a||a.identity!==s.identity||a.owner!==s.owner||a.characterId!==s.characterId||a.id!==s.id||a.model!==s.model||a.lease!==s.lease){active.delete(p);return false;}
    s.last=t;return true;
  }
  async function request(p,row,...extra){
    if(extra.length||!object(p)||!object(row))return result('invalid');
    const a=observe(p,row),t=time();if(!a||t===null)return result('denied');
    const k=JSON.stringify([a.owner,a.characterId]);
    if(pending.has(p)||actors.has(k)||actors.size>=MAX_PENDING)return result('busy');
    if(spent.has(row))return result('denied');
    // Current server-observed row capability is spent even if proof is lost;
    // a new explicit request needs a freshly observed row, never retry by ID.
    spent.add(row);pending.add(p);actors.add(k);
    const s={...a,row,last:t,deadline:t+TTL};active.set(p,s);
    let attempted=false,acknowledged=false;
    try{
      if(!current(p,s))return result('denied');
      const done=await garage.withOwnedNativeLocation(p,s.identity,s.id,s.model,async(point,guard)=>{
        if(attempted||!pointValid(point)||typeof guard!=='function')return false;
        const live=()=>{try{return current(p,s)&&guard()===true&&current(p,s);}catch(_e){return false;}};
        if(!live())return false;
        const attempt=Object.freeze({}),{x,y,z}=point.position,target=Object.freeze({position:Object.freeze({x,y,z}),dimension:point.dimension});
        attempted=true;
        // Explicit accepted provider only; a raw remote/CEF boolean or a void
        // setter return is never proof. Provider must check live before setting.
        const ack=await placeWaypoint(p,attempt,target,live);
        acknowledged=object(ack)&&Object.keys(ack).length===5&&['kind','attempt','x','y','dimension'].every(k=>Object.prototype.hasOwnProperty.call(ack,k))&&ack.kind==='confirmed'&&ack.attempt===attempt&&ack.x===target.position.x&&ack.y===target.position.y&&
          ack.dimension===target.dimension&&live();
        return acknowledged;
      });
      if(attempted)return done===true&&acknowledged&&current(p,s)?result('routed'):result('unknown');
      return current(p,s)?result('unavailable'):result('denied');
    }catch(_e){return result(attempted?'unknown':current(p,s)?'unavailable':'denied');}
    finally{if(active.get(p)===s)active.delete(p);pending.delete(p);actors.delete(k);}
  }
  const invalidate=p=>{if(object(p))active.delete(p);};
  return Object.freeze({request,invalidate});
}
module.exports={createOwnedVehicleRoute};
