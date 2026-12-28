'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const make=require('../client_packages/regal/dealer-preview');
const point={x:0,y:0,z:30,dimension:0};
const scene={id:'premium',preview:{x:10,y:0,z:30,dimension:0,heading:90},camera:{x:10,y:12,z:33,dimension:0,fov:45},target:{x:10,y:0,z:31,dimension:0}};
function setup(){
 let now=100000,context={generation:'a'.repeat(32),dealerId:'premium',point,scene,models:['blista','futo']},rendering=0,loaded=false,fail=null,hash=1,seq=20,dimensions={min:{x:-1,y:-2,z:-.5},max:{x:1,y:2,z:1.2}};
 const calls=[],entities=new Map(),cams=new Map(),p={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},position:point,dimension:0,vehicle:null};
 const mp={players:{local:p},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},game:{
  joaat:m=>m==='blista'?101:m==='futo'?102:999,
  streaming:{isModelInCdimage:h=>[101,102].includes(h),isModelAVehicle:h=>[101,102].includes(h),requestModel(h){calls.push(['request',h]);if(fail==='request')throw Error('load');},hasModelLoaded(){return loaded;},setModelAsNoLongerNeeded(h){calls.push(['release',h]);if(fail==='release')throw Error('release');}},
  gameplay:{getModelDimensions(){return dimensions;}},
  vehicle:{create(...a){calls.push(['create',...a]);if(fail==='create')return 0;let id=++seq;entities.set(id,{hash:a[0],owned:true});hash=a[0];return id;},setDoorsLocked(id,v){calls.push(['lock',id,v]);if(fail==='lock')throw Error('lock');},delete(id){calls.push(['delete',id]);if(fail==='delete')throw Error('delete');entities.delete(id);}},
  entity:{doesExist:id=>entities.has(id),getModel:id=>entities.get(id)?.hash,doesBelongToThisScript:id=>entities.get(id)?.owned===true,freezePosition(id,v){calls.push(['freeze',id,v]);if(fail==='freeze')throw Error('freeze');},setCollision(id,...a){calls.push(['collision',id,...a]);},setHeading(id,h){calls.push(['heading',id,h]);}},
  cam:{isGameplayRendering:()=>rendering===0,getRendering:()=>rendering,renderScriptCams(on,...a){calls.push(['renderCamera',on,...a]);if(on&&fail==='renderCamera')throw Error('camera');rendering=on?[...cams.values()].find(c=>c.active)?.handle??0:0;}}
 },cameras:{new(...a){calls.push(['camera',...a]);if(fail==='camera')throw Error('camera');let id=++seq;const cam={handle:id,active:false,pointAtCoord(...x){calls.push(['pointAt',...x]);},setFov(v){calls.push(['fov',v]);},setActive(v){this.active=v;},destroy(){calls.push(['destroyCam',id]);if(fail==='destroyCamera')throw Error('destroy');cams.delete(id);if(rendering===id)rendering=0;}};cams.set(id,cam);return cam;}}};
 const preview=make(mp,{getContext:()=>context,now:()=>now});
 return {preview,mp,p,calls,entities,cams,advance:ms=>{now+=ms;preview.tick();},setContext:v=>context=v,context:()=>context,load:v=>loaded=v,fail:v=>fail=v,foreign:()=>rendering=999,rendering:()=>rendering,setDimensions:v=>dimensions=v};
}
const count=(f,what)=>f.calls.filter(a=>a[0]===what).length;
test('explicit approved model loads once, creates only local frozen noncolliding locked vehicle and owns camera',()=>{
 const f=setup(),s=f.preview;s.tick();assert.equal(count(f,'request'),0);assert.equal(s.select('unlisted'),false);
 assert.equal(s.select('blista'),true);assert.equal(s.select('blista'),false);assert.equal(count(f,'request'),1);assert.equal(count(f,'create'),0);
 f.load(true);f.advance(100);assert.equal(count(f,'create'),1);assert.deepEqual(f.calls.find(a=>a[0]==='create'),['create',101,10,0,30,90,false,false,false]);assert.equal(f.entities.size,1);assert.equal(count(f,'lock'),1);assert.equal(count(f,'freeze'),1);assert.equal(count(f,'collision'),1);assert.equal(count(f,'release'),1);
 assert.equal(f.cams.size,1);assert.deepEqual(f.calls.find(a=>a[0]==='pointAt'),['pointAt',10,0,31]);f.advance(100);assert.equal(count(f,'create'),1);
 s.stop();assert.equal(f.entities.size,0);assert.equal(f.cams.size,0);assert.equal(f.rendering(),0);assert.equal(count(f,'delete'),1);s.stop();assert.equal(count(f,'delete'),1);
});
test('late load, context loss, identity generation, point departure and timeout do not spawn or restart',()=>{
 for(const end of [f=>f.setContext(null),f=>f.setContext({...f.context(),generation:'b'.repeat(32)}),f=>{f.p.health=0;},f=>{f.p.position={...point,x:5};},f=>{f.p.dimension=1;},f=>f.preview.stop(),f=>f.advance(5100)]){
  const f=setup();assert.ok(f.preview.select('blista'));end(f);f.load(true);f.advance(200);assert.equal(count(f,'create'),0);assert.equal(count(f,'release'),1);assert.equal(count(f,'request'),1);
 }
});
test('selection switch releases old load, cleans active preview, ignores stale duplicate; no automatic retry after failure',()=>{
 const f=setup();assert.ok(f.preview.select('blista'));assert.ok(f.preview.select('futo'));f.load(true);f.advance(200);assert.equal(count(f,'create'),1);assert.equal(f.calls.find(a=>a[0]==='create')[1],102);assert.equal(count(f,'release'),2);
 assert.equal(f.preview.select('futo'),false);assert.ok(f.preview.select('blista'));f.advance(200);assert.equal(count(f,'delete'),1);assert.equal(f.entities.size,1);assert.equal(f.cams.size,1);
 f.preview.stop();const g=setup();g.fail('request');assert.equal(g.preview.select('blista'),false);g.fail(null);g.load(true);g.advance(1000);assert.equal(count(g,'create'),0);assert.equal(g.preview.select('blista'),false);
});
test('invalid or oversized model dimensions, insufficient clearance and native failures fall back without resources',()=>{
 for(const bad of [{min:{x:0,y:0,z:0},max:{x:20,y:20,z:20}},{min:{x:1,y:0,z:0},max:{x:-1,y:1,z:1}},{min:{x:0,y:0,z:0},max:{x:NaN,y:1,z:1}}]){
  const f=setup();f.setDimensions(bad);f.load(true);assert.ok(f.preview.select('blista'));f.advance(100);assert.equal(count(f,'create'),0);assert.equal(count(f,'release'),1);
 }
 for(const failure of ['create','freeze','lock','camera','renderCamera']){
  const f=setup();f.fail(failure);f.load(true);assert.ok(f.preview.select('blista'));f.advance(100);assert.equal(f.entities.size,0);assert.equal(f.cams.size,0);assert.equal(count(f,'release'),1);f.advance(200);assert.equal(count(f,'create'),1);
 }
});
test('foreign camera is never taken over or cleared; active model/context loss destroys only owned handles',()=>{
 const f=setup();f.foreign();assert.equal(f.preview.select('blista'),false);assert.equal(count(f,'request'),0);assert.equal(count(f,'renderCamera'),0);
 const g=setup();g.load(true);g.preview.select('blista');g.advance(100);g.foreign();g.advance(100);assert.equal(g.rendering(),999);assert.equal(g.cams.size,0);assert.equal(g.entities.size,0);assert.equal(g.calls.filter(a=>a[0]==='renderCamera'&&a[1]===false).length,0);
 const h=setup();h.load(true);h.preview.select('blista');h.advance(100);const id=[...h.entities.keys()][0];h.entities.set(id,{owned:false,hash:101});h.advance(100);assert.equal(count(h,'delete'),0);assert.ok(h.entities.has(id));assert.equal(h.cams.size,0);assert.equal(h.preview.status(),'blocked');assert.equal(h.preview.select('futo'),false);
});
test('failed cleanup blocks another creation and retries only bounded own entity deletion',()=>{
 const f=setup();f.load(true);f.preview.select('blista');f.advance(100);f.fail('delete');f.preview.stop();assert.equal(f.preview.select('futo'),false);f.advance(250);f.advance(250);f.advance(1000);assert.equal(count(f,'delete'),3);assert.equal(count(f,'create'),1);assert.equal(f.preview.status(),'blocked');
});

test('native zoom and model rotation are bounded, only live owned preview, no camera relocation',()=>{
 const f=setup(),s=f.preview;assert.equal(s.zoom(100),false);assert.equal(s.rotate(90),false);f.load(true);s.select('blista');f.advance(100);assert.equal(s.status(),'active');assert.equal(s.zoom(-1),false);assert.equal(s.zoom(101),false);assert.equal(s.rotate(360),false);assert.ok(s.zoom(100));assert.ok(s.zoom(0));assert.equal(f.calls.filter(a=>a[0]==='fov').length,2);const fovs=f.calls.filter(a=>a[0]==='fov').map(a=>a[1]);assert.ok(fovs[0]>=25&&fovs[0]<45&&fovs[1]===60);assert.ok(s.rotate(300));assert.deepEqual(f.calls.find(a=>a[0]==='heading'),['heading',[...f.entities.keys()][0],30]);assert.equal(count(f,'camera'),1);f.foreign();assert.equal(s.zoom(50),false);assert.equal(s.rotate(90),false);assert.equal(s.status(),'idle');assert.equal(f.rendering(),999);
});

test('native release/destroy failures are bounded and permit a new explicit generation only after cleanup',()=>{
 const f=setup();f.load(true);f.preview.select('blista');f.fail('release');f.advance(100);assert.equal(f.entities.size,0);assert.equal(f.preview.status(),'cleanup');assert.equal(f.preview.select('futo'),false);f.fail(null);f.advance(250);assert.equal(f.preview.status(),'idle');assert.ok(f.preview.select('futo'));f.advance(100);assert.equal(f.preview.status(),'active');f.fail('destroyCamera');f.preview.stop();assert.equal(f.preview.status(),'cleanup');assert.equal(f.entities.size,0);f.foreign();f.fail(null);f.advance(250);assert.equal(f.preview.status(),'idle');assert.equal(f.rendering(),999);
});
test('control snapshot reflects an actually active owned preview and its applied changes',()=>{
 const f=setup(),s=f.preview;assert.equal(s.controls(),null);f.load(true);s.select('blista');assert.equal(s.controls(),null);f.advance(200);
 const initial=s.controls();assert.equal(initial.model,'blista');assert.equal(initial.angle,0);assert.ok(initial.zoom>=0&&initial.zoom<=100);
 assert.ok(s.rotate(330));assert.ok(s.zoom(100));assert.deepEqual(s.controls(),{model:'blista',angle:330,zoom:100});f.foreign();f.advance(200);assert.equal(s.controls(),null);
});
test('method-only live native showroom preview and death retire exact owned resources',()=>{
 const f=setup();delete f.p.health;f.p.getHealth=()=>100;f.p.isDead=()=>false;f.load(true);
 assert.equal(f.preview.select('blista'),true);f.advance(100);assert.equal(f.preview.status(),'active');
 f.p.isDead=()=>true;f.advance(100);assert.equal(f.entities.size,0);assert.equal(f.cams.size,0);
 f.p.isDead=undefined;assert.equal(f.preview.select('futo'),false);
});

test('owned scripted camera is not destroyed before a failed gameplay restore can be retried',()=>{
 const f=setup(),s=f.preview;f.load(true);assert.ok(s.select('blista'));f.advance(100);
 const owned=f.rendering(),native=f.mp.game.cam,restore=native.renderScriptCams;
 let failures=1;
 native.renderScriptCams=function(on,...args){if(!on&&failures-- >0)throw Error('restore failed');return restore.call(this,on,...args);};
 s.stop();assert.equal(f.cams.size,1);assert.equal(f.rendering(),owned);assert.equal(s.status(),'cleanup');assert.equal(s.select('futo'),false);
 f.advance(250);assert.equal(f.rendering(),0);assert.equal(f.cams.size,0);assert.equal(s.status(),'idle');assert.ok(s.select('futo'));
});

test('restore gameplay while our handle is still the rendering camera, even if deactivation changes the reported handle',()=>{
 const f=setup(),s=f.preview;f.load(true);assert.ok(s.select('blista'));f.advance(100);
 const owned=f.cams.get(f.rendering()),native=f.mp.game.cam,originalSet=owned.setActive,originalRender=native.renderScriptCams;
 let deactivated=false,restored=false;
 owned.setActive=function(v){if(!v)deactivated=true;return originalSet.call(this,v);};
 native.getRendering=()=>deactivated?0:f.rendering();
 native.isGameplayRendering=()=>restored;
 native.renderScriptCams=function(on,...args){if(!on)restored=true;return originalRender.call(this,on,...args);};
 s.stop();assert.equal(restored,true);assert.equal(deactivated,true);assert.equal(f.cams.size,0);assert.equal(s.status(),'idle');
});

test('silent restore failure retains own camera and bounds retries, never disabling a later foreign camera',()=>{
 const f=setup(),s=f.preview;f.load(true);assert.ok(s.select('blista'));f.advance(100);
 const owned=f.rendering(),native=f.mp.game.cam,restore=native.renderScriptCams;
 let tries=0;
 native.renderScriptCams=function(on,...args){if(!on){tries++;return;}return restore.call(this,on,...args);};
 s.stop();assert.equal(f.rendering(),owned);assert.equal(f.cams.size,1);assert.equal(s.status(),'cleanup');
 f.advance(250);assert.equal(tries,2);
 f.foreign();f.advance(250);assert.equal(tries,2);assert.equal(f.rendering(),999);assert.equal(f.cams.size,0);

 const g=setup();g.load(true);assert.ok(g.preview.select('blista'));g.advance(100);
 let blocked=0;g.mp.game.cam.renderScriptCams=()=>{blocked++;};
 g.preview.stop();g.advance(250);g.advance(250);g.advance(1000);
 assert.equal(blocked,3);assert.equal(g.preview.status(),'blocked');assert.equal(g.cams.size,1);assert.equal(g.preview.select('futo'),false);
});
