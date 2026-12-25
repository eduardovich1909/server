'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {refuelBounds,refuelCost}=require('../packages/rp/vehicles/fuel');
const {FUEL_TYPES,createFuelCatalog}=require('../packages/rp/vehicles/fuel-profile');
test('exact liquid quantity bounds use gcd step, headroom and affordable amount without rounding',()=>{
  assert.deepEqual(refuelBounds(4500,'21','1000'),{headroomMl:4500,stepMl:1000,maxQuantityMl:4000,maxCost:'84',full:false});
  assert.deepEqual(refuelBounds(4000,'21','84'),{headroomMl:4000,stepMl:1000,maxQuantityMl:4000,maxCost:'84',full:true});
  assert.deepEqual(refuelBounds(4500,'20','23'),{headroomMl:4500,stepMl:50,maxQuantityMl:1150,maxCost:'23',full:false});
  assert.deepEqual(refuelBounds(15,'125','100'),{headroomMl:15,stepMl:8,maxQuantityMl:8,maxCost:'1',full:false});
  for(const [headroom,price,balance] of [[0,'21','100'],[1000,'21','0'],[500,'21','100'],[5000,'21','20']]){
    const b=refuelBounds(headroom,price,balance);assert.equal(b.maxQuantityMl,0);assert.equal(b.maxCost,'0');assert.equal(b.full,false);
  }
  assert.deepEqual(refuelBounds(2147483647,'9007199254740991','9007199254740991'),{headroomMl:2147483647,stepMl:1000,maxQuantityMl:1000,maxCost:'9007199254740991',full:false});
  for(const args of [[-1,'1','1'],['10','1','1'],[2147483648,'1','1'],[1,'01','1'],[1,'0','1'],[1,'1','01'],[1,'1','9007199254740992'],[1,'1',null],[1,'1',10],[1,'1','1\n']])assert.equal(refuelBounds(...args),null);
});
test('bounds always choose largest valid exact affordable quantity',()=>{
  for(const price of [1,3,8,20,21,125,999,1000,1001])for(const headroom of [0,5,999,1000,4500,9999])for(const money of [0,1,20,84,1234]){
    const b=refuelBounds(headroom,String(price),String(money));
    assert.ok(b.maxQuantityMl<=headroom&&b.maxQuantityMl%b.stepMl===0);
    if(b.maxQuantityMl)assert.equal(b.maxCost,refuelCost(b.maxQuantityMl,String(price)));
    assert.ok(BigInt(b.maxCost)<=BigInt(money));
    const next=b.maxQuantityMl+b.stepMl;
    assert.ok(next>headroom||BigInt(refuelCost(next,String(price)))>BigInt(money));
    assert.equal(b.full,b.maxQuantityMl>0&&b.maxQuantityMl===headroom);
  }
});
const facilities=()=>[
  {type:'Regular',available:true,pricePerLitre:'21'},
  {type:'Plus',available:true,pricePerLitre:null},
  {type:'Premium',available:false,pricePerLitre:null},
  {type:'Diesel',available:false,pricePerLitre:null},
  {type:'Electro',available:true,pricePerLitre:null}
];
const station=(overrides={})=>({id:'fixture-station',name:'Fixture Station',displayNumber:1,logoKey:'fixture_station',fuels:facilities(),...overrides});
const model=(overrides={})=>({model:'fixture_model',name:'Fixture Vehicle',manufacturerLogoKey:'fixture_maker',recommendedFuel:'Regular',...overrides});
test('explicit five-type catalog, defensive copies and exact model lookup, no purchase entitlement',()=>{
  assert.deepEqual(FUEL_TYPES,['Regular','Plus','Premium','Diesel','Electro']);
  assert.ok(Object.isFrozen(FUEL_TYPES));
  const raw={stations:[station()],models:[model()]},catalog=createFuelCatalog(raw);
  assert.ok(catalog);
  raw.stations[0].name='changed';raw.stations[0].fuels[0].pricePerLitre='999';raw.models[0].recommendedFuel='Diesel';
  const r=catalog.read('fixture-station','fixture_model');
  assert.equal(r.station.name,'Fixture Station');assert.equal(r.station.fuels[0].pricePerLitre,'21');
  assert.equal(r.station.fuels[4].pricePerLitre,null);assert.equal(r.vehicle.recommendedFuel,'Regular');
  assert.ok(Object.isFrozen(r.station)&&Object.isFrozen(r.station.fuels)&&Object.isFrozen(r.station.fuels[0])&&Object.isFrozen(r.vehicle));
  assert.equal(r.purchase,undefined);assert.equal(catalog.read('unknown','fixture_model'),null);
  assert.equal(catalog.read('fixture-station','unknown').vehicle,null);
  assert.equal(catalog.read('fixture-station','fixture_model').vehicle.model,'fixture_model');
});
test('reject ambiguous profiles, guessed/unavailable/electric tariffs and unsafe keys',()=>{
  for(const s of [station({name:''}),station({logoKey:'../logo.svg'}),station({displayNumber:2}),station({id:'bad\n'}),
    station({fuels:facilities().slice(0,4)}),station({fuels:[...facilities().slice(0,4),facilities()[0]]}),
    station({fuels:facilities().map(f=>f.type==='Electro'?{...f,pricePerLitre:'1'}:f)}),
    station({fuels:facilities().map(f=>f.type==='Premium'?{...f,pricePerLitre:'1'}:f)}),
    station({fuels:facilities().map(f=>f.type==='Regular'?{...f,pricePerLitre:'01'}:f)})])
    assert.equal(createFuelCatalog({stations:[s],models:[model()]}),null);
  for(const m of [model({recommendedFuel:'Gas'}),model({model:'bad\n'}),model({manufacturerLogoKey:'https://x.y/logo'}),model({name:'\u0000'})])
    assert.equal(createFuelCatalog({stations:[station()],models:[m]}),null);
  assert.equal(createFuelCatalog({stations:[station(),station({displayNumber:2})],models:[model()]}),null);
  assert.equal(createFuelCatalog({stations:[station(),station({id:'other',displayNumber:3})],models:[model()]}),null);
  assert.equal(createFuelCatalog({stations:[station()],models:[model(),model()]}),null);
  assert.ok(createFuelCatalog({stations:[station({displayNumber:2}),station({id:'other',displayNumber:1})],models:[model({recommendedFuel:'Electro'})]}));
});
