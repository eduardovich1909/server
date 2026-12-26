'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel');
const energy=require('../packages/rp/vehicles/electro');
const raw={version:'fixture-e1',models:[{model:'sultan',unit:'fixture-energy',tariffUnit:'fixture-package',unitsPerTariffUnit:1000,capacityUnits:5000}],
  stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,offers:[{model:'sultan',pricePerTariffUnit:'21'}]}]};
async function fixture(t){
  const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
  await migrate(c);await fuel.prepareFuel(c);const store=new Store(c),a=await store.create('alice','fixture-a','Анна','Зорина');
  const b=await store.create('bob','fixture-b','Борис','Денисов');
  async function own(owner,characterId,key){const {vehicle}=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});return {owner,characterId,vehicleId:vehicle.id};}
  const mine=await own('alice',a.id,'energy:a'),legacy=await own('alice',a.id,'energy:b'),foreign=await own('bob',b.id,'energy:c');
  await fuel.initialize(c,{...legacy,capacityMl:5000,initialMl:0});await energy.prepareElectro(c);await energy.prepareElectro(c);
  await applyCash(c,{owner:mine.owner,characterId:mine.characterId,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  const p={},identity={owner:mine.owner,characterId:mine.characterId},generation={};
  let selected=identity,d={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0},allowed=true,time=100;
  let proof={kind:'confirmed',revision:'fixture-observed',unit:'fixture-energy',tariffUnit:'fixture-package',unitsPerTariffUnit:1000,capacityUnits:5000,remainingUnits:500};
  const db={...c};const config={policy:raw,approvedDigest:energy.electroPolicyDigest(raw),nativeReadAccepted:true,garage:{observeDriver:()=>d},getIdentity:()=>selected,canCharge:()=>allowed,observeEnergy:()=>proof,verifyEnergy:()=>true,db,now:()=>time};
  return {c,db,p,mine,legacy,foreign,identity,config,host:energy.createElectroHost(config),driver:v=>d={...d,...v},selected:v=>selected=v,setProof:v=>proof={...proof,...v},allow:v=>allowed=v,time:v=>time=v};
}
test('explicit energy unit policy, digest, exact integer step and cash bound; no implicit liquid conversion',()=>{
  const digest=energy.electroPolicyDigest(raw),p=energy.createElectroPolicy(raw,digest);assert.ok(p);
  assert.equal(energy.createElectroPolicy(raw,'0'.repeat(64)),null);
  assert.equal(energy.electroPolicyDigest({...raw,models:[{...raw.models[0],unit:'ml'}]}),null);
  assert.deepEqual(energy.energyBounds(4500,1000,'21','100'),{headroomUnits:4500,stepUnits:1000,maxQuantityUnits:4000,maxCost:'84',full:false});
  assert.equal(energy.energyCost(4500,1000,'21'),null);assert.equal(energy.energyCost(4000,1000,'21'),'84');
  assert.deepEqual(energy.energyBounds(3000,1000,'20','19'),{headroomUnits:3000,stepUnits:50,maxQuantityUnits:950,maxCost:'19',full:false});
});
test('actual owned driver initialization, immutable energy only, exact nonredeemable estimate and reconnect',async t=>{
  const f=await fixture(t);assert.equal((await f.host.estimate(f.p,1000)).code,'uninitialized');
  const i=await f.host.initialize(f.p);assert.equal(i.code,'initialized');assert.equal(i.state.remainingUnits,500);assert.equal(i.state.current,false);
  assert.equal((await f.host.initialize(f.p)).code,'replayed');assert.equal(await fuel.readFuel(f.c,f.mine),null);
  assert.equal((await fuel.initialize(f.c,{...f.mine,capacityMl:5000,initialMl:0})).code,'conflict');
  await assert.rejects(f.c.query('INSERT INTO regal_vehicle_fuel(vehicle_id,capacity_ml,initial_ml,remaining_ml) VALUES($1,5000,0,0)',[f.mine.vehicleId]),/storage kind/i);
  const host=energy.createElectroHost(f.config),q=await host.estimate(f.p,4000);assert.equal(q.code,'estimated');assert.equal(q.expectedCost,'84');assert.equal(q.purchaseEnabled,false);assert.equal(q.unit,'fixture-energy');assert.equal(q.quantityMl,undefined);assert.equal(q.quoteId,undefined);
  assert.equal((await host.estimate(f.p,4500)).code,'bounds');assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
  await assert.rejects(f.c.query('UPDATE regal_vehicle_energy_storage SET initial_units=100'),/immutable/i);
  f.setProof({remainingUnits:400});assert.equal((await host.estimate(f.p,1000)).code,'stale');
  f.driver({vehicleId:f.legacy.vehicleId});assert.equal((await host.initialize(f.p)).code,'conflict');
  f.driver({vehicleId:f.foreign.vehicleId});assert.equal((await host.initialize(f.p)).code,'denied');
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_storage')).rows[0].n,1);
});
test('accepted evidence is mandatory; revoke after SQL insert rolls back and cannot claim initialization',async t=>{
  const f=await fixture(t);assert.throws(()=>energy.createElectroHost({...f.config,nativeReadAccepted:false}),/accepted/i);
  f.allow(false);assert.equal((await f.host.initialize(f.p)).code,'denied');f.allow(true);
  const tx=f.db.tx;f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_vehicle_energy_storage'))f.allow(false);return r;}}));
  assert.equal((await f.host.initialize(f.p)).code,'unknown');assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_storage')).rows[0].n,0);
  f.db.tx=tx;f.allow(true);assert.equal((await f.host.initialize(f.p)).code,'initialized');
  f.selected({...f.identity});assert.equal((await f.host.estimate(f.p,1000)).code,'denied');
});

test('lost initialization COMMIT response recovers same immutable historical initialization without repeating data',async t=>{
  const f=await fixture(t),tx=f.db.tx;
  f.db.tx=async fn=>{const result=await tx(fn);throw Error('lost COMMIT response');};
  assert.equal((await f.host.initialize(f.p)).code,'unknown');
  f.db.tx=tx;const host=energy.createElectroHost(f.config);
  assert.equal((await host.initialize(f.p)).code,'replayed');
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_storage')).rows[0].n,1);
  const altered={...raw,stations:[{...raw.stations[0],offers:[{model:'sultan',pricePerTariffUnit:'22'}]}]};
  const other=energy.createElectroHost({...f.config,policy:altered,approvedDigest:energy.electroPolicyDigest(altered)});
  assert.equal((await other.estimate(f.p,1000)).code,'conflict');
  const {vehicle}=await recordAcquisition(f.c,{owner:f.mine.owner,characterId:f.mine.characterId,model:'sultan',acquisitionKey:'energy:new'});
  f.driver({vehicleId:vehicle.id});assert.equal((await other.initialize(f.p)).code,'conflict');
});
test('explicit append-only consumption CAS and exact fresh estimate; increase/ABA denied',async t=>{
  const f=await fixture(t);await f.host.initialize(f.p);
  await energy.prepareElectroUsage(f.c);await energy.prepareElectroUsage(f.c);
  const host=energy.createElectroHost({...f.config,usageObservations:true,verifyConsumption:()=>true});
  assert.deepEqual(await host.readUsage(f.p),{code:'observed',state:{kind:'energy',policyVersion:'fixture-e1',unit:'fixture-energy',tariffUnit:'fixture-package',unitsPerTariffUnit:1000,capacityUnits:5000,remainingUnits:500,revision:'0',current:false}});
  f.setProof({revision:'fixture-used-1',remainingUnits:300});
  assert.equal((await host.estimate(f.p,1000)).code,'stale');
  const added=await host.observeUsage(f.p,'0');assert.equal(added.code,'recorded');assert.equal(added.state.revision,'1');assert.equal(added.state.remainingUnits,300);
  assert.equal((await host.observeUsage(f.p,'0')).code,'stale');
  assert.equal((await host.observeUsage(f.p,'1')).code,'unchanged');
  assert.equal((await host.estimate(f.p,4000)).expectedCost,'84');
  assert.equal((await f.host.estimate(f.p,1000)).code,'stale');
  f.setProof({revision:'fixture-used-2',remainingUnits:400});assert.equal((await host.observeUsage(f.p,'1')).code,'increase');
  f.setProof({revision:'fixture-observed',remainingUnits:100});assert.equal((await host.observeUsage(f.p,'1')).code,'conflict');
  f.setProof({revision:'fixture-used-2',remainingUnits:0});assert.equal((await host.observeUsage(f.p,'1')).state.remainingUnits,0);
  await assert.rejects(f.c.query('UPDATE regal_vehicle_energy_usage SET remaining_units=100'),/immutable/i);
  await assert.rejects(f.c.query('INSERT INTO regal_vehicle_energy_usage(vehicle_id,revision,previous_revision,native_revision,previous_units,remaining_units,consumed_units) VALUES($1,4,3,$2,0,0,0)',[f.mine.vehicleId,'fixture-gap']),/chain mismatch/i);
  await assert.rejects(f.c.query('DELETE FROM regal_vehicle_energy_usage'),/immutable/i);
  f.setProof({revision:'fixture-observed',remainingUnits:500});assert.equal((await f.host.estimate(f.p,1000)).code,'stale');
  assert.equal((await f.c.query('SELECT initial_units FROM regal_vehicle_energy_storage')).rows[0].initial_units,500);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
});
test('usage evidence must be independently accepted, loss after insert rolls back, lost COMMIT read recovers exact latest',async t=>{
  const f=await fixture(t);await f.host.initialize(f.p);await energy.prepareElectroUsage(f.c);
  const config={...f.config,usageObservations:true,verifyConsumption:()=>true};
  assert.throws(()=>energy.createElectroHost({...config,verifyConsumption:null}),/accepted/i);
  const host=energy.createElectroHost(config),tx=f.db.tx;f.setProof({revision:'fixture-used',remainingUnits:200});
  assert.equal((await energy.createElectroHost({...config,verifyConsumption:()=>false}).observeUsage(f.p,'0')).code,'unavailable');
  f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_vehicle_energy_usage'))f.allow(false);return r;}}));
  assert.equal((await host.observeUsage(f.p,'0')).code,'unknown');
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_energy_usage')).rows[0].n,0);
  f.allow(true);f.db.tx=async fn=>{await tx(fn);throw Error('lost COMMIT');};
  assert.equal((await host.observeUsage(f.p,'0')).code,'unknown');f.db.tx=tx;
  const fresh=energy.createElectroHost(config);assert.equal((await fresh.readUsage(f.p)).state.revision,'1');
  assert.equal((await fresh.observeUsage(f.p,'0')).code,'stale');assert.equal((await fresh.estimate(f.p,4000)).code,'estimated');
});
