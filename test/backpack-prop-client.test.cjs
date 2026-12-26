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
 f.advance(100);v.pulse();assert.equal(o.alpha,0);f.advance(225);v.pulse();assert.equal(o.alpha,255);assert.equal(o.attachedTo,42);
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

test('native attach is a request, waits for asynchronous exact readback before revealing the same object',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 let calls=0;o.attachTo=()=>{calls++;}; // Native wrapper returned, but engine has not processed attachment yet.
 v.pulse();f.advance(225);v.pulse();
 assert.equal(calls,1);assert.equal(f.objects.size,1);assert.equal(o.alpha,0);
 assert.ok(f.logs.includes('prop-attach-requested'));
 o.attachedTo=f.local.handle;f.advance(100);v.pulse();
 assert.equal(o.alpha,255);assert.equal(f.objects.size,1);assert.equal(calls,1);
 assert.ok(f.logs.includes('prop-attached'));v.authorize(false);assert.equal(f.objects.size,0);
});

test('one verified direct native fallback recovers wrapper attach failure without changing any other entity',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 let wrapper=0,direct=0;o.attachTo=()=>{wrapper++;throw Error('private fixture exception');};
 o.isAttachedTo=()=>false;
 f.mp.game.entity={isAttachedToEntity:(h,p)=>{assert.equal(h,o.handle);assert.equal(p,f.local.handle);return o.attachedTo===p;},
  getAttachedTo:h=>{assert.equal(h,o.handle);return o.attachedTo??0;},
  attachToEntity:(h,p,bone,...args)=>{assert.equal(h,o.handle);assert.equal(p,f.local.handle);assert.equal(bone,38);assert.equal(args[8],false);direct++;o.attachedTo=p;}};
 v.pulse();f.advance(225);v.pulse();assert.equal(wrapper,1);assert.equal(o.alpha,0);
 f.advance(500);v.pulse();assert.equal(direct,1);assert.equal(o.alpha,255);
 assert.ok(f.logs.includes('prop-attach-exception'));assert.ok(f.logs.includes('prop-attach-native'));assert.ok(f.logs.includes('prop-attached'));
 assert.equal(f.logs.join(' ').includes('private fixture exception'),false);
 v.authorize(true);assert.equal(direct,1);v.authorize(false);assert.equal(f.objects.size,0);
});

test('failed attachment readback remains hidden and expires without repeated requests or foreign replacement',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 let count=0;o.attachTo=()=>{count++;};o.isAttachedTo=()=>false;
 v.pulse();f.advance(225);v.pulse();assert.equal(o.alpha,0);assert.equal(count,1);
 f.advance(500);v.pulse();assert.equal(o.alpha,0);assert.equal(f.objects.size,1);
 f.advance(1600);v.pulse();assert.equal(f.objects.size,0);assert.equal(count,1);
 assert.ok(f.logs.includes('prop-attach-readback-timeout'));
 v.pulse();assert.equal(f.objects.size,0);
});

test('object is never revealed or attached again after actor replacement during pending native readback',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 o.attachTo=()=>{};v.pulse();f.advance(225);v.pulse();assert.equal(f.objects.size,1);
 f.local.handle++;f.advance(100);v.pulse();assert.equal(f.objects.size,0);assert.equal(o.alpha,0);
});

test('conflicting exact native attachment evidence stays hidden and cannot authorize fallback',()=>{
 for(const contradiction of ['parent-positive','boolean-positive']){
  const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
  let native=0,settled=false;o.attachTo=()=>{};o.isAttachedTo=()=>false;
  f.mp.game.entity={isAttachedToEntity:()=>settled||contradiction==='boolean-positive',
   getAttachedTo:()=>settled||contradiction==='parent-positive'?f.local.handle:0,
   attachToEntity:()=>{native++;}};
  v.pulse();f.advance(225);v.pulse();f.advance(500);v.pulse();
  assert.equal(native,0);assert.equal(o.alpha,0);assert.equal(f.objects.size,1);
  assert.ok(f.logs.includes('prop-readback-conflict'));
  settled=true;f.advance(100);v.pulse();assert.equal(o.alpha,255);v.authorize(false);
 }
});

test('native readback becoming positive between fallback preparation and call prevents duplicate attachment',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 let direct=0,collision=0;o.attachTo=()=>{};
 o.setCollision=()=>{if(++collision===2)o.attachedTo=f.local.handle;};
 f.mp.game.entity={isAttachedToEntity:()=>o.attachedTo===f.local.handle,getAttachedTo:()=>o.attachedTo??0,
   attachToEntity:()=>{direct++;}};
 v.pulse();f.advance(225);v.pulse();assert.equal(o.alpha,0);
 f.advance(500);v.pulse();assert.equal(direct,0);assert.equal(o.alpha,255);v.authorize(false);
});

test('reveal must recheck the same actor and exact positive native attachment before logging success',()=>{
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 const set=o.setAlpha.bind(o);o.setAlpha=n=>{set(n);if(n===255)f.local.handle++;};
 v.pulse();f.advance(225);v.pulse();assert.equal(o.alpha,0);assert.equal(f.objects.size,0);
 assert.equal(f.logs.includes('prop-attached'),false);
});

test('negative target-only readback without parent evidence cannot authorize a native attachment fallback',()=>{
 for(const parentGetter of [undefined,()=>{throw Error('parent native unavailable');}]){
  const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
  let directWrites=0;o.attachTo=()=>{};o.isAttachedTo=()=>false;
  f.mp.game.entity={isAttachedToEntity:()=>false,getAttachedTo:parentGetter,attachToEntity:()=>{directWrites++;}};
  v.pulse();f.advance(225);v.pulse();f.advance(500);v.pulse();
  assert.equal(directWrites,0);assert.equal(o.alpha,0);assert.equal(f.objects.size,1);
  f.advance(1600);v.pulse();assert.equal(f.objects.size,0);assert.equal(directWrites,0);
  assert.ok(f.logs.includes('prop-attach-readback-timeout'));
 }
});

function attachedFixture(){
 const f=fixture(),v=f.make();v.authorize(true);const o=[...f.objects.values()][0];o.handle=330;
 v.pulse();f.advance(225);v.pulse();assert.equal(o.alpha,255);return {f,v,o};
}
test('stow quarantines contradiction when exists false but original pool ID still names the attached object',()=>{
 const {f,v,o}=attachedFixture(),exists=f.mp.objects.exists;
 f.mp.objects.exists=()=>false;
 v.authorize(false);
 assert.equal(v.isIdle(),false);
 assert.equal(o.alpha,255);assert.equal(f.objects.size,1);
 v.authorize(true);assert.equal(f.history.filter(x=>x[0]==='new').length,1);
 v.authorize(false);
 f.mp.objects.exists=exists;f.advance(250);v.pulse();
 assert.equal(v.isIdle(),true);assert.equal(f.objects.size,0);assert.equal(o.alpha,0);
});
test('contradictory object ownership cannot destroy a recycled ID and releases only on confirmed absence',()=>{
 const {f,v,o}=attachedFixture(),exists=f.mp.objects.exists,id=o.id;
 const foreign={id,handle:999,setAlpha(){assert.fail('foreign hide');},destroy(){assert.fail('foreign destroy');}};
 f.objects.set(id,foreign);f.mp.objects.exists=()=>true;
 v.authorize(false);assert.equal(v.isIdle(),false);
 f.advance(250);v.pulse();assert.equal(v.isIdle(),false);
 f.mp.objects.exists=exists;f.advance(250);v.pulse();assert.equal(v.isIdle(),true);
 assert.equal(f.objects.get(id),foreign);assert.equal(f.history.filter(x=>x[0]==='destroy').length,0);
});
test('owned prop rekey or changed known handle is quarantined until exact original ownership returns',()=>{
 for(const field of ['id','handle']){
  const {f,v,o}=attachedFixture(),original=o[field],id=o.id;
  o[field]=999;v.authorize(false);
  assert.equal(v.isIdle(),false);assert.equal(f.objects.get(id),o);
  assert.equal(o.alpha,255);assert.equal(f.history.filter(x=>x[0]==='destroy').length,0);
  o[field]=original;f.advance(250);v.pulse();
  assert.equal(v.isIdle(),true);assert.equal(f.objects.size,0);
 }
});
test('cleanup rechecks original pool and handle after hide before any destroy',()=>{
 const {f,v,o}=attachedFixture(),id=o.id,realAlpha=o.setAlpha.bind(o);
 const foreign={id,handle:999,alpha:255};
 o.setAlpha=n=>{realAlpha(n);f.objects.set(id,foreign);};
 v.authorize(false);
 assert.equal(f.objects.get(id),foreign);assert.equal(f.history.filter(x=>x[0]==='destroy').length,0);
 assert.equal(v.isIdle(),true); // Both independent pool observations confirm absence.
});

test('uncertain cleanup native writes are throttled while a proven absent object can retire immediately',()=>{
 const {f,v,o}=attachedFixture(),destroy=o.destroy.bind(o);
 let attempts=0;o.destroy=()=>{attempts++;};
 v.authorize(false);assert.equal(attempts,1);assert.equal(v.isIdle(),false);
 for(let i=0;i<10;i++){v.authorize(false);v.pulse();}
 f.advance(249);v.pulse();assert.equal(attempts,1);
 f.advance(1);v.pulse();assert.equal(attempts,2);
 destroy();v.pulse();assert.equal(v.isIdle(),true);assert.equal(attempts,2);
});

test('cleanup quarantines a changed known native handle observed immediately after hide',()=>{
 const {f,v,o}=attachedFixture(),handle=o.handle,realAlpha=o.setAlpha.bind(o);
 o.setAlpha=n=>{realAlpha(n);o.handle=999;};
 v.authorize(false);assert.equal(v.isIdle(),false);
 assert.equal(f.history.filter(x=>x[0]==='destroy').length,0);
 o.handle=handle;o.setAlpha=realAlpha;f.advance(250);v.pulse();
 assert.equal(v.isIdle(),true);assert.equal(f.objects.size,0);
});
