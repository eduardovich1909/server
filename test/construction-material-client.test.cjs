'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/construction-material-client');
const KEY='regal:construction:material';
const wire=(over={})=>JSON.stringify({revision:'a'.repeat(16),heartbeat:1,model:123,bone:57005,offset:[0.2,0,-0.1],rotation:[0,80,0],ttlMs:1000,...over});
function fixture(){
 let time=0,pulse,handler,serial=0;const events=new Map(),players=new Map(),objects=new Map(),made=[];
 const player=(id=1)=>{const p={id,handle:100+id,type:'player',health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},dimension:0,position:{x:1,y:2,z:3},raw:'',getVariable:k=>k===KEY?p.raw:null,getBoneIndex:bone=>bone===57005?42:-1};players.set(id,p);return p;};
 const local=player(0),mp={players:{local,exists:p=>players.get(p.id)===p,at:id=>players.get(id)},game:{streaming:{isModelValid:n=>n===123,isModelInCdimage:n=>n===123}},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},events:{add:(n,f)=>events.set(n,f),addDataHandler:(k,f)=>{assert.equal(k,KEY);handler=f;}},objects:{exists:o=>objects.get(o.id)===o,at:id=>objects.get(id),new:(model,pos,opts)=>{
   const o={id:++serial,handle:200+serial,alpha:opts.alpha,collision:true,dimension:opts.dimension,model,args:null,setCollision(a,b){this.collision=a;},attachTo(...args){this.args=args;},isAttachedTo(h){return this.args?.[0]===h;},setAlpha(a){this.alpha=a;},destroy(){objects.delete(this.id);}};
   objects.set(o.id,o);made.push(o);return o;
 }}};
 const emit=(n,...a)=>events.get(n)?.(...a),data=(p,raw)=>{p.raw=raw;handler(p,raw);},advance=n=>{time+=n;pulse();};
 install(mp,()=>time,fn=>{pulse=fn;});emit('regal:characters:state','{"status":"selected"}');
 return {local,player,players,objects,mp,made,emit,data,advance,late:(p,raw)=>handler(p,raw)};
}
test('real synced handler creates invisible noncolliding object, delays attach and reveals verified hand',()=>{
 const f=fixture(),p=f.player();f.data(p,wire());assert.equal(f.made.length,1);const o=f.made[0];assert.equal(o.alpha,0);assert.equal(o.collision,false);
 f.advance(149);assert.equal(o.args,null);f.advance(1);assert.equal(o.alpha,255);assert.deepEqual(o.args.slice(0,8),[p.handle,42,0.2,0,-0.1,0,80,0]);assert.equal(o.args[10],false);
 f.data(p,'');assert.equal(f.objects.size,0);
});
test('heartbeat renews only on strictly increasing valid metadata; expired same wire cannot revive',()=>{
 const f=fixture(),p=f.player();f.data(p,wire());f.advance(150);f.advance(500);
 f.data(p,wire({heartbeat:2}));f.advance(500);assert.equal(f.objects.size,1);assert.equal(f.made.length,1);
 f.data(p,wire({heartbeat:1}));assert.equal(f.objects.size,0);
 f.data(p,wire({heartbeat:2}));f.advance(500);assert.equal(f.objects.size,0);
 f.data(p,wire({heartbeat:2}));f.advance(150);assert.equal(f.objects.size,0);
 f.data(p,wire({heartbeat:3}));f.advance(150);assert.equal(f.objects.size,1);
});
test('stream-out clears immediately, stream-in preserves original TTL, stale metadata cannot extend it',()=>{
 const f=fixture(),p=f.player();f.data(p,wire());f.advance(150);f.emit('entityStreamOut',p);assert.equal(f.objects.size,0);
 f.advance(500);assert.equal(f.objects.size,0);f.emit('entityStreamIn',p);f.advance(150);assert.equal(f.objects.size,1);
 f.emit('entityStreamOut',p);f.advance(300);f.emit('entityStreamIn',p);f.advance(150);assert.equal(f.objects.size,0);
});
test('vehicle/death/dimension/handle change/auth reset hide visual; no stale local character prop',()=>{
 const f=fixture(),p=f.local;f.data(p,wire());f.advance(150);p.vehicle={};f.advance(100);assert.equal(f.objects.size,0);
 p.vehicle=null;f.data(p,wire({heartbeat:2}));f.advance(150);p.health=0;f.advance(100);assert.equal(f.objects.size,0);
 p.health=100;f.data(p,wire({heartbeat:3}));f.advance(150);p.handle++;f.advance(100);assert.equal(f.objects.size,0);
 f.data(p,wire({heartbeat:4}));f.advance(150);f.emit('regal:auth:open');assert.equal(f.objects.size,0);
 f.emit('regal:characters:state','{"status":"selected"}');f.advance(150);assert.equal(f.objects.size,0);
 f.data(p,wire({revision:'b'.repeat(16),heartbeat:1}));f.advance(150);assert.equal(f.objects.size,1);
});
test('invalid/transformed metadata and native model validation never allocate; stale callback rereads current',()=>{
 const f=fixture(),p=f.player();for(const raw of [wire({model:124}),wire({bone:0}),wire({offset:[2,0,0]}),wire({ttlMs:10001}),wire({extra:1}),wire({revision:'x'}),'bad'])f.data(p,raw);
 assert.equal(f.made.length,0);f.data(p,wire({revision:'c'.repeat(16)}));f.advance(150);
 f.late(p,'');assert.equal(f.objects.size,1);
 f.data(p,wire({revision:'c'.repeat(16),heartbeat:2,offset:[1,0,0]}));assert.equal(f.objects.size,0);
});
test('failed attachment is never revealed; uncertain destroy remains quarantined, no duplicate',()=>{
 const f=fixture(),p=f.player();f.data(p,wire());const o=f.made[0];o.isAttachedTo=()=>false;
 const destroy=o.destroy;o.destroy=()=>false;f.advance(150);assert.equal(o.alpha,0);
 f.data(p,wire({heartbeat:2}));f.advance(150);assert.equal(f.made.length,1);
 o.destroy=destroy;f.advance(150);assert.equal(f.objects.has(o.id),false);
});
test('remote dimension and recycled entity identity are checked before attachment',()=>{
 const f=fixture(),p=f.player();f.data(p,wire());p.dimension=1;f.advance(150);assert.equal(f.objects.size,0);
 p.dimension=0;f.data(p,wire({heartbeat:2}));const old=f.made.at(-1);f.player(p.id);f.advance(150);assert.equal(f.objects.has(old.id),false);
});

test('failed local native attachment waits for newer heartbeat, not repeated allocation each tick',()=>{
 const f=fixture(),p=f.local;f.data(p,wire());f.made[0].isAttachedTo=()=>false;
 f.advance(150);assert.equal(f.objects.size,0);
 for(let i=0;i<5;i++)f.advance(100);
 assert.equal(f.made.length,1);
 f.data(p,wire({heartbeat:2}));f.advance(150);assert.equal(f.objects.size,1);
});
test('bounded objects and exact pool check never destroy a recycled object ID',()=>{
 const f=fixture();
 for(let i=1;i<=70;i++)f.data(f.player(i),wire());
 assert.equal(f.made.length,64);
 const old=f.made[0], replacement={id:old.id,alpha:255,destroy(){throw Error('wrong object');}};
 f.objects.set(old.id,replacement);f.emit('entityStreamOut',f.players.get(1));
 assert.equal(f.objects.get(old.id),replacement);assert.equal(replacement.alpha,255);
});
test('method-only local and remote players attach exact materials, dead or absent native proof removes them',()=>{
 const f=fixture(),p=f.player();for(const v of [p,f.local]){delete v.health;v.getHealth=()=>100;v.isDead=()=>false;}
 f.data(p,wire());f.advance(150);assert.equal(f.made[0]?.alpha,255);
 p.isDead=()=>true;f.advance(100);assert.equal(f.objects.size,0);
 f.data(f.local,wire());f.advance(150);assert.equal(f.made.at(-1).alpha,255);
 f.local.getHealth=undefined;f.advance(100);assert.equal(f.objects.size,0);
});
