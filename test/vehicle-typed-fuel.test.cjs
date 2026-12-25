'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createTypedFuelPolicy,createTypedFuelQuotes}=require('../packages/rp/vehicles/typed-fuel-quotes');
function config(){
  return {catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture',
    fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'?'21':type==='Plus'?'20':null}))}],
    models:[{model:'sultan',name:'Fixture vehicle',manufacturerLogoKey:'fixture',recommendedFuel:'Regular'},
      {model:'electric',name:'Fixture EV',manufacturerLogoKey:'fixture',recommendedFuel:'Electro'}]},
    locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],
    policy:{version:'fixture-v1',models:[{model:'sultan',storage:'legacy-liquid-ml',eligibleTypes:['Plus']},
      {model:'electric',storage:'electro-unconfigured',eligibleTypes:[]}],
      stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'},{type:'Plus',pricePerLitre:'20'}]}]}};
}
function fixture(options={}){
  const p={},identity=Object.freeze({owner:'alice',characterId:'1'}),generation={};
  const original={identity,generation,vehicleId:'2',position:{x:1,y:2,z:3},dimension:0};
  let d=original,time=100,owned={id:'2',model:'sultan',label:'Fixture'},fuel={capacityMl:5000,remainingMl:500},amount='100',reads=0;
  const db={async query(sql,params){
    reads++;
    if(sql.includes('FROM regal_owned_vehicles')){assert.deepEqual(params,['1','alice','2']);return {rows:owned?[owned]:[]};}
    if(sql.includes('FROM regal_vehicle_fuel')){assert.deepEqual(params,['alice','1','2']);return {rows:fuel?[fuel]:[]};}
    if(sql.includes('FROM regal_characters')){assert.deepEqual(params,['alice','1']);return {rows:amount===null?[]:[{amount}]};}
    throw Error('unexpected SQL');
  }};
  const quotes=createTypedFuelQuotes({...config(),db,readDriver:()=>d,now:()=>time,...options});
  return {p,quotes,db,original,reads:()=>reads,driver:v=>d=v,time:v=>time=v,owned:v=>owned=v,fuel:v=>fuel=v,amount:v=>amount=v};
}
test('explicit immutable allow-lists distinguish recommended, eligible and unknown; no electro units or inferred prices',()=>{
  const c=config(),policy=createTypedFuelPolicy(c);
  assert.ok(policy&&Object.isFrozen(policy));
  assert.deepEqual(policy.read('fixture','sultan','Regular'),{recommended:true,eligible:false,pricePerLitre:null,storage:'legacy-liquid-ml'});
  assert.deepEqual(policy.read('fixture','sultan','Plus'),{recommended:false,eligible:true,pricePerLitre:'20',storage:'legacy-liquid-ml'});
  assert.deepEqual(policy.read('fixture','electric','Electro'),{recommended:true,eligible:false,pricePerLitre:null,storage:'electro-unconfigured'});
  assert.deepEqual(policy.read('fixture','unknown','Plus'),{recommended:null,eligible:false,pricePerLitre:null,storage:null});
  c.policy.models[0].eligibleTypes.push('Regular');c.policy.stations[0].offers[1].pricePerLitre='999';
  assert.equal(policy.read('fixture','sultan','Regular').eligible,false);
  assert.equal(policy.read('fixture','sultan','Plus').pricePerLitre,'20');
  for(const change of [
    c=>c.policy.models[0].eligibleTypes.push('Electro'),c=>c.policy.models[0].eligibleTypes.push('Plus'),
    c=>c.policy.models[0].model='unknown',c=>c.policy.models[1].storage='legacy-liquid-ml',
    c=>c.policy.stations[0].offers[0].pricePerLitre='1',c=>c.policy.stations[0].offers.push({type:'Electro',pricePerLitre:'1'}),
    c=>c.policy.stations[0].offers.push({type:'Premium',pricePerLitre:'1'}),c=>c.policy.version='',
    c=>c.policy.stations[0].stationId='unknown'
  ]){const x=config();change(x);assert.equal(createTypedFuelPolicy(x),null);}
});
test('explicit typed quote uses actual owned driver and exact money/quantity; no mutation/settlement token',async()=>{
  const f=fixture(),q=await f.quotes.issue(f.p,'Plus',1150);
  assert.equal(q.code,'quoted');assert.equal(q.type,'Plus');assert.equal(q.recommended,false);
  assert.equal(q.pricePerLitre,'20');assert.equal(q.expectedCost,'23');
  assert.deepEqual(q.bounds,{headroomMl:4500,stepMl:50,maxQuantityMl:4500,maxCost:'90',full:true});
  assert.equal(q.purchaseEnabled,false);assert.equal(q.operationKey,undefined);assert.equal(q.owner,undefined);
  assert.equal(f.quotes.pay,undefined);assert.equal((await f.quotes.validate(f.p,q.quoteId)).code,'quoted');
  assert.equal((await f.quotes.validate({},q.quoteId)).code,'denied');
  f.amount('99');assert.equal((await f.quotes.validate(f.p,q.quoteId)).code,'stale');
  assert.equal((await f.quotes.validate(f.p,q.quoteId)).code,'denied');
});
test('missing/ineligible case denied, actual storage and money bound enforced, stale quote revoked across SQL waits',async()=>{
  const f=fixture();
  assert.deepEqual(await f.quotes.issue(f.p,'Electro',1000),{code:'invalid'});
  assert.deepEqual(await f.quotes.issue(f.p,'Plus',1000,'20'),{code:'invalid'});
  assert.equal(f.reads(),0);
  assert.equal((await f.quotes.issue(f.p,'Regular',1000)).code,'ineligible');
  f.owned({id:'2',model:'unknown',label:'Unknown'});assert.equal((await f.quotes.issue(f.p,'Plus',1000)).code,'ineligible');
  f.owned({id:'2',model:'electric',label:'EV'});assert.equal((await f.quotes.issue(f.p,'Plus',1000)).code,'ineligible');
  f.owned({id:'2',model:'sultan',label:'Fixture'});f.fuel(null);assert.equal((await f.quotes.issue(f.p,'Plus',1000)).code,'uninitialized');
  f.fuel({capacityMl:5000,remainingMl:500});f.amount('1');
  assert.equal((await f.quotes.issue(f.p,'Plus',1000)).code,'bounds');
  assert.equal((await f.quotes.issue(f.p,'Plus',51)).code,'bounds');
  for(const boundary of [1,2,3])for(const revoke of [g=>g.driver({...g.original,generation:{}}),g=>g.driver(null),g=>g.time(30100),g=>g.quotes.close(g.p)]){
    const g=fixture(),query=g.db.query;let calls=0;
    g.db.query=async(...args)=>{const out=await query(...args);if(++calls===boundary)revoke(g);return out;};
    assert.equal((await g.quotes.issue(g.p,'Plus',1000)).code,'denied');
  }
});
test('quote expiry, replacement and actual changed tank require explicit fresh quote',async()=>{
  const f=fixture(),a=await f.quotes.issue(f.p,'Plus',1000),b=await f.quotes.issue(f.p,'Plus',500);
  assert.notEqual(a.quoteId,b.quoteId);assert.equal((await f.quotes.validate(f.p,a.quoteId)).code,'denied');
  f.fuel({capacityMl:5000,remainingMl:600});assert.equal((await f.quotes.validate(f.p,b.quoteId)).code,'stale');
  const c=await f.quotes.issue(f.p,'Plus',500);f.time(30100);assert.equal((await f.quotes.validate(f.p,c.quoteId)).code,'denied');
});
test('validation itself rechecks current driver and excludes concurrent reads',async()=>{
  const f=fixture(),q=await f.quotes.issue(f.p,'Plus',1000),query=f.db.query;let unblock;
  f.db.query=(...args)=>new Promise(resolve=>{unblock=()=>resolve(query(...args));});
  const pending=f.quotes.validate(f.p,q.quoteId);
  assert.equal((await f.quotes.validate(f.p,q.quoteId)).code,'busy');
  assert.equal((await f.quotes.issue(f.p,'Plus',500)).code,'busy');
  f.driver({...f.original,identity:{...f.original.identity}});f.db.query=query;unblock();
  assert.equal((await pending).code,'denied');
  assert.equal((await f.quotes.validate(f.p,q.quoteId)).code,'denied');
});
