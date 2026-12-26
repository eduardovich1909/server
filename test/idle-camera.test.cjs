'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const guard=require('../client_packages/regal/idle-camera');
test('idle timer reset is bounded and only allowed in real gameplay or confirmed native idle, never a foreign scripted camera',()=>{
 let t=1000,active=false,gameplay=true,idle=false,calls=0;
 const cam={isGameplayRendering:()=>gameplay,isCinematicIdleRendering:()=>idle,invalidateIdle:()=>calls++,renderScriptCams(){assert.fail('never disable a script camera');},setFollowPedCamViewMode(){assert.fail('never force a manual view mode');}};
 const pulse=guard({game:{cam}},{active:()=>active,now:()=>t});assert.equal(pulse(),false);active=true;assert.equal(pulse(),true);assert.equal(pulse(),false);assert.equal(calls,1);
 t+=1000;gameplay=false;assert.equal(pulse(),false);assert.equal(calls,1);
 t+=1000;idle=true;assert.equal(pulse(),true);assert.equal(calls,2);
 t+=1000;active=false;assert.equal(pulse(),false);assert.equal(calls,2);
 assert.equal(guard({game:{cam:{}}},{active:()=>true,now:()=>t})(),false);
});
test('creation camera can acquire gameplay only after documented native idle reset, never reset foreign script camera',()=>{
 const make=require('../client_packages/regal/atelier-camera');let gameplay=false,idle=true,invalidations=0,rendering=0;
 const camera={handle:7,setCoord(){},pointAtCoord(){},setActive(){},destroy(){}};
 const mp={players:{local:{position:{x:1,y:2,z:3},getHeading:()=>0}},Vector3:class{},cameras:{new:()=>camera},game:{cam:{isGameplayRendering:()=>gameplay,isCinematicIdleRendering:()=>idle,invalidateIdle(){invalidations++;gameplay=true;idle=false;},getRendering:()=>rendering,renderScriptCams(v){rendering=v?7:0;}}}};
 const c=make(mp);assert.equal(c.start(),true);assert.equal(invalidations,1);c.stop();assert.equal(rendering,0);
 gameplay=false;idle=false;assert.equal(c.start(),false);assert.equal(c.failureReason(),'camera-busy');assert.equal(invalidations,1);
});
