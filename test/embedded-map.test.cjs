'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const geo=require('../client_packages/regal/map/geometry');
const points=[{id:'one',label:'Офис',x:-100,y:300,z:0,dimension:0},{id:'two',label:'Адрес',x:200,y:-200,z:10,dimension:0}];
test('map fits authoritative points with north up and the same metric scale in both axes',()=>{
 const valid=geo.validate(points);assert.deepEqual(valid,points);
 const v=geo.fit(valid,490,468),a=geo.project(v,points[0]),b=geo.project(v,points[1]);
 assert.ok(a.x<b.x&&a.y<b.y);assert.ok(a.x>0&&a.y>0&&b.x<490&&b.y<468);
 assert.ok(Math.abs((b.x-a.x)/300-(b.y-a.y)/500)<1e-10);
 const r=geo.unproject(v,a);assert.ok(Math.abs(r.x+100)<1e-8&&Math.abs(r.y-300)<1e-8);
});
test('map rejects invalid mixed dimensions, forged IDs and excessive points; supports overlapping actual coordinates',()=>{
 assert.equal(geo.validate([{...points[0],x:NaN}]),null);
 assert.equal(geo.validate([points[0],{...points[1],dimension:1}]),null);
 assert.equal(geo.validate([points[0],{...points[1],id:'one'}]),null);
 assert.equal(geo.validate([{...points[0],id:'<html>'}]),null);
 assert.equal(geo.validate(Array.from({length:7},(_,i)=>({...points[0],id:'p'+i}))),null);
 assert.equal(geo.validate([points[0],{...points[0],id:'two'}]).length,2);
});
test('zoom retains cursor world point, pan translates map, both bounded and reset deterministic',()=>{
 const v=geo.fit(points,490,468),cursor={x:200,y:240},world=geo.unproject(v,cursor),zoom=geo.zoom(v,2,cursor);
 const projected=geo.project(zoom,world);assert.ok(Math.abs(projected.x-cursor.x)<1e-8&&Math.abs(projected.y-cursor.y)<1e-8);
 const drag=geo.pan(zoom,30,20),q=geo.project(drag,world);assert.ok(Math.abs(q.x-projected.x-30)<1e-8&&Math.abs(q.y-projected.y-20)<1e-8);
 const limit=geo.zoom(v,1e9,cursor);assert.equal(limit.scale,v.maxScale);
 const outside=geo.pan(v,1e12,-1e12);assert.equal(outside.cx,v.bounds.minX);assert.equal(outside.cy,v.bounds.minY);
 assert.deepEqual(geo.fit(points,490,468),v);
});
