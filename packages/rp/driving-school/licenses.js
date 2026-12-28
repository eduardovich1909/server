'use strict';
// Internal driving-school contract: no remotely callable grant or exam event.
// The future native school adapter owns the training vehicle and pulses this
// registry from a bounded server timer, never from CEF coordinates or scores.
const fs=require('fs');const path=require('path');const {randomBytes}=require('crypto');
const {migrate}=require('../characters/store');
const {isWithin}=require('../inventory/world-proximity');
const categories=new Set(['A','B']);
const idOk=id=>typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const validIdentity=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&idOk(id);
const sameIdentity=(a,b)=>a&&b&&validIdentity(a.owner,a.characterId)&&a.owner===b.owner&&a.characterId===b.characterId;
const nameOk=id=>typeof id==='string'&&/^[a-z0-9_-]{1,48}$/.test(id);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const point=(p,dim)=>p&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)&&Number.isSafeInteger(dim)&&dim>=0?Object.freeze({x:p.x,y:p.y,z:p.z,dimension:dim}):null;
const fields='category,exam_id AS "examId",route_id AS "routeId",checkpoints,elapsed_ms AS "elapsedMs",issued_at AS "issuedAt"';
const license=r=>({...r,issuedAt:new Date(r.issuedAt).toISOString()});
async function prepareLicenses(c){
  await migrate(c);
  const sql=fs.readFileSync(path.join(__dirname,'052_driving_licenses.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=52')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(52)');
  });
}
async function listLicenses(c,owner,id){
  if(!validIdentity(owner,id))return [];
  const rows=(await c.query('SELECT '+fields+' FROM regal_driving_licenses WHERE character_id IN (SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2) ORDER BY category',[owner,id])).rows;
  return rows.map(license);
}
async function hasLicense(c,owner,id,category){
  if(!categories.has(category)||!validIdentity(owner,id))return false;
  const r=await c.query('SELECT 1 FROM regal_driving_licenses WHERE category=$3 AND character_id IN (SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2)',[owner,id,category]);
  return r.rows.length===1;
}
function normalizeRoute(raw){
  if(!raw||!nameOk(raw.id)||!categories.has(raw.category)||!Number.isInteger(raw.modelHash)||raw.modelHash< -2147483648||raw.modelHash>4294967295||raw.modelHash===0||
    !Number.isInteger(raw.maxSeconds)||raw.maxSeconds<30||raw.maxSeconds>1200||!Array.isArray(raw.points)||raw.points.length<3||raw.points.length>20)return null;
  const points=[];
  for(const entry of raw.points){
    const p=point(entry,entry?.dimension);if(!p)return null;
    if(points.length&&(p.dimension!==points[0].dimension||distance(p,points[points.length-1])>500||points.some(prior=>distance(p,prior)<20)))return null;
    points.push(p);
  }
  return Object.freeze({id:raw.id,category:raw.category,modelHash:raw.modelHash,maxSeconds:raw.maxSeconds,points:Object.freeze(points)});
}
const revoked=Object.freeze(new Error('EXAM_NOT_CURRENT'));
async function commitLicense(c,s,elapsed,current){
  // Private to the registry; no generic issueLicense export.
  try{
    return await c.tx(async t=>{
      if(!current())throw revoked;
      const owned=await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[s.identity.owner,s.identity.characterId]);
      if(!owned.rows.length||!current())throw revoked;
      const prior=await t.query('SELECT '+fields+' FROM regal_driving_licenses WHERE character_id=$1 AND category=$2',[s.identity.characterId,s.route.category]);
      if(!current())throw revoked;
      if(prior.rows.length)return {code:'already_licensed',license:license(prior.rows[0])};
      const r=await t.query('INSERT INTO regal_driving_licenses(character_id,category,exam_id,route_id,checkpoints,elapsed_ms) VALUES($1,$2,$3,$4,$5,$6) RETURNING '+fields,[s.identity.characterId,s.route.category,s.id,s.route.id,s.route.points.length,elapsed]);
      if(!current())throw revoked;
      return {code:'passed',license:license(r.rows[0])};
    },()=>{
      // Final authorization in the same continuation as COMMIT submission.
      // A cancellation after the INSERT callback has returned must roll back
      // the license, not let a retired exam issue a permanent entitlement.
      if(!current())throw revoked;
    });
  }catch(e){if(e===revoked)return {code:'failed'};return {code:'unavailable'};}
}
function createExamRegistry(c,{routes,getContext,ownsExamVehicle,now=Date.now,limit=64}){
  if(!Array.isArray(routes)||routes.length<1||routes.length>8||typeof getContext!=='function'||typeof ownsExamVehicle!=='function'||!Number.isSafeInteger(limit)||limit<1||limit>256)throw Error('Invalid exam registry');
  const catalog=new Map();
  for(const raw of routes){const r=normalizeRoute(raw);if(!r||catalog.has(r.id))throw Error('Invalid exam route');catalog.set(r.id,r);}
  const players=new Map(),characters=new Map(),vehicles=new Map();
  function context(p){try{return getContext(p);}catch(_){return null;}}
  function remove(s){
    if(players.get(s.player)===s)players.delete(s.player);
    if(characters.get(s.identity.characterId)===s)characters.delete(s.identity.characterId);
    if(vehicles.get(s.vehicle)===s)vehicles.delete(s.vehicle);
  }
  function live(s){
    try{
      const p=s.player,v=s.vehicle;
      if(players.get(p)!==s||characters.get(s.identity.characterId)!==s||vehicles.get(v)!==s||!sameIdentity(context(p),s.identity)||
         !Number.isFinite(p.health)||p.health<=0||p.vehicle!==v||p.seat!==0||v.getOccupant(0)!==p||
         ownsExamVehicle(p,v,s.route)!==true||!Number.isInteger(v.model)||(v.model>>>0)!==(s.route.modelHash>>>0))return null;
      const pos=point(v.position,v.dimension),ped=point(p.position,p.dimension),velocity=v.velocity;
      if(!pos||!ped||pos.dimension!==s.route.points[0].dimension||!isWithin(ped,pos,5)||!velocity||
         ![velocity.x,velocity.y,velocity.z,v.bodyHealth,v.engineHealth].every(Number.isFinite)||v.bodyHealth<800||v.engineHealth<800)return null;
      return {pos,speed:Math.hypot(velocity.x,velocity.y,velocity.z),body:v.bodyHealth,engine:v.engineHealth};
    }catch(_){return null;}
  }
  const state=s=>({code:'active',examId:s.id,category:s.route.category,next:s.next,total:s.route.points.length,point:s.route.points[s.next]});
  async function begin(player,vehicle,routeId){
    const r=catalog.get(routeId),ctx=context(player);
    if(!r||!ctx||!validIdentity(ctx.owner,ctx.characterId)||!vehicle)return {code:'denied'};
    if(players.has(player)||characters.has(ctx.characterId)||vehicles.has(vehicle))return {code:'busy'};
    if(players.size>=limit)return {code:'capacity'};
    const s={player,vehicle,identity:{owner:ctx.owner,characterId:ctx.characterId},route:r,id:randomBytes(16).toString('hex'),state:'checking'};
    players.set(player,s);characters.set(ctx.characterId,s);vehicles.set(vehicle,s);
    let sample=live(s);
    if(!sample||sample.speed>2||!isWithin(sample.pos,r.points[0],5)){remove(s);return {code:'denied'};}
    try{
      // Check the actual owner even when no license row exists.
      const owner=await c.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2',[ctx.owner,ctx.characterId]);
      if(!owner.rows.length){remove(s);return {code:'denied'};}
      const licensed=await hasLicense(c,ctx.owner,ctx.characterId,r.category);
      sample=live(s);
      if(!sample||sample.speed>2||!isWithin(sample.pos,r.points[0],5)){remove(s);return {code:'denied'};}
      if(licensed){remove(s);return {code:'already_licensed'};}
      const time=now();if(!Number.isFinite(time)){remove(s);return {code:'unavailable'};}
      Object.assign(s,{state:'running',start:time,last:time,position:sample.pos,body:sample.body,engine:sample.engine,next:1});
      return {...state(s),code:'started'};
    }catch(_){remove(s);return {code:'unavailable'};}
  }
  async function pulse(player){
    const s=players.get(player);
    if(!s)return {code:'missing'};
    if(s.state!=='running')return {code:'busy'};
    const fail=()=>{remove(s);return {code:'failed'};};
    const t=now(),delta=t-s.last,elapsed=t-s.start,sample=live(s);
    const safe=v=>v&&v.speed<=19.5&&v.body>=s.body-80&&v.engine>=s.engine-80;
    if(!safe(sample)||!Number.isFinite(t)||delta<0||delta>2000||elapsed>s.route.maxSeconds*1000)return fail();
    // Require consecutive server observations and bound displacement. Too-frequent
    // calls cannot advance a checkpoint; losing samples or a large jump fails.
    if(delta<100)return state(s);
    if(distance(sample.pos,s.position)>20*delta/1000+2)return fail();
    s.last=t;s.position=sample.pos;
    const final=s.next===s.route.points.length-1;
    if(!isWithin(sample.pos,s.route.points[s.next],5)||final&&sample.speed>2)return state(s);
    if(!final){s.next++;return state(s);}
    if(elapsed<1000)return fail();
    s.state='committing';
    const current=()=>{const v=live(s),t=now();return Boolean(safe(v)&&v.speed<=2&&Number.isFinite(t)&&t>=s.last&&t-s.last<=2000&&t-s.start<=s.route.maxSeconds*1000&&isWithin(v.pos,s.route.points[s.next],5));};
    const result=await commitLicense(c,s,Math.floor(elapsed),current);
    remove(s);return result;
  }
  function cancel(p){const s=players.get(p);if(s)remove(s);}
  return {begin,pulse,cancel};
}
module.exports={prepareLicenses,listLicenses,hasLicense,normalizeRoute,createExamRegistry};
