'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createMeasurement}=require('../packages/rp/qa/site-measurement');
const proof={buildSha:'a'.repeat(40),resourceDigest:'b'.repeat(64),bootId:'c'.repeat(32)};
const env={REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',
 REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_BUILD_SHA:proof.buildSha,
 REGAL_QA_RESOURCE_DIGEST:proof.resourceDigest,REGAL_QA_BOOT_ID:proof.bootId};
const config={bind:'127.0.0.1',announce:false,port:22105};
function fixture(){
 let identity=Object.freeze({owner:'account:7',characterId:'1'}),now=1000;
 const p={id:1,health:100,vehicle:null,position:{x:1.25,y:-2.5,z:30.75},dimension:0,heading:90};
 const pool=new Map([[1,p]]),mp={players:{at:id=>pool.get(id),exists:x=>pool.get(x.id)===x}};
 const options={env,config,proof,qaAccepted:true,player:p,getSelectedIdentity:x=>x===p?identity:null,now:()=>now};
 return {p,mp,options,pool,rekey:id=>{pool.delete(p.id);p.id=id;pool.set(id,p);},identity:v=>identity=v,advance:n=>now+=n,
 make:()=>createMeasurement(mp,options)};
}
test('requires explicit isolated QA proof, allowlisted chosen actor and exact native pool; no ordinary or fake scope',()=>{
 const f=fixture();
 for(const patch of [{qaAccepted:false},{proof:{...proof,bootId:'d'.repeat(32)}},{config:{...config,port:22005}},
 {env:{...env,REGAL_TEST_DATABASE_URL:''}},{env:{...env,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'}},
 {player:{...f.p}},{now:undefined}])assert.equal(createMeasurement(f.mp,{...f.options,...patch}),null);
 f.identity(Object.freeze({owner:'account:8',characterId:'1'}));assert.equal(f.make(),null);
});
test('one-shot exact observed coordinates and heading only; no private actor or proof token',()=>{
 const f=fixture(),m=f.make();assert.ok(m);assert.equal(f.make(),null);
 f.advance(100);const v=m.sample();
 assert.deepEqual(v,{version:1,source:'rage-server-observed',wrapperBuildSha:proof.buildSha,observedTick:1100,
  position:{x:1.25,y:-2.5,z:30.75,dimension:0},heading:90});
 assert.ok(Object.isFrozen(v)&&Object.isFrozen(v.position));assert.equal(m.sample(),null);assert.equal(m.cancel(),false);
});
test('old scope, rekey, native replacement, dead/on-foot transition and clock rollback retire irreversibly',()=>{
 for(const change of [f=>f.identity(Object.freeze({owner:'account:7',characterId:'1'})),
 f=>f.rekey(9),f=>f.pool.set(1,{...f.p}),f=>{f.p.health=0;},f=>{f.p.vehicle={};},f=>f.advance(-1)]){
  const f=fixture(),m=f.make();assert.ok(m);change(f);assert.equal(m.sample(),null);assert.equal(m.sample(),null);
 }
});
test('mid-read actor/position/heading changes and invalid actual native values are never returned',()=>{
 for(const mutate of [
  f=>Object.defineProperty(f.p,'heading',{get(){f.rekey(9);return 90;}}),
  f=>Object.defineProperty(f.p,'heading',{get(){f.identity(Object.freeze({owner:'account:7',characterId:'1'}));return 90;}}),
  f=>{let n=0;Object.defineProperty(f.p,'heading',{get(){return ++n;}});},
  f=>{let n=0;Object.defineProperty(f.p,'position',{get(){return {x:++n,y:0,z:0};}});},
  f=>{f.p.position.x=Infinity;},f=>{f.p.dimension=-1;},f=>{f.p.heading=-1;},
  f=>{Object.defineProperty(f.p,'heading',{get(){throw Error('native');}});}
 ]){
  const f=fixture(),m=f.make();assert.ok(m);mutate(f);assert.equal(m.sample(),null);assert.equal(m.sample(),null);
 }
});
test('cancel/reentrant native getter cannot replay, rearm concurrently or leak a stale sample',()=>{
 const f=fixture(),a=f.make();assert.ok(a);assert.equal(a.cancel(),true);assert.equal(a.sample(),null);
 const b=f.make();assert.ok(b);assert.equal(a.cancel(),false);assert.equal(f.make(),null);
 Object.defineProperty(f.p,'heading',{get(){assert.equal(b.sample(),null);assert.equal(f.make(),null);return 90;}});
 assert.ok(b.sample());assert.equal(b.sample(),null);
 const g=fixture(),c=g.make();Object.defineProperty(g.p,'heading',{get(){g.advance(-1);return 90;}});
 assert.equal(c.sample(),null);
});
test('second heading getter cannot move native point or dimension after coordinate read and return stale sample',()=>{
 for(const change of [f=>{f.p.position.x=99;},f=>{f.p.dimension=3;}]){
  const f=fixture(),m=f.make();let calls=0;
  Object.defineProperty(f.p,'heading',{get(){if(++calls===2)change(f);return 90;}});
  assert.equal(m.sample(),null);assert.equal(m.sample(),null);
 }
});
test('final technical clock callback cannot move native point or heading after both earlier observations',()=>{
 for(const change of [f=>{f.p.position.x=99;},f=>{f.p.heading=180;},f=>{f.p.dimension=3;}]){
  const f=fixture();let ticks=0;
  f.options.now=()=>{if(++ticks===3)change(f);return 1000+ticks;};
  const m=f.make();assert.ok(m);assert.equal(m.sample(),null);assert.equal(m.sample(),null);
 }
});
