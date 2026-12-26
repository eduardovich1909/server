'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createQaContactConsent}=require('../packages/rp/phone/qa-contact-consent');
const proof={buildSha:'a'.repeat(40),resourceDigest:'b'.repeat(64),bootId:'c'.repeat(32)};
const env={REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8',
 REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_BUILD_SHA:proof.buildSha,
 REGAL_QA_RESOURCE_DIGEST:proof.resourceDigest,REGAL_QA_BOOT_ID:proof.bootId};
const config={bind:'127.0.0.1',announce:false,port:22105};
function fixture(patch={}){
 const a={id:1,health:100,vehicle:null,position:{x:0,y:0,z:10},dimension:0};
 const b={id:2,health:100,vehicle:null,position:{x:1,y:0,z:10},dimension:0};
 const outsider={...a,id:3};
 const pool=new Map([[1,a],[2,b],[3,outsider]]),identities=new Map([[a,{owner:'account:7',characterId:'1'}],[b,{owner:'account:8',characterId:'2'}],[outsider,{owner:'account:9',characterId:'3'}]]);
 const generations=new Map([[a,{}],[b,{}],[outsider,{}]]),ready=new Set([a,b]);
 const f={a,b,outsider,pool,identities,generations,ready,time:1000,allowed:true};
 const mp={players:{at:id=>pool.get(id),exists:p=>pool.get(p.id)===p}};
 const options={env,config,proof,qaAccepted:true,radius:2,getSelectedIdentity:p=>{f.onSelected?.(p);return identities.get(p);},
 getGeneration:p=>generations.get(p),isIdentityReady:(p,i)=>{assert.equal(i,identities.get(p));f.onReady?.(p);return ready.has(p);},
 canShare:(x,y)=>{assert.equal(x,a);assert.equal(y,b);f.onPolicy?.();return f.allowed;},
 now:()=>{f.onClock?.();return f.time;},...patch};
 f.api=createQaContactConsent(mp,options);f.options=options;f.mp=mp;
 f.rekey=(p,id)=>{pool.delete(p.id);p.id=id;pool.set(id,p);};
 return f;
}
test('requires explicit trusted QA proof and caller approved radius, callbacks; no ordinary fallback',()=>{
 for(const patch of [{qaAccepted:false},{qaAccepted:1},{proof:{...proof,bootId:'d'.repeat(32)}},{env:{...env,REGAL_TEST_DATABASE_URL:''}},
 {config:{...config,port:22005}},{radius:undefined},{radius:0},{radius:101},{radius:'2'},{isIdentityReady:undefined},{getGeneration:undefined},{canShare:undefined},{now:undefined}])assert.equal(fixture(patch).api,null);
});
test('one-shot mutual explicit consent only, opaque proof consumed once by exact pair',()=>{
 const f=fixture(),t=f.api.offer(f.a,f.b);assert.ok(t);assert.ok(Object.isFrozen(t));assert.deepEqual(Object.keys(t),[]);
 assert.equal(f.api.offer(f.a,f.b),null);assert.equal(f.api.confirm(f.a,t),null);assert.equal(f.api.confirm(f.outsider,t),null);assert.equal(f.api.confirm(f.b,{}),null);
 const p=f.api.confirm(f.b,t);assert.ok(p);assert.notEqual(p,t);assert.deepEqual(Object.keys(p),[]);assert.ok(Object.isFrozen(p));
 assert.equal(f.api.confirm(f.b,t),null);assert.equal(f.api.consume(f.b,f.a,p),false);assert.equal(f.api.consume(f.a,f.b,{}),false);
 assert.equal(f.api.consume(f.a,f.b,p),true);assert.equal(f.api.consume(f.a,f.b,p),false);
 assert.ok(f.api.offer(f.a,f.b));
});
test('self, unlisted, same owner, unknown readiness/policy, bad native spatial state denied',()=>{
 for(const change of [f=>f.identities.get(f.b).owner='account:7',f=>f.identities.get(f.b).characterId='1',
 f=>f.ready.delete(f.b),f=>f.allowed=false,f=>f.b.dimension=1,f=>f.b.position.z=20,f=>f.b.position.x=Infinity,f=>f.b.health=0,
 f=>f.b.vehicle={},f=>delete f.b.vehicle,f=>f.pool.set(2,{...f.b}),f=>f.generations.delete(f.b)]){
  const f=fixture();change(f);assert.equal(f.api.offer(f.a,f.b),null);
 }
 const f=fixture();assert.equal(f.api.offer(f.a,f.a),null);assert.equal(f.api.offer(f.a,f.outsider),null);
});
test('scope, generation, native ID/pool, distance and readiness loss revoke old offer or confirmed proof',()=>{
 const changes=[f=>{const old=f.identities.get(f.a);f.identities.set(f.a,{...old});return ()=>f.identities.set(f.a,old);},
 f=>{f.identities.get(f.b).characterId='3';return ()=>f.identities.get(f.b).characterId='2';},
 f=>{const old=f.generations.get(f.b);f.generations.set(f.b,{});return ()=>f.generations.set(f.b,old);},
 f=>{f.rekey(f.b,9);return ()=>f.rekey(f.b,2);},f=>{f.pool.set(2,{...f.b});return ()=>f.pool.set(2,f.b);},
 f=>{f.b.dimension=1;return ()=>f.b.dimension=0;},f=>{f.b.position.x=99;return ()=>f.b.position.x=1;},
 f=>{f.ready.delete(f.a);return ()=>f.ready.add(f.a);},f=>{f.allowed=false;return ()=>f.allowed=true;}];
 for(const confirmed of [false,true])for(const change of changes){
  const f=fixture(),ticket=f.api.offer(f.a,f.b),cap=confirmed?f.api.confirm(f.b,ticket):ticket;assert.ok(cap);
  const restore=change(f),attempt=()=>confirmed?f.api.consume(f.a,f.b,cap):f.api.confirm(f.b,cap),denied=confirmed?false:null;
  assert.equal(attempt(),denied);restore();assert.equal(attempt(),denied);
 }
});
test('expiry and rollback monotone; policy callback crossing deadline or changing selection cannot confirm',()=>{
 for(const change of [f=>{f.time+=5000;},f=>{f.time-=1;},f=>{f.time+=4999;f.onPolicy=()=>{f.time+=2;};},
 f=>f.onPolicy=()=>{f.rekey(f.a,9);},f=>f.onReady=()=>{f.b.dimension=3;},f=>f.onSelected=()=>{f.a.health=0;}]) {
  const f=fixture(),t=f.api.offer(f.a,f.b);change(f);assert.equal(f.api.confirm(f.b,t),null);
 }
 const f=fixture(),t=f.api.offer(f.a,f.b);f.time+=4999;const p=f.api.confirm(f.b,t);assert.ok(p);f.time+=1;assert.equal(f.api.consume(f.a,f.b,p),false);
});
test('reentrant callbacks cannot confirm, consume or replace; explicit invalidate revokes old proof',()=>{
 const f=fixture(),t=f.api.offer(f.a,f.b);
 f.onPolicy=()=>{assert.equal(f.api.offer(f.a,f.b),null);assert.equal(f.api.confirm(f.b,t),null);};
 const p=f.api.confirm(f.b,t);assert.ok(p);
 f.onPolicy=()=>{assert.equal(f.api.consume(f.a,f.b,p),false);assert.equal(f.api.invalidate(f.b),true);};
 assert.equal(f.api.consume(f.a,f.b,p),false);f.onPolicy=null;assert.equal(f.api.consume(f.a,f.b,p),false);
 const fresh=f.api.offer(f.a,f.b);assert.ok(fresh);assert.equal(f.api.cancel(f.a,t),false);assert.equal(f.api.cancel(f.a,fresh),true);assert.equal(f.api.confirm(f.b,fresh),null);
});
test('clock callback changes native observation at settlement, throws or reenters fail closed',()=>{
 const f=fixture(),t=f.api.offer(f.a,f.b);f.onClock=()=>{f.b.position.x=99;};assert.equal(f.api.confirm(f.b,t),null);
 const g=fixture(),u=g.api.offer(g.a,g.b);g.onPolicy=()=>{throw Error('untrusted');};assert.equal(g.api.confirm(g.b,u),null);
 const h=fixture();h.onPolicy=()=>{assert.equal(h.api.invalidate(h.a),true);};assert.equal(h.api.offer(h.a,h.b),null);
});
test('original second actor native ID is captured before first selected callback; replacement is not accepted',()=>{
 const f=fixture();
 f.onSelected=p=>{if(p===f.a&&f.b.id===2)f.rekey(f.b,9);};
 assert.equal(f.api.offer(f.a,f.b),null);
});
test('reentrant scope callback at last selected boundary cannot cross deadline',()=>{
 const f=fixture(),t=f.api.offer(f.a,f.b);let ticks=0;
 f.onClock=()=>{ticks++;};
 f.onSelected=()=>{if(ticks>=2)f.time=6000;};
 assert.equal(f.api.confirm(f.b,t),null);
});
test('policy observer withdrawing either issued-readiness proof cannot grant consent',()=>{
 const f=fixture(),t=f.api.offer(f.a,f.b);f.onPolicy=()=>f.ready.delete(f.a);
 assert.equal(f.api.confirm(f.b,t),null);
});
test('expired offers release both actors for a completely fresh explicit offer, not old ticket',()=>{
 const f=fixture(),old=f.api.offer(f.a,f.b);f.time+=5000;
 const fresh=f.api.offer(f.a,f.b);assert.ok(fresh);assert.notEqual(fresh,old);
 assert.equal(f.api.confirm(f.b,old),null);assert.ok(f.api.confirm(f.b,fresh));
});
test('last B readiness observer revokes earlier A readiness and pair policy; confirm and consume fail closed',()=>{
 for(const phase of ['confirm','consume']){
  const f=fixture(),ticket=f.api.offer(f.a,f.b),cap=phase==='consume'?f.api.confirm(f.b,ticket):ticket;
  let bReads=0;
  f.onReady=p=>{if(p===f.b&&++bReads===2){f.ready.delete(f.a);f.allowed=false;}};
  const invoke=()=>phase==='consume'?f.api.consume(f.a,f.b,cap):f.api.confirm(f.b,cap);
  assert.equal(invoke(),phase==='consume'?false:null);
  f.ready.add(f.a);f.allowed=true;f.onReady=null;
  assert.equal(invoke(),phase==='consume'?false:null);
 }
});
test('synchronous readiness or pair policy loss invalidates even if restored before callback returns',()=>{
 for(const phase of ['confirm','consume'])for(const kind of ['readiness-a','readiness-b','policy']){
  const f=fixture(),ticket=f.api.offer(f.a,f.b),cap=phase==='consume'?f.api.confirm(f.b,ticket):ticket;
  const invoke=()=>phase==='consume'?f.api.consume(f.a,f.b,cap):f.api.confirm(f.b,cap);
  let notified=false;
  f.onReady=p=>{
   if(kind==='policy'||notified||p!==(kind==='readiness-a'?f.a:f.b))return;
   notified=true;f.ready.delete(p);assert.equal(f.api.invalidateReadiness(p),true);
   f.ready.add(p);assert.equal(f.api.offer(f.a,f.b),null);
  };
  f.onPolicy=()=>{
   if(kind!=='policy'||notified)return;notified=true;f.allowed=false;
   assert.equal(f.api.invalidatePolicy(f.a,f.outsider),false);
   assert.equal(f.api.invalidatePolicy(f.a,f.b),true);f.allowed=true;
   assert.equal(f.api.offer(f.a,f.b),null);
  };
  assert.equal(invoke(),phase==='consume'?false:null);assert.equal(notified,true);
  f.onReady=null;f.onPolicy=null;
  assert.equal(invoke(),phase==='consume'?false:null);
  assert.ok(f.api.offer(f.a,f.b));
 }
});
test('both directional readiness losses and final policy loss during settlement revoke exact proof',()=>{
 for(const who of ['a','b']){
  const f=fixture(),t=f.api.offer(f.a,f.b);let reads=0;
  f.onReady=p=>{if(p===f[who]&&++reads===2)f.ready.delete(f[who==='a'?'b':'a']);};
  assert.equal(f.api.confirm(f.b,t),null);
 }
 for(const phase of ['confirm','consume']){
  const f=fixture(),t=f.api.offer(f.a,f.b),cap=phase==='consume'?f.api.confirm(f.b,t):t;let calls=0;
  f.onPolicy=()=>{if(++calls===3){f.allowed=false;assert.equal(f.api.invalidatePolicy(f.b,f.a),true);f.allowed=true;}};
  assert.equal(phase==='consume'?f.api.consume(f.a,f.b,cap):f.api.confirm(f.b,cap),phase==='consume'?false:null);
  assert.equal(calls,3);
 }
});
