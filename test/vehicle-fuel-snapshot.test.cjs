'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFuelSnapshot}=require('../packages/rp/vehicles/fuel-snapshot');
const fuels=()=>['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'?'21':type==='Plus'?'20':null}));
const config=()=>({catalog:{stations:[{id:'fixture',name:'Fixture station',displayNumber:1,logoKey:'fixture_logo',fuels:fuels()}],
  models:[{model:'sultan',name:'Fixture vehicle',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular'}]},
  locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}]});
function fixture(overrides={}){
  const p={},identity=Object.freeze({owner:'alice',characterId:'1'}),generation={};
  const original={identity,generation,vehicleId:'2',position:{x:1,y:2,z:3},dimension:0};
  let d=original,time=100,owned={id:'2',model:'sultan',label:'Owned label'},fuel={capacityMl:5000,remainingMl:500},amount='100',reads=0;
  const db={async query(sql,params){
    reads++;
    if(sql.includes('FROM regal_owned_vehicles')){assert.deepEqual(params,['1','alice','2']);return {rows:owned?[owned]:[]};}
    if(sql.includes('FROM regal_vehicle_fuel')){assert.deepEqual(params,['alice','1','2']);return {rows:fuel?[fuel]:[]};}
    if(sql.includes('FROM regal_characters')){assert.deepEqual(params,['alice','1']);return {rows:amount===null?[]:[{amount}]};}
    throw Error('unexpected SQL');
  }};
  const snapshot=createFuelSnapshot({...config(),db,readDriver:()=>d,now:()=>time,...overrides});
  return {p,snapshot,db,original,reads:()=>reads,driver:v=>d=v,time:v=>time=v,owned:v=>owned=v,fuel:v=>fuel=v,amount:v=>amount=v};
}
test('snapshot is scoped to current owned driver, real SQL metadata/fuel/cash, exact recommended liquid bounds; no purchase',async()=>{
  const f=fixture(),r=await f.snapshot.read(f.p);
  assert.equal(r.code,'ready');assert.deepEqual(r.station,{name:'Fixture station',displayNumber:1,logoKey:'fixture_logo'});
  assert.deepEqual(r.vehicle,{name:'Fixture vehicle',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular'});
  assert.deepEqual(r.tank,{capacityMl:5000,remainingMl:500});assert.equal(r.balance,'100');assert.equal(r.purchaseEnabled,false);
  assert.deepEqual(r.fuels[0],{type:'Regular',available:true,pricePerLitre:'21',recommended:true,bounds:{headroomMl:4500,stepMl:1000,maxQuantityMl:4000,maxCost:'84',full:false}});
  assert.deepEqual(r.fuels[1],{type:'Plus',available:true,pricePerLitre:'20',recommended:false,bounds:null});
  assert.deepEqual(r.fuels[4],{type:'Electro',available:true,pricePerLitre:null,recommended:false,bounds:null});
  assert.equal(r.vehicleId,undefined);assert.equal(r.owner,undefined);assert.equal(r.station.id,undefined);assert.equal(r.vehicle.model,undefined);
  assert.equal(f.reads(),3);
});
test('unknown model, missing tank and zero cash remain distinct; Electro never exposes liquid tank',async()=>{
  const f=fixture();f.owned({id:'2',model:'unknown',label:'Real owned label'});
  let r=await f.snapshot.read(f.p);assert.deepEqual(r.vehicle,{name:'Real owned label',manufacturerLogoKey:null,recommendedFuel:null});
  assert.equal(r.tank,null);assert.ok(r.fuels.every(x=>x.bounds===null&&x.recommended===null));
  f.owned({id:'2',model:'sultan',label:'Owned label'});f.fuel(null);
  r=await f.snapshot.read(f.p);assert.equal(r.tank,null);assert.equal(r.fuels[0].bounds,null);
  f.fuel({capacityMl:5000,remainingMl:500});f.amount('0');r=await f.snapshot.read(f.p);assert.equal(r.balance,'0');assert.equal(r.fuels[0].bounds.maxQuantityMl,0);
  f.amount(null);assert.deepEqual(await f.snapshot.read(f.p),{code:'unavailable'});
  const cfg=config();cfg.catalog.models[0].recommendedFuel='Electro';
  const g=fixture(cfg);r=await g.snapshot.read(g.p);assert.equal(r.vehicle.recommendedFuel,'Electro');assert.equal(r.tank,null);assert.ok(r.fuels.every(x=>x.bounds===null));assert.equal(r.fuels[4].recommended,true);
});
test('configuration must cover exactly catalog stations with valid nonoverlapping geometry, no price required',()=>{
  for(const locations of [[],[{id:'unknown',point:{x:1,y:2,z:3,dimension:0},radius:4}],[{id:'fixture',point:{x:1,y:2,z:3,dimension:-1},radius:4}]]){
    assert.throws(()=>fixture({locations}),/Invalid fuel snapshot/);
  }
  const cfg=config();cfg.catalog.stations.push({...cfg.catalog.stations[0],id:'other',displayNumber:2});
  cfg.locations.push({id:'other',point:{x:2,y:2,z:3,dimension:0},radius:4});
  assert.throws(()=>fixture(cfg),/Invalid fuel snapshot/);
});
test('no reads on malformed calls, missing driver, wrong dimension/out of range; no stale response after any awaited query',async()=>{
  const f=fixture();assert.deepEqual(await f.snapshot.read(f.p,'fixture'),{code:'invalid'});
  for(const d of [null,{...f.original,dimension:1},{...f.original,position:{x:9,y:2,z:3}}]){
    f.driver(d);assert.deepEqual(await f.snapshot.read(f.p),{code:'denied'});
  }
  assert.equal(f.reads(),0);
  for(const boundary of [1,2,3])for(const revoke of [g=>g.driver({...g.original,identity:{...g.original.identity}}),g=>g.driver({...g.original,generation:{}}),g=>g.driver({...g.original,vehicleId:'3'}),g=>g.driver(null),g=>g.driver({...g.original,dimension:1}),g=>g.time(8100),g=>g.snapshot.close(g.p)]){
    const g=fixture(),query=g.db.query;let count=0;
    g.db.query=async(...args)=>{const result=await query(...args);if(++count===boundary)revoke(g);return result;};
    assert.deepEqual(await g.snapshot.read(g.p),{code:'denied'});assert.equal(g.reads(),boundary);
  }
});
test('bounded concurrent reads, lost owner, failure, no stale or fabricated values',async()=>{
  const f=fixture(),query=f.db.query;let unblock;
  f.db.query=(...args)=>new Promise(resolve=>{unblock=()=>resolve(query(...args));});
  const pending=f.snapshot.read(f.p);assert.deepEqual(await f.snapshot.read(f.p),{code:'busy'});
  f.db.query=query;unblock();assert.equal((await pending).code,'ready');
  f.owned(null);assert.deepEqual(await f.snapshot.read(f.p),{code:'denied'});
  f.db.query=async()=>{throw Error('private storage detail');};assert.deepEqual(await f.snapshot.read(f.p),{code:'unavailable'});
});
test('typed old stored tank policy gives actual tank and explicit active quote policy with no bounds',async()=>{
 const f=fixture(),cfg=config(),{createTypedFuelSnapshot}=require('../packages/rp/vehicles/fuel-snapshot');
 f.fuel({liquidType:'Regular',policyVersion:'old-v1',capacityMl:5000,remainingMl:500});
 const read=createTypedFuelSnapshot({...cfg,db:f.db,readDriver:()=>f.original,now:()=>100,
 policy:{version:'current-v2',models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Regular']}],
 stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'},{type:'Plus',pricePerLitre:'20'}]}]}});
 const snapshot=await read.read(f.p);assert.equal(snapshot.code,'ready');assert.equal(snapshot.quotePolicyVersion,'current-v2');
 assert.deepEqual(snapshot.tank,{kind:'typed',type:'Regular',policyVersion:'old-v1',capacityMl:5000,remainingMl:500});
 assert.equal(snapshot.fuels[0].eligible,true);assert.equal(snapshot.fuels[0].bounds,null);assert.equal(snapshot.fuels[0].canQuote,false);
 const normalized=require('../client_packages/regal/refuel/view').normalizeSnapshot(snapshot);assert.ok(normalized);
 assert.deepEqual(normalized.tank,snapshot.tank);assert.equal(normalized.fuels[0].bounds,null);
});
