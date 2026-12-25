'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeFleecaLocations,createFleecaAccess}=require('../packages/rp/economy/fleeca-access');
const branch={id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3};
const atm={id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2};
const locations=()=>[structuredClone(branch),structuredClone(atm)];
const player=(x=0)=>({position:{x,y:0,z:0},dimension:0,health:100,vehicle:null});
function fixture(){
  const p=player(),other=player(),identities=new Map([
    [p,Object.freeze({owner:'fixture-owner',characterId:'1'})],
    [other,Object.freeze({owner:'other-owner',characterId:'2'})]]);
  let time={hour:10,minute:0},npc={entity:{},position:{x:0,y:0,z:0},dimension:0};
  const access=createFleecaAccess({locations:locations(),getSelectedIdentity:p=>identities.get(p),
    readGameTime:()=>time,readBranchNpc:id=>id===branch.id?npc:null});
  return {p,other,access,identities,time:t=>{time=t;},npc:n=>{npc=n;},getNpc:()=>npc};
}
test('Fleeca profile needs explicit branch and ATM locations, nonintersecting 3D spheres and distinct IDs',()=>{
  const raw=locations(),normalized=normalizeFleecaLocations(raw);
  assert.deepEqual(normalized,raw);
  assert.ok(Object.isFrozen(normalized)&&normalized.every(x=>Object.isFrozen(x)&&Object.isFrozen(x.point)));
  raw[0].point.x=999;raw[1].radius=999;
  assert.deepEqual(normalized,locations());
  for(const bad of [null,[],[branch],[atm],[branch,{...atm,id:branch.id}],
    [branch,{...atm,kind:'telephone'}],[...locations(),{...atm,id:'array-kind',kind:['atm'],point:{...atm.point,x:20}}],[branch,{...atm,id:'fixture-atm\n'}],
    [branch,{...atm,point:{...atm.point,dimension:undefined}}],
    [branch,{...atm,point:{...atm.point,dimension:'0'}}],[branch,{...atm,point:{...atm.point,z:Infinity}}],
    [branch,{...atm,radius:0}],[branch,{...atm,radius:101}],[branch,{...atm,radius:'2'}],
    [branch,{...atm,point:{...atm.point,x:5}}],[branch,{...atm,point:{...atm.point,x:4}}],
    [branch,{...atm,point:{...atm.point,x:0,z:5}}]])
    assert.equal(normalizeFleecaLocations(bad),null);
  assert.ok(normalizeFleecaLocations([branch,{...atm,point:{...branch.point,dimension:1}}]));
  assert.ok(normalizeFleecaLocations([branch,{...atm,point:{...branch.point,z:6}}]));
  for(const bad of [{locations:locations()},{locations:null,getSelectedIdentity(){},readGameTime(){},readBranchNpc(){}}])
    assert.throws(()=>createFleecaAccess(bad),/Invalid Fleeca access/);
});
test('confirmed game schedule exact half-open minute boundaries; ATM is 24h and cannot open an account',()=>{
  const f=fixture();
  for(const [hour,minute,status] of [[0,0,'closed'],[8,59,'closed'],[9,0,'available'],[12,59,'available'],
    [13,0,'break'],[13,59,'break'],[14,0,'available'],[21,59,'available'],[22,0,'closed'],[23,59,'closed']]){
    f.time({hour,minute});f.p.position.x=0;
    assert.deepEqual(f.access.available(f.p),{siteId:branch.id,kind:'branch',status,
      operations:status==='available'?['open-card','account-access']:[]});
    assert.equal(!!f.access.bind(f.p,branch.id,'open-card'),status==='available');
    f.p.position.x=10;
    assert.deepEqual(f.access.available(f.p),{siteId:atm.id,kind:'atm',status:'available',operations:['account-access']});
    assert.equal(f.access.bind(f.p,atm.id,'open-card'),null);
    assert.equal(f.access.bind(f.p,branch.id,'open-card'),null);
    assert.ok(f.access.bind(f.p,atm.id,'account-access'));
  }
});
test('invalid selected/native snapshots, clock, radius, dimension and missing or moved branch NPC fail closed',()=>{
  const f=fixture(),original=f.identities.get(f.p);
  for(const time of [null,{}, {hour:24,minute:0},{hour:10,minute:60},{hour:'10',minute:0},{hour:10.5,minute:0},{hour:10,minute:-1}]){
    f.time(time);assert.equal(f.access.available(f.p),null);assert.equal(f.access.bind(f.p,branch.id,'open-card'),null);
  }
  f.time({hour:10,minute:0});
  for(const identity of [null,{}, {owner:'',characterId:'1'}, {owner:'fixture-owner',characterId:'01'}, {owner:'fixture-owner',characterId:'2147483648'}]){
    f.identities.set(f.p,identity);assert.equal(f.access.available(f.p),null);
  }
  f.identities.set(f.p,original);
  f.p.position.x=3;assert.ok(f.access.bind(f.p,branch.id,'open-card'));
  f.p.position.x=3.0001;assert.equal(f.access.available(f.p),null);
  f.p.position={x:0,y:0,z:3};assert.ok(f.access.bind(f.p,branch.id,'open-card'));
  f.p.position.z=3.001;assert.equal(f.access.available(f.p),null);
  f.p.position.z=0;f.p.dimension=1;assert.equal(f.access.available(f.p),null);
  f.p.dimension=0;f.p.health=0;assert.equal(f.access.available(f.p),null);
  f.p.health=100;f.p.vehicle={};assert.equal(f.access.available(f.p),null);
  f.p.vehicle=null;
  const n=f.getNpc();
  for(const npc of [null,{}, {...n,entity:null},{...n,dimension:1},{...n,position:{x:4,y:0,z:0}},
    {...n,position:{x:NaN,y:0,z:0}}]){
    f.npc(npc);assert.deepEqual(f.access.available(f.p),{siteId:branch.id,kind:'branch',status:'unavailable',operations:[]});
    assert.equal(f.access.bind(f.p,branch.id,'open-card'),null);
  }
  f.npc({...n,position:{x:-3,y:0,z:0}});f.p.position.x=3;
  assert.equal(f.access.bind(f.p,branch.id,'open-card'),null); // near profile but not actual NPC
  f.p.position.x=10;assert.ok(f.access.bind(f.p,atm.id,'account-access')); // no branch dependency
});
test('bound request is server-scoped; old context, foreign player, moved NPC and revoked snapshots cannot be reused',()=>{
  const f=fixture(),identity=f.identities.get(f.p);
  const a=f.access.bind(f.p,branch.id,'open-card');
  assert.ok(Object.isFrozen(a)&&Object.isFrozen(a.terms));
  assert.deepEqual(a.terms,{owner:'fixture-owner',characterId:'1',siteId:branch.id,kind:'branch',operation:'open-card'});
  assert.equal(a.current(),true);
  assert.notEqual(f.access.bind(f.other,branch.id,'open-card').terms.owner,a.terms.owner);
  assert.equal(a.current(f.other),false); // a guard cannot be applied to another player
  assert.equal(f.access.bind(f.p,branch.id,'open-card',{owner:'other-owner'}),null);
  assert.equal(f.access.bind(f.p,branch.id,'withdraw'),null);
  const newer=f.access.bind(f.p,branch.id,'open-card');
  assert.equal(a.current(),false);
  assert.equal(newer.current(),true);
  f.identities.set(f.p,{...identity}); // new selection generation, same IDs
  assert.equal(newer.current(),false);
  f.identities.set(f.p,identity);
  assert.equal(newer.current(),false);
  const moved=f.access.bind(f.p,branch.id,'open-card');
  f.npc({...f.getNpc(),entity:{}});
  assert.equal(moved.current(),false);
  const closes=f.access.bind(f.p,branch.id,'open-card');
  f.time({hour:13,minute:0});assert.equal(closes.current(),false);
  f.time({hour:14,minute:0});assert.equal(closes.current(),false);
  const gone=f.access.bind(f.p,branch.id,'open-card');
  f.p.position.x=10;assert.equal(gone.current(),false);
  f.p.position.x=0;assert.equal(gone.current(),false);
  const observedGone=f.access.bind(f.p,branch.id,'open-card');
  f.p.position.x=10;assert.equal(f.access.available(f.p).siteId,atm.id);
  f.p.position.x=0;assert.equal(observedGone.current(),false);
  const observedClosed=f.access.bind(f.p,branch.id,'open-card');
  f.time({hour:13,minute:0});assert.equal(f.access.bind(f.p,branch.id,'open-card'),null);
  f.time({hour:14,minute:0});assert.equal(observedClosed.current(),false);
  const revoked=f.access.bind(f.p,branch.id,'open-card');
  f.access.invalidate(f.p);assert.equal(revoked.current(),false);
  assert.equal(f.access.bind(player(),branch.id,'open-card'),null);
});
test('throwing server observers or malformed player fail closed and do not synthesize availability',()=>{
  const make=(over={})=>createFleecaAccess({locations:locations(),
    getSelectedIdentity:()=>({owner:'fixture-owner',characterId:'1'}),
    readGameTime:()=>({hour:9,minute:0}),
    readBranchNpc:()=>({entity:{},position:branch.point,dimension:0}),...over});
  const fail=()=>{throw Error('fixture observer failure');};
  assert.equal(make({getSelectedIdentity:fail}).available(player()),null);
  assert.equal(make({readGameTime:fail}).available(player()),null);
  assert.equal(make({readBranchNpc:fail}).bind(player(),branch.id,'open-card'),null);
  assert.equal(make().available({get position(){throw Error('fixture player failure');},health:100,dimension:0}),null);
  assert.equal(make().available(null),null);
});
