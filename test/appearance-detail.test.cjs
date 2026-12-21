'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validate,apply}=require('../packages/rp/appearance/catalog');
const advanced={father:13,mother:34,shape:76,skin:12,features:Array.from({length:20},(_,i)=>i*5-50)};
const style={face:'01',hair:'03',tone:'03',kit:'01',advanced};
test('explicit parents and 20 facial values survive strict validation and native application',()=>{
 assert.deepEqual(validate(style),style);
 for(const bad of [{father:21},{mother:0},{skin:-1},{shape:102},{features:Array(20).fill(101)},{features:Array(19).fill(0)},{features:Array(20).fill('1')},{other:0}])assert.throws(()=>validate({...style,advanced:{...advanced,...bad}}));
 const calls=[],p={setHeadBlend:(...v)=>calls.push(['blend',...v]),setFaceFeature:(...v)=>calls.push(['feature',...v]),setClothes(){},setHairColor(){}};
 apply(p,style);assert.ok(calls.some(v=>JSON.stringify(v)===JSON.stringify(['blend',13,34,0,13,34,0,.76,.12,0])));
 assert.deepEqual(calls.filter(v=>v[0]==='feature'),advanced.features.map((v,i)=>['feature',i,v/100]));
 calls.length=0;apply(p,{face:'01',hair:'03',tone:'03',kit:'01'});
 assert.deepEqual(calls.filter(v=>v[0]==='feature'),Array.from({length:20},(_,i)=>['feature',i,0]));
});
test('camera refuses another script camera and releases only its own',()=>{
 const make=require('../client_packages/regal/atelier-camera'); const trail=[];
 let gameplay=false,mine=true;const c={handle:97,setActive(x){trail.push(['active',x])},setCoord(...v){trail.push(['pos',...v])},pointAtCoord(...v){trail.push(['look',...v])},destroy(){trail.push(['destroy'])}};
 const mp={players:{local:{position:{x:1,y:2,z:3},getHeading:()=>10}},game:{cam:{isGameplayRendering:()=>gameplay,getRendering:()=>mine?97:100,renderScriptCams:v=>trail.push(['render',v])}},cameras:{new:()=>c},Vector3:function(x,y,z){Object.assign(this,{x,y,z})}};
 const orbit=make(mp);assert.equal(orbit.start(),false);
 gameplay=true;assert.equal(orbit.start(),true);assert.equal(orbit.move(90,65),true);assert.equal(orbit.move(361,20),false);
 mine=false;orbit.stop();assert.deepEqual(trail.at(-1),['destroy']);assert.ok(!trail.some(x=>x[0]==='render'&&!x[1]));
 mine=true;assert.equal(orbit.start(),true);orbit.stop();assert.ok(trail.some(x=>x[0]==='render'&&!x[1]));
});
test('live preview operates on one local ped; unsupported camera skips creation and cleanup destroys only clone',()=>{
 const make=require('../client_packages/regal/atelier-preview'), seen=[], flags=[];
 const ped={handle:63,destroy(){seen.push('destroy')},freezePosition(){}};
 const p={handle:14,position:{x:1,y:2,z:3},getHeading:()=>10,dimension:0};
 const mp={players:{local:p},peds:{new:()=>ped},game:{joaat:()=>1,ped:Object.fromEntries(['setHeadBlendData','setFaceFeature','setComponentVariation','setHairColor'].map(k=>[k,(h)=>seen.push(h)]))},Vector3:class {}};
 let active=false;const camera={start:()=>active,aim(t){assert.equal(t,ped);},stop(){}};
 const preview=make(mp,camera,(...v)=>flags.push(v));const render=require('../packages/rp/appearance/catalog').renderCatalog();
 preview.start(render,style);assert.equal(seen.length,0);
 active=true;preview.start(render,style);assert.ok(seen.length>20);assert.ok(seen.every(h=>h===63));assert.deepEqual(flags.at(-1),[true,true]);
 preview.stop();assert.equal(seen.at(-1),'destroy');const count=seen.length;preview.streamed(ped);assert.equal(seen.length,count);
});
