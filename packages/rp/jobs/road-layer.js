'use strict';
// Optional local asset only. Operator must verify provenance and landmarks in GTA.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const G=require('../../../client_packages/regal/map/geometry');
const size=n=>Number.isSafeInteger(n)&&n>=256&&n<=8192;
const label=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
function calibrate(p){
 if(!p||!size(p.width)||!size(p.height)||!Array.isArray(p.anchors)||p.anchors.length<4||p.anchors.length>8)return null;
 const a=p.anchors;
 if(a.some(q=>!q||![q.x,q.y,q.u,q.v].every(Number.isFinite)||Math.abs(q.x)>100000||Math.abs(q.y)>100000||q.u<0||q.u>p.width||q.v<0||q.v>p.height))return null;
 const span=k=>Math.max(...a.map(q=>q[k]))-Math.min(...a.map(q=>q[k]));
 if(span('u')<p.width*.2||span('v')<p.height*.2||span('x')<100||span('y')<100)return null;
 // Require an actual two-dimensional spread of landmarks, not a diagonal.
 const area=Math.max(...a.flatMap(o=>a.flatMap(b=>a.map(c=>Math.abs((b.u-o.u)*(c.v-o.v)-(b.v-o.v)*(c.u-o.u))))));
 if(area<p.width*p.height*.04)return null;
 const avg=k=>a.reduce((s,q)=>s+q[k],0)/a.length,x=avg('x'),y=avg('y'),u=avg('u'),v=avg('v');
 const den=a.reduce((s,q)=>s+(q.x-x)**2+(q.y-y)**2,0);
 const scale=a.reduce((s,q)=>s+(q.x-x)*(q.u-u)-(q.y-y)*(q.v-v),0)/den;
 if(!Number.isFinite(scale)||scale<.01||scale>20)return null;
 const tx=u-x*scale,ty=v+y*scale;
 if(a.some(q=>Math.hypot(q.u-(tx+q.x*scale),q.v-(ty-q.y*scale))>Math.min(2,20*scale)))return null;
 const b={minX:-tx/scale,maxX:(p.width-tx)/scale,minY:(ty-p.height)/scale,maxY:ty/scale};
 return Object.values(b).every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)?b:null;
}
function options(env,dir=path.resolve(__dirname,'../../../client_packages/regal/map')){
 if(env.REGAL_DELIVERY_ROAD_LAYER_ENABLED!=='1'||env.REGAL_DELIVERY_EMBEDDED_MAP_ENABLED!=='1')return null;
 try{
  const raw=env.REGAL_DELIVERY_ROAD_LAYER_PROFILE;if(typeof raw!=='string'||raw.length>4096)return null;
  const p=JSON.parse(raw);
  if(!p||Object.keys(p).some(k=>!['width','height','source','attribution','permission','anchors','sha256'].includes(k))||!label(p.source,240)||!label(p.attribution,120)||!label(p.permission,240)||typeof p.sha256!=='string'||!/^[a-f0-9]{64}$/.test(p.sha256))return null;
  const bounds=calibrate(p);if(!bounds)return null;
  const file=path.join(dir,'authorized-map.png'),stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size<33||stat.size>8*1024*1024)return null;
  const png=fs.readFileSync(file);
  if(png.length!==stat.size||png.subarray(0,16).toString('hex')!=='89504e470d0a1a0a0000000d49484452'||png.readUInt32BE(16)!==p.width||png.readUInt32BE(20)!==p.height||crypto.createHash('sha256').update(png).digest('hex')!==p.sha256)return null;
  return G.roadLayer({width:p.width,height:p.height,...bounds,attribution:p.attribution,sha256:p.sha256},[]);
 }catch(_){return null;}
}
module.exports={calibrate,options};
