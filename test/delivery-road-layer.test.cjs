'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const road=require('../packages/rp/jobs/road-layer'),G=require('../client_packages/regal/map/geometry');
const anchors=[{x:-300,y:200,u:100,v:100},{x:300,y:200,u:700,v:100},{x:-300,y:-200,u:100,v:500},{x:300,y:-200,u:700,v:500}];
const profile={width:800,height:600,source:'Local verified fixture',attribution:'Test attribution',permission:'fixture only',anchors};
test('north-up uniform calibration rejects inverted, distorted and clustered anchors',()=>{
 const b=road.calibrate(profile);assert.deepEqual(b,{minX:-400,maxX:400,minY:-300,maxY:300});
 for(const change of [{anchors:anchors.map(a=>({...a,v:600-a.v}))},{anchors:anchors.map((a,i)=>i===1?{...a,u:715}:a)},{anchors:anchors.map(a=>({...a,x:a.x/20,y:a.y/20,u:400+a.x/20,v:300-a.y/20}))}])assert.equal(road.calibrate({...profile,...change}),null);
});
test('road capability requires both flags, explicit provenance, matching PNG and SHA; no configurable path',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'regal-road-'));
 try{
 const png=Buffer.alloc(64);Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(png);png.writeUInt32BE(800,16);png.writeUInt32BE(600,20);
 fs.writeFileSync(path.join(tmp,'authorized-map.png'),png);
 const sha256=crypto.createHash('sha256').update(png).digest('hex');
 const env={REGAL_DELIVERY_ROAD_LAYER_ENABLED:'1',REGAL_DELIVERY_EMBEDDED_MAP_ENABLED:'1',REGAL_DELIVERY_ROAD_LAYER_PROFILE:JSON.stringify({...profile,sha256})};
 const layer=road.options(env,tmp);assert.equal(layer?.sha256,sha256);assert.equal(layer?.attribution,profile.attribution);assert.equal(layer?.source,undefined);
 assert.equal(road.options({...env,REGAL_DELIVERY_EMBEDDED_MAP_ENABLED:'0'},tmp),null);
 assert.equal(road.options({...env,REGAL_DELIVERY_ROAD_LAYER_PROFILE:JSON.stringify({...profile,sha256,permission:''})},tmp),null);
 assert.equal(road.options({...env,REGAL_DELIVERY_ROAD_LAYER_PROFILE:JSON.stringify({...profile,sha256,path:'elsewhere.png'})},tmp),null);
 fs.appendFileSync(path.join(tmp,'authorized-map.png'),'changed');assert.equal(road.options(env,tmp),null);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('CEF accepts only north-up covered dimension zero metadata and projected corners',()=>{
 const layer={width:800,height:600,...road.calibrate(profile),attribution:'Test',sha256:'a'.repeat(64)};
 const points=[{id:'p',label:'Point',x:200,y:100,z:0,dimension:0}];
 assert.deepEqual(G.roadLayer(layer,points),layer);
 assert.equal(G.roadLayer(layer,[{...points[0],x:401}]),null);
 assert.equal(G.roadLayer(layer,[{...points[0],dimension:1}]),null);
 assert.equal(G.roadLayer({...layer,maxY:700},points),null);
 const v=G.fit(points,500,450),a=G.project(v,{x:layer.minX,y:layer.maxY}),b=G.project(v,{x:layer.maxX,y:layer.minY});
 assert.ok(Math.abs((b.x-a.x)/(b.y-a.y)-800/600)<1e-10);
});
