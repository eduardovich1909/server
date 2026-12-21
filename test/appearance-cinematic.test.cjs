'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=name=>fs.readFileSync(require.resolve('../client_packages/regal/appearance/'+name),'utf8');
test('cinematic layout dedicates screen center to the game and has no stock form controls',()=>{
 const html=read('index.html'); assert.match(html,/id="scene"/);assert.match(html,/id="tools"/);assert.match(html,/id="controls"/);assert.match(html,/id="finish"/);assert.doesNotMatch(html,/<select|type="(?:range|checkbox)"/i);
});
test('camera switches aim between native head/body and rejects other areas',()=>{
 const factory=require('../client_packages/regal/atelier-camera'),tr=[];
 const cam={handle:1,setCoord:(...v)=>tr.push(v),pointAtCoord:(...v)=>tr.push(v),setActive(){},destroy(){}};
 const p={position:{x:1,y:2,z:5},getHeading:()=>0,getBoneCoords:id=>({x:1,y:2,z:id===31086?5.8:5.35})};
 const mp={players:{local:p},cameras:{new:()=>cam},Vector3:function(){},game:{cam:{isGameplayRendering:()=>true,getRendering:()=>1,renderScriptCams(){}}}};
 const c=factory(mp);assert.equal(c.start(),true);assert.equal(c.move(40,70,'head'),true);assert.equal(tr.at(-1)[2],5.8);
 assert.equal(c.move(40,30,'body'),true);assert.equal(tr.at(-1)[2],5.35);assert.equal(c.move(40,40,'bogus'),false);
});
