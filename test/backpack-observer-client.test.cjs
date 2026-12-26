'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBackpackObserverClient}=require('../client_packages/regal/backpack-observer-client');
const {KEY}=require('../packages/rp/inventory/backpack-observers');
const frame=(heartbeat,generation='a'.repeat(32))=>JSON.stringify({version:1,generation,heartbeat,ttlMs:10000});
function fixture(){
 let now=1000,selection={},next=0,created=0;
 const pMap=new Map(),stream=new Set(),objects=new Map(),events=new Map(),handlers=new Map();
 function player(id){
  const p={id,type:'player',handle:100+id,model:123,dimension:0,position:{x:1,y:2,z:3},health:100,slot:0,raw:'',
   getHealth(){return this.health;},isDead(){return this.health<=0;},getDrawableVariation(){return this.slot;},
   getBoneIndex:id=>{assert.equal(id,24818);return 38;},getVariable:k=>{assert.equal(k,KEY);return p.raw;}};
  pMap.set(id,p);return p;
 }
 const local=player(1),remote=player(2);stream.add(local);stream.add(remote);
 const mp={players:{local,exists:p=>pMap.get(p.id)===p,at:id=>pMap.get(id),forEachInStreamRange:f=>{for(const p of stream)f(p);}},
  events:{add:(n,f)=>events.set(n,f),addDataHandler:(n,f)=>handlers.set(n,f),callRemote:()=>assert.fail('no network command')},
  Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},
  game:{joaat:name=>name==='prop_michael_backpack'?1585260068:123,streaming:{isModelValid:()=>true,isModelInCdimage:()=>true}},
  objects:{exists:o=>objects.get(o.id)===o,at:id=>objects.get(id),new(model,pos,opt){
    assert.equal(model,1585260068);assert.equal(opt.alpha,0);created++;
    const id=++next,o={id,handle:id+300,alpha:0,parent:null,setCollision(a,b){assert.equal(a,false);assert.equal(b,false);},
    setAlpha(v){this.alpha=v;},attachTo(handle,bone){assert.notEqual(handle,local.handle);assert.equal(bone,38);this.parent=handle;},
    isAttachedTo(h){return this.parent===h;},destroy(){objects.delete(id);}};
    objects.set(id,o);return o;
  }}};
 const core=createBackpackObserverClient(mp,{getSelection:()=>selection,now:()=>now,limit:2});
 const data=(p,raw)=>{p.raw=raw;core.dataChanged(p);};
 return {core,mp,local,remote,objects,stream,pMap,player,events,handlers,data,created:()=>created,
  advance:n=>{now+=n;core.pulse();},selection:v=>selection=v,getSelection:()=>selection,now:()=>now};
}
test('first observation is only baseline, newer heartbeat creates exactly one hidden remote prop; local actor never receives duplicate',()=>{
 const f=fixture();f.data(f.local,frame(1));f.data(f.local,frame(2));
 f.data(f.remote,frame(1));f.advance(1000);assert.equal(f.objects.size,0);
 f.data(f.remote,frame(1));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(2));assert.equal(f.objects.size,1);
 const prop=[...f.objects.values()][0];assert.equal(prop.alpha,0);
 f.advance(225);assert.equal(prop.alpha,255);assert.equal(prop.parent,f.remote.handle);
 f.data(f.remote,frame(3));f.advance(250);assert.equal(f.objects.size,1);assert.equal(f.created(),1);
 f.data(f.remote,'');assert.equal(f.objects.size,0);
});
test('stream-out/reentry, late join and expiry require a fresh advancing heartbeat, never stale metadata',()=>{
 const f=fixture();f.data(f.remote,frame(50));f.advance(10000);assert.equal(f.created(),0);
 f.data(f.remote,frame(50));assert.equal(f.created(),0);
 f.data(f.remote,frame(51));assert.equal(f.created(),0);
 f.data(f.remote,frame(52));assert.equal(f.created(),1);
 f.core.streamOut(f.remote);assert.equal(f.objects.size,0);
 f.data(f.remote,frame(53));assert.equal(f.created(),1);
 f.core.streamIn(f.remote);assert.equal(f.created(),1);
 f.data(f.remote,frame(53));assert.equal(f.created(),1);
 f.data(f.remote,frame(54));assert.equal(f.created(),2);
 f.advance(10000);assert.equal(f.objects.size,0);
 f.data(f.remote,frame(54));assert.equal(f.created(),2);
 f.data(f.remote,frame(55));assert.equal(f.created(),2);
 f.data(f.remote,frame(56));assert.equal(f.created(),3);
});
test('observer selection, actual stream membership, exact remote pool and live native proof fail closed',()=>{
 for(const lose of [
  f=>f.selection(null),f=>f.remote.dimension=1,f=>f.stream.delete(f.remote),
  f=>f.remote.health=0,f=>f.remote.model=321,f=>f.remote.slot=5,
  f=>f.remote.handle=0,f=>f.pMap.set(f.remote.id,{...f.remote}),f=>delete f.remote.getHealth
 ]){
  const f=fixture();f.data(f.remote,frame(1));lose(f);f.data(f.remote,frame(2));f.advance(225);assert.equal(f.objects.size,0);
 }
 const f=fixture();f.data(f.remote,frame(1));f.data(f.remote,frame(2));f.advance(225);
 assert.equal(f.objects.size,1);f.selection({});f.advance(100);assert.equal(f.objects.size,0);
 f.data(f.remote,frame(2));assert.equal(f.objects.size,0);
});
test('revoked generation and lower/invalid heartbeat never revive; native handle/model change requires fresh baseline',()=>{
 const f=fixture();f.data(f.remote,frame(1));f.data(f.remote,frame(2));f.advance(225);
 f.data(f.remote,frame(1));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(3));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(4));assert.equal(f.objects.size,1);
 f.data(f.remote,frame(1,'b'.repeat(32)));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(8));f.data(f.remote,frame(9));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(2,'b'.repeat(32)));assert.equal(f.objects.size,1);
 f.remote.handle++;f.advance(225);assert.equal(f.objects.size,0);
 f.data(f.remote,frame(2,'b'.repeat(32)));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(3,'b'.repeat(32)));assert.equal(f.objects.size,1);
 f.data(f.remote,JSON.stringify({version:1,generation:'b'.repeat(32),heartbeat:4,ttlMs:10000,owner:'private'}));assert.equal(f.objects.size,0);
});
test('uncertain cleanup quarantines own object; no new controller or duplicate until exact cleanup',()=>{
 const f=fixture();f.data(f.remote,frame(1));f.data(f.remote,frame(2));f.advance(225);
 const o=[...f.objects.values()][0],destroy=o.destroy.bind(o);o.destroy=()=>{};
 f.core.streamOut(f.remote);assert.equal(o.alpha,0);assert.equal(f.objects.size,1);
 f.core.streamIn(f.remote);f.data(f.remote,frame(3));f.data(f.remote,frame(4));assert.equal(f.created(),1);
 destroy();f.advance(100);assert.equal(f.created(),1);
 f.data(f.remote,frame(5));assert.equal(f.created(),2);
 f.data(f.remote,frame(6));assert.equal(f.created(),2);
});

test('explicit event adapter blocks an old selected generation after auth open, never registers remote actions',()=>{
 const f=fixture(),{install}=require('../client_packages/regal/backpack-observer-client');let pulse;
 install(f.mp,{getSelection:f.getSelection,now:f.now,schedule:(fn,ms)=>{assert.equal(ms,100);pulse=fn;}});
 const changed=f.handlers.get(KEY);
 f.remote.raw=frame(1);changed(f.remote,'untrusted payload');assert.equal(f.objects.size,0);
 f.remote.raw=frame(2);changed(f.remote);assert.equal(f.objects.size,1);
 f.events.get('regal:auth:open')();assert.equal(f.objects.size,0);
 f.remote.raw=frame(3);changed(f.remote);f.remote.raw=frame(4);changed(f.remote);pulse();assert.equal(f.objects.size,0);
 f.selection({});pulse();assert.equal(f.objects.size,0);
 f.remote.raw=frame(5);changed(f.remote);assert.equal(f.objects.size,1);
 f.events.get('entityStreamOut')(f.remote);assert.equal(f.objects.size,0);
});
test('capacity includes pending owned objects; local actor default attachment authorization stays unchanged',()=>{
 const f=fixture(),q=f.player(3),r=f.player(4);f.stream.add(q);f.stream.add(r);
 f.data(f.remote,frame(1));f.data(f.remote,frame(2));f.data(q,frame(1));f.data(q,frame(2));
 assert.equal(f.objects.size,2);f.data(r,frame(1));f.data(r,frame(2));assert.equal(f.objects.size,2);
 f.core.streamOut(f.remote);assert.equal(f.objects.size,1);
 f.data(r,frame(3));assert.equal(f.objects.size,1);f.data(r,frame(4));assert.equal(f.objects.size,2);
 const {createBackpackProp}=require('../client_packages/regal/backpack-prop-client');
 const direct=createBackpackProp(f.mp,{now:f.now,actor:()=>({p:r,handle:r.handle,model:r.model})});
 direct.authorize(true);assert.equal(f.created(),3);
});
test('explicit host cannot install a second observer or leave active handlers after scheduler failure',()=>{
 const {install}=require('../client_packages/regal/backpack-observer-client');
 const f=fixture();let scheduled=0;
 const options={getSelection:f.getSelection,now:f.now,schedule:()=>{scheduled++;}};
 install(f.mp,options);assert.throws(()=>install(f.mp,options));assert.equal(scheduled,1);
 const g=fixture();
 assert.throws(()=>install(g.mp,{getSelection:g.getSelection,now:g.now,schedule:()=>{throw Error('fixture failure');}}));
 const changed=g.handlers.get(KEY);g.remote.raw=frame(1);changed(g.remote);g.remote.raw=frame(2);changed(g.remote);
 assert.equal(g.objects.size,0);
});
test('recycled native wrapper with different ID requires a new server generation',()=>{
 const f=fixture();f.data(f.remote,frame(1));f.data(f.remote,frame(2));f.advance(225);assert.equal(f.objects.size,1);
 f.pMap.delete(f.remote.id);f.remote.id=9;f.pMap.set(9,f.remote);f.advance(100);
 assert.equal(f.objects.size,0);
 f.data(f.remote,frame(3));f.data(f.remote,frame(4));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(1,'b'.repeat(32)));assert.equal(f.objects.size,0);
 f.data(f.remote,frame(2,'b'.repeat(32)));assert.equal(f.objects.size,1);
});
const generation=n=>n.toString(16).padStart(32,'0');
test('old generation cannot resurrect after more than eight rotations or after observer scope reset',()=>{
 const f=fixture();
 for(let n=1;n<=11;n++){
  f.data(f.remote,frame(1,generation(n)));f.data(f.remote,frame(2,generation(n)));
  assert.equal(f.created(),n);
 }
 f.data(f.remote,frame(50,generation(1)));f.data(f.remote,frame(51,generation(1)));
 assert.equal(f.created(),11);assert.equal(f.objects.size,0);
 f.core.streamOut(f.remote);f.core.streamIn(f.remote);f.selection({});f.advance(100);
 f.data(f.remote,frame(52,generation(1)));f.data(f.remote,frame(53,generation(1)));
 assert.equal(f.created(),11);assert.equal(f.objects.size,0);
});
test('generation history saturation permanently quarantines the exact remote wrapper without eviction',()=>{
 const f=fixture();
 for(let n=1;n<=32;n++){
  f.data(f.remote,frame(1,generation(n)));f.data(f.remote,frame(2,generation(n)));
  assert.equal(f.created(),n);
 }
 f.data(f.remote,frame(1,generation(33)));f.data(f.remote,frame(2,generation(33)));
 assert.equal(f.created(),32);assert.equal(f.objects.size,0);
 for(const n of [1,32,33,34]){
  f.data(f.remote,frame(100,generation(n)));f.data(f.remote,frame(101,generation(n)));
 }
 f.core.streamOut(f.remote);f.core.streamIn(f.remote);f.selection({});f.advance(100);
 f.data(f.remote,frame(102,generation(35)));f.data(f.remote,frame(103,generation(35)));
 assert.equal(f.created(),32);assert.equal(f.objects.size,0);
 // A reused wrapper with a new numeric ID is not independent actor proof.
 f.pMap.delete(f.remote.id);f.remote.id=9;f.pMap.set(9,f.remote);f.advance(100);
 f.data(f.remote,frame(1,generation(36)));f.data(f.remote,frame(2,generation(36)));
 assert.equal(f.created(),32);assert.equal(f.objects.size,0);
 // Exact new native object, still requiring two fresh observations.
 f.stream.delete(f.remote);const newActor=f.player(9);f.stream.add(newActor);f.core.streamIn(newActor);
 f.data(newActor,frame(1,generation(37)));assert.equal(f.created(),32);
 f.data(newActor,frame(2,generation(37)));assert.equal(f.created(),33);
});
test('repeated explicit clear never evicts distinct generation tombstones',()=>{
 const f=fixture();
 for(let n=1;n<=11;n++){
  f.data(f.remote,frame(1,generation(n)));f.data(f.remote,frame(2,generation(n)));
  f.data(f.remote,'');for(let k=0;k<4;k++)f.advance(100);
 }
 f.data(f.remote,frame(100,generation(1)));f.data(f.remote,frame(101,generation(1)));
 assert.equal(f.created(),11);assert.equal(f.objects.size,0);
});
