'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install,EVENT,TTL_MS}=require('../packages/rp/economy/fleeca-availability');
function fixture(){
 const p={id:1,position:{x:0,y:0,z:0},dimension:0,health:100,vehicle:null},other={id:3,position:{x:50,y:0,z:0},dimension:0,health:100,vehicle:null};
 let npc={id:2,position:{x:0,y:0,z:0},dimension:0},identity=Object.freeze({owner:'alice',characterId:'1'}),time={hour:10,minute:0},now=1000;
 const players=new Map([[1,p],[3,other]]),peds=new Map([[2,npc]]),events=new Map(),out=[];
 p.call=(name,args)=>out.push([p,name,JSON.parse(args[0])]);other.call=(name,args)=>out.push([other,name,JSON.parse(args[0])]);
 const pool=map=>({at:id=>map.get(id),exists:x=>map.get(x.id)===x});
 const mp={players:pool(players),peds:pool(peds),events:{add:(n,f)=>events.set(n,f),remove:(n,f)=>{if(events.get(n)===f)events.delete(n);}}};
 const opts={env:{REGAL_FLEECA_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},
 config:{bind:'127.0.0.1',announce:false,port:22005},nativeReadAccepted:true,
 locations:[{id:'branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:2},{id:'atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],
 getSelectedIdentity:x=>x===p?identity:null,getBranchNpc:()=>npc,readGameTime:()=>time,now:()=>now};
 return {p,other,mp,opts,events,out,advance:n=>now+=n,time:v=>time=v,identity:v=>identity=v,npc:v=>{npc=v;if(v)peds.set(v.id,v);},players,
 emit:(n,...a)=>events.get(n)?.(p,...a),last:()=>out.at(-1)?.[2]};
}
test('explicit closed profile and real observers only; no remote or E handler',()=>{
 const f=fixture();
 for(const patch of [{nativeReadAccepted:false},{readGameTime:undefined},{now:undefined},{locations:[]},
 {env:{...f.opts.env,REGAL_FLEECA_READ_ENABLED:'0'}},{env:{...f.opts.env,REGAL_QA_DATABASE_URL:'other'}}])
  assert.equal(install(f.mp,{...f.opts,...patch}),null);
 assert.equal(f.events.size,0);
 const observer=install(f.mp,f.opts);assert.ok(observer);assert.equal(install(f.mp,f.opts),null);
 assert.ok([...f.events.keys()].every(n=>!n.startsWith('regal:')));observer.dispose();assert.equal(f.events.size,0);
});
test('fresh branch heartbeat carries only minimal status, bounded TTL, stable observation generation and monotone sequence',()=>{
 const f=fixture(),o=install(f.mp,f.opts);
 assert.equal(o.sample(f.other),false);assert.equal(o.sample(f.p),true);
 const first=f.last();assert.deepEqual(first,{version:1,available:true,generation:1,sequence:1,ttlMs:TTL_MS});
 assert.equal(f.out[0][0],f.p);assert.equal(f.out[0][1],EVENT);
 f.advance(100);assert.equal(o.sample(f.p),true);assert.equal(f.out.length,1);
 f.advance(600);assert.equal(o.sample(f.p),true);assert.deepEqual(f.last(),{...first,sequence:2});
 f.advance(TTL_MS);assert.equal(o.sample(f.p),true);assert.equal(f.last().generation,2);assert.ok(f.last().sequence>2);
 o.dispose();assert.equal(f.last().available,false);assert.equal(f.last().ttlMs,0);
});
test('actual site/NPC/time/identity transitions revoke exact old observation before any new availability',()=>{
 const f=fixture(),o=install(f.mp,f.opts);o.sample(f.p);
 f.p.position.x=10;assert.equal(o.sample(f.p),false);assert.deepEqual(f.last(),{version:1,available:false,generation:1,sequence:2,ttlMs:0});
 f.p.position.x=0;f.time({hour:13,minute:0});assert.equal(o.sample(f.p),false);
 f.time({hour:14,minute:0});assert.equal(o.sample(f.p),true);assert.equal(f.last().generation,2);
 f.identity(Object.freeze({owner:'alice',characterId:'1'}));assert.equal(o.sample(f.p),true);
 assert.deepEqual(f.out.slice(-2).map(x=>[x[2].available,x[2].generation]),[[false,2],[true,3]]);
 f.npc({id:2,position:{x:0,y:0,z:0},dimension:0});assert.equal(o.sample(f.p),true);
 assert.deepEqual(f.out.slice(-2).map(x=>[x[2].available,x[2].generation]),[[false,3],[true,4]]);
 f.npc(null);assert.equal(o.sample(f.p),false);assert.equal(f.last().available,false);
 o.dispose();
});
test('vehicle/death/quit revoke immediately; stale player and invalid technical clock fail closed',()=>{
 const f=fixture(),o=install(f.mp,f.opts);o.sample(f.p);f.emit('playerStartEnterVehicle');
 assert.equal(f.last().available,false);assert.equal(o.sample(f.p),false);
 f.emit('playerExitVehicle');assert.equal(o.sample(f.p),true);
 f.emit('playerDeath');assert.equal(f.last().available,false);assert.equal(o.sample(f.p),false);
 f.emit('playerSpawn');assert.equal(o.sample(f.p),true);
 f.advance(-1);assert.equal(o.sample(f.p),false);assert.equal(f.last().available,false);
 f.advance(2);assert.equal(o.sample(f.p),true);f.emit('playerQuit');assert.equal(f.last().available,false);
 assert.equal(o.sample(f.p),false);
 o.dispose();
});
test('stale observation revocation cannot retire a later generation; reinstall counters and tracked pulse are exact',()=>{
 const f=fixture(),old=install(f.mp,f.opts);old.sample(f.p);const a=f.last();
 old.dispose();const removed=f.last();assert.equal(removed.generation,a.generation);
 const observer=install(f.mp,f.opts);observer.sample(f.p);const b=f.last();
 assert.ok(b.generation>a.generation);assert.ok(b.sequence>removed.sequence);
 assert.equal(observer.invalidate(f.p,a.generation),false);assert.equal(f.last(),b);
 f.p.dimension=1;observer.pulse();assert.deepEqual(f.last(),{...b,available:false,ttlMs:0,sequence:b.sequence+1});
 observer.dispose();
});
test('read-only refresh rotates only the exact current fresh branch generation, rate limits and denies stale or missing native scope',()=>{
 const f=fixture(),o=install(f.mp,f.opts);assert.equal(o.refresh(f.p,1),false);assert.equal(o.sample(f.p),true);
 assert.equal(o.refresh(f.p,2),false);assert.equal(o.refresh(f.other,1),false);assert.equal(o.refresh(f.p,1,'extra'),false);
 assert.equal(o.refresh(f.p,1),true);assert.deepEqual(f.out.slice(-2).map(x=>[x[2].available,x[2].generation]),[[false,1],[true,2]]);
 assert.equal(o.refresh(f.p,1),false);assert.equal(o.refresh(f.p,2),false);
 f.advance(1000);assert.equal(o.sample(f.p),true);assert.equal(o.refresh(f.p,2),true);assert.equal(f.last().generation,3);
 f.advance(1000);f.p.position.x=100;assert.equal(o.refresh(f.p,3),false);assert.equal(f.last().available,false);
 f.p.position.x=0;assert.equal(o.sample(f.p),true);const newer=f.last().generation;f.advance(TTL_MS);assert.equal(o.refresh(f.p,newer),false);
 assert.equal(f.last().available,false);o.dispose();
});
