'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createQaFleecaProbe}=require('../packages/rp/economy/fleeca-qa-probe');
const {createSiteProfile,createOwnedRegistry}=require('../packages/rp/economy/fleeca-site-profile');
const proof={buildSha:'a'.repeat(40),resourceDigest:'b'.repeat(64),bootId:'c'.repeat(32)};
const env={REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',
 REGAL_QA_BUILD_SHA:proof.buildSha,REGAL_QA_RESOURCE_DIGEST:proof.resourceDigest,REGAL_QA_BOOT_ID:proof.bootId};
const config={bind:'127.0.0.1',announce:false,port:22105};
function fixture(){
 let i=Object.freeze({owner:'account:7',characterId:'1'}),time={hour:10,minute:0},focus=null;
 const p={id:1,health:100,position:{x:0,y:0,z:0},dimension:0,vehicle:null},ped={id:2,position:{x:0,y:0,z:0},dimension:0,heading:90,model:123};
 const players=new Map([[1,p]]),peds=new Map(),pool=map=>({at:id=>map.get(id),exists:e=>map.get(e.id)===e});
 const profile=createSiteProfile({locations:[
 {id:'branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:2,npc:{role:'bank-clerk',model:'fixture_clerk',heading:90}},
 {id:'atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],reservations:[]});
 const adapter={...pool(peds),snapshot:()=>[...peds.values()],resolveModel:()=>123,
 createNpc:()=>{peds.set(ped.id,ped);return ped;},observeNpc:e=>({position:e.position,dimension:e.dimension,modelHash:e.model,heading:e.heading}),destroyNpc:e=>peds.delete(e.id)};
 const registry=createOwnedRegistry({profile,nativeAccepted:true,adapter,readGameTime:()=>time});
 const mp={players:pool(players),peds:pool(peds)};
 let acquisitions=0,releases=0;
 const options={env,config,proof,qaAccepted:true,registry,player:p,getSelectedIdentity:x=>x===p?i:null,
 acquireFocus:()=>{acquisitions++;if(focus)return null;return focus={};},getFocusLease:()=>focus,
 releaseFocus:(_,l)=>{assert.equal(focus,l);releases++;focus=null;}};
 return {mp,options,p,ped,registry,players,rekey:v=>{players.delete(p.id);p.id=v;players.set(v,p);},identity:v=>i=v,time:v=>time=v,focus:v=>focus=v,getFocus:()=>focus,acquisitions:()=>acquisitions,releases:()=>releases};
}
test('exact QA proof and chosen allowlisted native actor, validated registry, never ordinary or synthetic gate',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());
 for(const patch of [{qaAccepted:false},{proof:{...proof,bootId:'d'.repeat(32)}},{config:{...config,port:22005}},
 {env:{...env,REGAL_TEST_DATABASE_URL:'anything'}},{env:{...env,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'}},
 {registry:{...f.registry}},{player:{...f.p}}])assert.equal(createQaFleecaProbe(f.mp,{...f.options,...patch}),null);
 f.identity(Object.freeze({owner:'account:8',characterId:'1'}));assert.equal(createQaFleecaProbe(f.mp,f.options),null);
 assert.equal(f.acquisitions(),0);
});
test('minimal availability and opaque acceptance only, exact close cannot release replacement focus',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());const q=createQaFleecaProbe(f.mp,f.options);assert.ok(q);t.after(()=>q.dispose());
 assert.equal(q.availability(),true);const a=q.open();assert.ok(Object.isFrozen(a));assert.deepEqual(a,{});
 assert.equal(q.open(),null);assert.equal(q.current(a),true);assert.equal(q.close({}),false);assert.equal(f.releases(),0);
 assert.equal(q.close(a),true);const b=q.open();assert.ok(b);assert.notEqual(a,b);assert.equal(q.close(a),false);
 const foreign={};f.focus(foreign);assert.equal(q.current(b),false);assert.equal(f.getFocus(),foreign);assert.equal(f.releases(),1);
 assert.equal(q.close(b),false);assert.equal(q.open(),null);
});
test('actual NPC, game clock, branch and identity changes revoke; no synthetic account or DB',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());const q=createQaFleecaProbe(f.mp,f.options);
 f.p.position.x=10;assert.equal(q.availability(),false);assert.equal(q.open(),null);
 f.p.position.x=0;f.time({hour:13,minute:0});assert.equal(q.availability(),false);
 f.time({hour:14,minute:0});const a=q.open();assert.ok(a);f.p.health=0;
 assert.equal(q.current(a),false);assert.equal(f.releases(),1);f.p.health=100;
 const b=q.open();assert.ok(b);f.identity(Object.freeze({owner:'account:7',characterId:'1'}));assert.equal(q.current(b),false);
 assert.equal(q.open(),null);q.dispose();
 const r=createQaFleecaProbe(f.mp,f.options);assert.ok(r);f.ped.dimension=1;assert.equal(r.availability(),false);r.dispose();
});
test('probe lifecycle never resurrects chosen identity, ordinary gates stay closed and disposed registry is rejected',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());const original=f.options.getSelectedIdentity(f.p);
 const q=createQaFleecaProbe(f.mp,f.options);assert.ok(q);assert.equal(createQaFleecaProbe(f.mp,f.options),null);
 const a=q.open();f.identity(Object.freeze({...original}));assert.equal(q.current(a),false);f.identity(original);assert.equal(q.open(),null);
 q.dispose();const b=createQaFleecaProbe(f.mp,f.options);assert.ok(b);assert.equal(q.dispose(),false);assert.equal(createQaFleecaProbe(f.mp,f.options),null);
 const ordinary={...f.options,env:{...env,REGAL_FLEECA_READ_ENABLED:'1'},nativeReadAccepted:true,uiAccepted:true,locations:f.registry.locations,readGameTime:f.registry.readGameTime,getBranchNpc:f.registry.getBranchNpc,now:()=>1000,db:{query:()=>assert.fail('DB')}};
 assert.equal(require('../packages/rp/economy/fleeca-availability').install(f.mp,ordinary),null);
 assert.equal(require('../packages/rp/economy/fleeca-npc-bridge').install(f.mp,ordinary),null);
 f.registry.dispose();assert.equal(b.availability(),false);b.dispose();assert.equal(createQaFleecaProbe(f.mp,f.options),null);
});
test('same native wrapper rekeyed in pool revokes chosen probe permanently and releases exact original focus',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());const q=createQaFleecaProbe(f.mp,f.options);t.after(()=>q.dispose());
 const a=q.open();assert.ok(a);assert.equal(q.current(a),true);
 f.rekey(9);assert.equal(f.mp.players.at(9),f.p);assert.equal(f.mp.players.exists(f.p),true);
 assert.equal(q.current(a),false);assert.equal(f.releases(),1);assert.equal(f.getFocus(),null);
 f.rekey(1);assert.equal(q.availability(),false);assert.equal(q.open(),null);assert.equal(q.close(a),false);
});
test('availability/open/close observe exact ID and pool replacement even without a prior current check',t=>{
 for(const observe of [q=>q.availability(),q=>q.open(),(q,a)=>q.close(a)]){
  const f=fixture();t.after(()=>f.registry.dispose());const q=createQaFleecaProbe(f.mp,f.options);t.after(()=>q.dispose());
  const a=q.open();f.rekey(9);const foreign={};f.focus(foreign);
  assert.ok(!observe(q,a));assert.equal(f.getFocus(),foreign);assert.equal(f.releases(),0);
  f.rekey(1);f.focus(null);assert.equal(q.availability(),false);assert.equal(q.open(),null);
 }
 const f=fixture();t.after(()=>f.registry.dispose());const q=createQaFleecaProbe(f.mp,f.options);t.after(()=>q.dispose());
 const a=q.open();f.players.set(1,{...f.p});assert.equal(q.current(a),false);assert.equal(f.releases(),1);
 f.players.set(1,f.p);assert.equal(q.open(),null);
});
test('native ID loss during trusted acquisition cannot leak a newly acquired focus or resurrect old probe',t=>{
 const f=fixture();t.after(()=>f.registry.dispose());
 const acquire=f.options.acquireFocus;
 const q=createQaFleecaProbe(f.mp,{...f.options,acquireFocus:p=>{const lease=acquire(p);f.rekey(9);return lease;}});
 assert.ok(q);t.after(()=>q.dispose());assert.equal(q.open(),null);assert.equal(f.releases(),1);assert.equal(f.getFocus(),null);
 f.rekey(1);assert.equal(q.open(),null);assert.equal(q.availability(),false);
});
