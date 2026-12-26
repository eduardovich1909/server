'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSiteProfile,createOwnedRegistry}=require('../packages/rp/economy/fleeca-site-profile');
const point=(x,dimension=0)=>({x,y:0,z:0,dimension});
const branch=(id,x)=>({id,kind:'branch',point:point(x),radius:2,npc:{role:'bank-clerk',model:'fixture_clerk',heading:90}});
const atm=(id,x)=>({id,kind:'atm',point:point(x),radius:2});
const input=()=>({locations:[branch('branch',0),atm('atm',10)],reservations:[{id:'other',point:point(30),radius:3}]});
function fixture(profile,over={}){
 const peds=new Map(),created=[],destroyed=[];let next=1,time={hour:10,minute:0};
 const adapter={snapshot:()=>[...peds.values()],at:id=>peds.get(id),exists:p=>peds.get(p.id)===p,
 resolveModel:()=>123,createNpc:spec=>{const p={id:next++,position:{...spec.point},dimension:spec.point.dimension,model:spec.modelHash,heading:spec.heading};peds.set(p.id,p);created.push(p);return p;},
 observeNpc:p=>({position:p.position,dimension:p.dimension,modelHash:p.model,heading:p.heading}),
 destroyNpc:p=>{destroyed.push(p);peds.delete(p.id);},...over};
 return {peds,created,destroyed,adapter,time:v=>time=v,make:()=>createOwnedRegistry({profile,nativeAccepted:true,adapter,readGameTime:()=>time})};
}
test('pure explicit profile reuses site gate, deep copies metadata and rejects extra keys, role, overlap or unknown reservations',()=>{
 const raw=input(),p=createSiteProfile(raw);assert.ok(p);assert.equal(p.locations[0].npc.role,'bank-clerk');assert.ok(Object.isFrozen(p.locations[0].npc));
 raw.locations[0].npc.heading=0;assert.equal(p.locations[0].npc.heading,90);
 for(const edit of [x=>x.locations[0].npc.heading=360,x=>x.locations[0].npc.role='security',x=>x.locations[0].npc.model='',
 x=>x.locations[0].npc.extra=true,x=>x.locations[1].npc={role:'bank-clerk'},x=>x.locations[0].point.dimension=-1,
 x=>x.locations[0].point.extra=1,x=>x.locations[1].radius=0,x=>x.locations[1].point.x=4,
 x=>x.locations[1].id='branch',x=>x.reservations[0].point.x=3,x=>x.reservations.push({...x.reservations[0]}),
 x=>delete x.reservations,x=>x.unknown=true]){
  const bad=input();edit(bad);assert.equal(createSiteProfile(bad),null);
 }
 const separate=input();separate.reservations[0].point=point(0,1);assert.ok(createSiteProfile(separate));
});
test('exact owned registry only exposes verified native branch entity and clock, never ATM or defaults',()=>{
 const p=createSiteProfile(input()),f=fixture(p),r=f.make();assert.ok(r);assert.equal(f.created.length,1);
 const ped=f.created[0];assert.equal(r.getBranchNpc('branch'),ped);assert.equal(r.getBranchNpc('atm'),null);
 assert.deepEqual(r.readGameTime(),{hour:10,minute:0});f.time({hour:24,minute:0});assert.equal(r.readGameTime(),null);
 ped.heading=91;assert.equal(r.getBranchNpc('branch'),null);ped.heading=90;assert.equal(r.getBranchNpc('branch'),null);
 r.dispose();assert.deepEqual(f.destroyed,[ped]);r.dispose();assert.equal(f.destroyed.length,1);
});
test('partial registration rolls back exact owned entities, never destroys foreign replacement or existing pool entity',()=>{
 const raw=input();raw.locations.push(branch('second',20));const p=createSiteProfile(raw);
 let f;f=fixture(p,{createNpc:spec=>{if(spec.id==='second')throw Error('fixture');const ped={id:1,position:spec.point,dimension:spec.point.dimension,model:123,heading:90};f.peds.set(1,ped);f.created.push(ped);return ped;}});
 assert.equal(f.make(),null);assert.deepEqual(f.destroyed,f.created);
 const one=createSiteProfile(input()),g=fixture(one),r=g.make(),old=g.created[0],foreign={...old};g.peds.set(old.id,foreign);
 assert.equal(r.getBranchNpc('branch'),null);r.dispose();assert.deepEqual(g.destroyed,[]);assert.equal(g.peds.get(old.id),foreign);
 let h;const existing={id:7,position:point(0),dimension:0,model:123,heading:90};
 h=fixture(one,{createNpc:()=>existing});h.peds.set(7,existing);assert.equal(h.make(),null);assert.deepEqual(h.destroyed,[]);
});
test('unverified profile/adapter/clock fail before any allocation',()=>{
 const f=fixture(createSiteProfile(input()));
 assert.equal(createOwnedRegistry({profile:input(),nativeAccepted:true,adapter:f.adapter,readGameTime:()=>({hour:10,minute:0})}),null);
 assert.equal(createOwnedRegistry({profile:createSiteProfile(input()),nativeAccepted:false,adapter:f.adapter,readGameTime:()=>({hour:10,minute:0})}),null);
 f.time(null);assert.equal(f.make(),null);assert.equal(f.created.length,0);
});
test('model, exact native dimension and cleanup failure are not accepted or silently retried',()=>{
 const p=createSiteProfile(input()),bad=fixture(p,{resolveModel:()=>0});
 assert.equal(bad.make(),null);assert.equal(bad.created.length,0);
 const f=fixture(p),r=f.make();assert.equal(f.make(),null);
 const ped=f.created[0];ped.dimension=1;assert.equal(r.getBranchNpc('branch'),null);
 assert.equal(r.dispose(),true);
 let g;g=fixture(p,{destroyNpc:()=>{throw Error('fixture failure');}});
 const q=g.make();assert.ok(q);assert.equal(q.dispose(),false);assert.equal(q.getBranchNpc('branch'),null);
 assert.equal(g.make(),null);assert.equal(g.peds.size,1);
});
test('completed stale registry disposal cannot release a newer adapter owner or create duplicate live NPC',()=>{
 const f=fixture(createSiteProfile(input())),a=f.make();assert.ok(a);assert.equal(a.dispose(),true);
 const b=f.make();assert.ok(b);const current=b.getBranchNpc('branch');assert.ok(current);
 assert.equal(a.dispose(),true);assert.equal(f.make(),null);assert.equal(f.peds.size,1);
 assert.equal(f.peds.get(current.id),current);assert.equal(b.getBranchNpc('branch'),current);
 assert.equal(b.dispose(),true);assert.equal(f.peds.size,0);
});
test('failed cleanup remains quarantined until exact owner succeeds; stale dispose cannot clear replacement',()=>{
 const f=fixture(createSiteProfile(input())),a=f.make();a.dispose();
 const b=f.make(),ped=b.getBranchNpc('branch'),destroy=f.adapter.destroyNpc;
 f.adapter.destroyNpc=()=>{throw Error('fixture cleanup failure');};
 assert.equal(b.dispose(),false);assert.equal(a.dispose(),true);assert.equal(f.make(),null);assert.equal(f.peds.get(ped.id),ped);
 f.adapter.destroyNpc=destroy;assert.equal(b.dispose(),true);const c=f.make();assert.ok(c);
 assert.equal(b.dispose(),true);assert.equal(f.make(),null);assert.equal(f.peds.size,1);assert.equal(c.dispose(),true);
});
test('trusted preflight and cleanup callbacks cannot reenter a registry allocation for the same adapter',()=>{
 const f=fixture(createSiteProfile(input())),resolve=f.adapter.resolveModel;
 f.adapter.resolveModel=name=>{assert.equal(f.make(),null);return resolve(name);};
 const a=f.make();assert.ok(a);const destroy=f.adapter.destroyNpc;
 f.adapter.destroyNpc=ped=>{assert.equal(a.dispose(),false);assert.equal(f.make(),null);destroy(ped);};
 assert.equal(a.dispose(),true);assert.equal(f.peds.size,0);
});
