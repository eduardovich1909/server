'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBackpackVisual}=require('../packages/rp/inventory/backpack-visual');
test('real item prop mode projects only durable equipped state, never changes clothing',()=>{
 const p={model:1,getClothes(){assert.fail('prop mode must not read clothing server-side');},setClothes(){assert.fail('prop mode must not write clothing');}},sent=[];
 const a=createBackpackVisual({mode:'prop',getContext:()=>({owner:'fixture',characterId:'4'}),read:async()=>null,modelHash:123,publish:(player,id,show,reason)=>sent.push([player,id,show,reason])});
 a.observe(p,'4',{version:'1',equipped:true});a.observe(p,'4',{version:'2',equipped:false});
 assert.deepEqual(sent,[[p,'4',true,'prop-equipped'],[p,'4',false,'stowed']]);
});
function fixture(){
 let time=1000,slot=0,nextId=0,local,modelValid=true;const objects=new Map(),history=[],logs=[];
 local={handle:42,model:123,position:{x:1,y:2,z:3},dimension:0,getHealth:()=>100,isDead:()=>false,getDrawableVariation:()=>slot,getBoneIndex:id=>{assert.equal(id,24818);return 38;}};
 const mp={players:{local},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},game:{joaat:name=>name==='prop_michael_backpack'?1585260068:123,streaming:{isModelValid:()=>modelValid,isModelInCdimage:()=>modelValid}},
  objects:{exists:o=>objects.get(o.id)===o,at:id=>objects.get(id),new(model,pos,opt){
   assert.equal(model,1585260068);assert.equal(opt.alpha,0);assert.equal(opt.dimension,local.dimension);
   const id=++nextId,o={id,handle:0,alpha:0,attachedTo:null,setAlpha(v){this.alpha=v;history.push(['alpha',id,v]);},
    setCollision(a,b){assert.equal(a,false);assert.equal(b,false);history.push(['collision',id]);},
    attachTo(handle,bone,...args){assert.equal(this.handle>0,true);assert.equal(handle,local.handle);assert.equal(bone,38);assert.equal(args[8],false);this.attachedTo=handle;history.push(['attach',id]);},
    isAttachedTo:h=>o.attachedTo===h,destroy(){objects.delete(id);history.push(['destroy',id]);}};
   objects.set(id,o);history.push(['new',id]);return o;
  }}};
 const actor=()=>({p:local,model:local.model,handle:local.handle});
 const make=()=>{const {createBackpackProp}=require('../client_packages/regal/backpack-prop-client');return createBackpackProp(mp,{now:()=>time,actor,report:v=>logs.push(v)});};
 return {mp,local,objects,history,logs,make,advance:n=>time+=n,slot:v=>slot=v,invalid:()=>modelValid=false};
}
test('real GTA backpack asset verified, hidden until delayed native attachment, then exposed and cleaned precisely',()=>{
 const f=fixture(),v=f.make();v.authorize(true);assert.equal(f.objects.size,1);
 const o=[...f.objects.values()][0];assert.equal(o.alpha,0);o.handle=330;
 f.advance(100);v.pulse();assert.equal(o.alpha,0);f.advance(75);v.pulse();assert.equal(o.alpha,255);assert.equal(o.attachedTo,42);
 v.authorize(true);v.pulse();assert.equal(f.objects.size,1);
 v.authorize(false);assert.equal(f.objects.size,0);
 assert.ok(f.logs.includes('prop-attached'));assert.deepEqual(f.history.filter(x=>x[0]==='new').length,1);
});
test('unavailable model or occupied clothing never creates a duplicate prop; handle change destroys owned object',()=>{
 const bad=fixture();bad.invalid();const a=bad.make();a.authorize(true);assert.equal(bad.objects.size,0);
 const worn=fixture();worn.slot(32);const b=worn.make();b.authorize(true);assert.equal(worn.objects.size,0);
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;f.local.handle++;
 f.advance(200);v.pulse();assert.equal(f.objects.size,0);assert.equal(f.history.filter(x=>x[0]==='new').length,1);
});
