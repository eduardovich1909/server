'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateOperatorFuelProfile}=require('../packages/rp/vehicles/fuel-operator-profile');
const {createFuelCatalog}=require('../packages/rp/vehicles/fuel-profile');
const {createTypedFuelPolicy}=require('../packages/rp/vehicles/typed-fuel-quotes');
const {createLiquidPolicy}=require('../packages/rp/vehicles/typed-fuel-contents');
const clone=o=>JSON.parse(JSON.stringify(o));
function fixture(){
  const station={id:'fixture',name:'Fixture only',displayNumber:1,logoKey:'fixture_station',
    fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'||type==='Plus'?'21':null}))};
  const location={id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4};
  const model={model:'sultan',name:'Fixture car',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular'};
  const electro={model:'fixture_ev',name:'Fixture EV',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Electro'};
  const raw={catalog:{stations:[station],models:[model,electro]},locations:[location],
    policy:{version:'fixture-v1',models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Plus']},{model:'fixture_ev',storage:'electro-unconfigured',eligibleTypes:[]}],
      stations:[{stationId:'fixture',offers:[{type:'Plus',pricePerLitre:'21'}]}]},
    liquidPolicy:{version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular','Plus']}]}};
  const approvals={version:'fixture-v1',stations:[{station:clone(station),location:clone(location)}],
    models:[{vehicle:clone(model),storage:'liquid-ml',types:['Plus','Regular']},{vehicle:clone(electro),storage:'electro-unconfigured',types:[]}],
    assets:[{key:'fixture_station',kind:'station-logo',sha256:'a'.repeat(64)},{key:'fixture_maker',kind:'manufacturer-logo',sha256:'b'.repeat(64)}],
    registeredModels:['sultan','fixture_ev']};
  return {raw,approvals};
}
test('explicit independently approved candidate preserves exact crossrefs and cannot activate native',()=>{
  const {raw,approvals}=fixture(),r=validateOperatorFuelProfile(raw,approvals);
  assert.equal(r.code,'candidate');assert.equal(r.nativeReady,false);assert.equal(r.activationAllowed,false);assert.equal(r.config.nativeReadAccepted,false);
  assert.ok(createFuelCatalog(r.config.catalog));
  assert.ok(createTypedFuelPolicy({catalog:r.config.catalog,policy:r.config.policy},'typed-liquid-ml'));
  assert.ok(createLiquidPolicy(r.config.liquidPolicy));
  assert.ok(Object.isFrozen(r.config)&&Object.isFrozen(r.config.catalog.stations[0].fuels[0])&&Object.isFrozen(r.config.locations[0].point)&&Object.isFrozen(r.config.assets[0]));
  raw.locations[0].point.x=500;raw.catalog.models[0].manufacturerLogoKey='changed';approvals.assets[0].sha256='changed';
  assert.equal(r.config.locations[0].point.x,1);assert.equal(r.config.catalog.models[0].manufacturerLogoKey,'fixture_maker');assert.equal(r.config.assets[0].sha256,'a'.repeat(64));
  assert.equal(r.config.db,undefined);assert.equal(r.config.readDriver,undefined);
});
test('missing authority, unknown real asset, mismatched approved display/name/location/model/rate fail closed',()=>{
  const f=fixture();assert.equal(validateOperatorFuelProfile(f.raw).code,'invalid');
  assert.equal(validateOperatorFuelProfile(undefined,f.approvals).code,'invalid');
  for(const change of [
    x=>x.raw.catalog.stations[0].name='Different',x=>x.raw.catalog.stations[0].logoKey='other',x=>x.raw.catalog.stations[0].displayNumber=2,
    x=>x.raw.locations[0].point.x=99,x=>x.raw.locations[0].point.dimension=1,x=>x.raw.locations[0].radius=3,
    x=>x.raw.catalog.models[0].manufacturerLogoKey='other',x=>x.raw.catalog.models[0].recommendedFuel='Plus',
    x=>x.raw.catalog.stations[0].fuels[0].pricePerLitre='999',x=>x.approvals.assets.pop(),
    x=>x.approvals.assets[0].kind='manufacturer-logo',x=>x.approvals.assets[0].sha256='fake',x=>x.approvals.registeredModels.pop(),
    x=>x.raw.nativeReadAccepted=true,x=>x.raw.locations[0].pricePerLitre='99',x=>x.approvals.models[0].approved=true
  ]){const x=fixture();change(x);const r=validateOperatorFuelProfile(x.raw,x.approvals);assert.equal(r.code,'invalid');assert.equal(r.config,undefined);}
});
test('same explicit version, exact complete model/station crossrefs, no typed sale exceeding durable allow-list or Electro',()=>{
  for(const change of [
    x=>x.raw.policy.version='changed',x=>x.raw.liquidPolicy.version='changed',x=>x.approvals.version='changed',
    x=>x.raw.policy.models.pop(),x=>x.raw.policy.stations.pop(),x=>x.raw.liquidPolicy.models[0].types=['Plus'],
    x=>x.raw.liquidPolicy.models[0].types.push('Diesel'),x=>x.raw.policy.models[0].eligibleTypes=['Diesel'],
    x=>x.raw.policy.models[1].eligibleTypes=['Electro'],x=>x.raw.policy.stations[0].offers.push({type:'Electro',pricePerLitre:'1'}),
    x=>x.raw.policy.stations[0].offers[0].pricePerLitre='1',x=>x.approvals.stations.push(x.approvals.stations[0]),
    x=>x.approvals.models[0].types=['Regular'],x=>x.approvals.assets.push(x.approvals.assets[0])
  ]){const x=fixture();change(x);assert.equal(validateOperatorFuelProfile(x.raw,x.approvals).code,'invalid');}
});
test('approval ordering is not authority; explicit unknown offer is kept unavailable to purchase, recommendation need not be offered',()=>{
  const x=fixture();x.approvals.models.reverse();x.approvals.stations[0].station.fuels.reverse();
  x.raw.policy.stations[0].offers=[];
  const r=validateOperatorFuelProfile(x.raw,x.approvals);assert.equal(r.code,'candidate');
  const policy=createTypedFuelPolicy({catalog:r.config.catalog,policy:r.config.policy},'typed-liquid-ml');
  assert.equal(policy.read('fixture','sultan','Regular').recommended,true);assert.equal(policy.read('fixture','sultan','Plus').eligible,false);
  assert.equal(r.config.catalog.stations[0].fuels[4].pricePerLitre,null);
});
