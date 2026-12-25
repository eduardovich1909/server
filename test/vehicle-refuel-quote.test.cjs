'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeStations,createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
const station=(overrides={})=>({id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20',...overrides});
function fixture(overrides={}){
  const player={},identity=Object.freeze({owner:'alice',characterId:'1'}),generation={};
  let time=100,driver={identity,generation,vehicleId:'1',position:{x:1,y:2,z:3},dimension:0};
  let state={capacityMl:5000,remainingMl:500},reads=0;
  const db={async query(sql,params){reads++;assert.match(sql,/FROM regal_vehicle_fuel/);assert.deepEqual(params,['alice','1','1']);return {rows:state?[state]:[]};}};
  const quotes=createRefuelQuotes({stations:[station()],readDriver:()=>driver,db,now:()=>time,...overrides});
  return {player,identity,generation,quotes,db,setDriver:v=>driver=v,driver:()=>driver,setTime:v=>time=v,setState:v=>state=v,reads:()=>reads};
}
test('station configuration is explicit, immutable and rejects invalid or overlapping stations',()=>{
  const raw=station(),normalized=normalizeStations([raw]);assert.deepEqual(normalized,[raw]);
  raw.point.x=100;raw.pricePerLitre='999';assert.equal(normalized[0].point.x,1);assert.equal(normalized[0].pricePerLitre,'20');
  assert.ok(Object.isFrozen(normalized)&&Object.isFrozen(normalized[0])&&Object.isFrozen(normalized[0].point));
  for(const invalid of [undefined,[],[station({pricePerLitre:'0'})],[station({pricePerLitre:'01'})],[station({pricePerLitre:'9007199254740992'})],
    [station({pricePerLitre:20})],[station({id:'fixture\n'})],[station({radius:Infinity})],[station({radius:0})],
    [station({point:{x:NaN,y:2,z:3,dimension:0}})],[station({point:{x:1,y:2,z:3,dimension:-1}})],
    [station(),station({point:{x:100,y:2,z:3,dimension:0}})],[station(),station({id:'other',point:{x:9,y:2,z:3,dimension:0}})]])
    assert.equal(normalizeStations(invalid),null);
  assert.ok(normalizeStations([station(),station({id:'other',point:{x:1,y:2,z:3,dimension:1}})]));
});
test('quote is scoped to the current driver, exact price and fuel headroom; one-time claim only',async()=>{
  const f=fixture(),{quotes:q,player:p}=f;
  assert.equal(q.available(p),'fixture');
  assert.deepEqual(await q.issue(p,'fixture',1001),{code:'invalid'}); // fractional dollars
  assert.deepEqual(await q.issue(p,'fixture',5000),{code:'capacity'});
  const result=await q.issue(p,'fixture',1500);
  assert.equal(result.code,'quoted');assert.match(result.quoteId,/^[0-9a-f]{32}$/);
  assert.equal(result.expectedCost,'30');assert.equal(result.pricePerLitre,'20');assert.equal(result.quantityMl,1500);
  assert.equal(result.owner,undefined);assert.equal(result.generation,undefined);
  assert.equal(q.claim({},result.quoteId),null);assert.equal(q.claim(p,'a'.repeat(32)),null);
  const claim=q.claim(p,result.quoteId);assert.ok(claim);assert.deepEqual(claim.terms,{owner:'alice',characterId:'1',vehicleId:'1',
    stationId:'fixture',quantityMl:1500,pricePerLitre:'20',expectedCost:'30',operationKey:'refuel:station:'+result.quoteId});
  assert.ok(Object.isFrozen(claim.terms));assert.equal(claim.current(),true);
  assert.equal(q.claim(p,result.quoteId),null);q.close(p);assert.equal(claim.current(),false);
});
test('unknown state, no driver, foreign dimension and wrong station fail closed',async()=>{
  const f=fixture(),{quotes:q,player:p}=f;
  assert.deepEqual(await q.issue(p,'missing',1000),{code:'invalid'});assert.equal(f.reads(),0);
  const d=f.driver();f.setDriver(null);assert.equal(q.available(p),null);assert.deepEqual(await q.issue(p,'fixture',1000),{code:'denied'});
  for(const bad of [{...d,dimension:1},{...d,position:{x:6,y:2,z:3}},{...d,identity:{owner:'alice',characterId:'1\n'}},{...d,vehicleId:'2\n'}]){
    f.setDriver(bad);assert.equal(q.available(p),null);assert.deepEqual(await q.issue(p,'fixture',1000),{code:'denied'});
  }
  assert.equal(f.reads(),0);
  f.setDriver(d);f.setState(null);assert.deepEqual(await q.issue(p,'fixture',1000),{code:'uninitialized'});
});
test('recheck exact selected identity, generation, vehicle, radius, expiry and revoke on close after async read',async()=>{
  for(const change of [f=>f.setDriver({...f.driver(),identity:{...f.identity}}),f=>f.setDriver({...f.driver(),generation:{}}),
    f=>f.setDriver({...f.driver(),vehicleId:'2'}),f=>f.setDriver({...f.driver(),dimension:1}),f=>f.setDriver({...f.driver(),position:{x:6,y:2,z:3}}),
    f=>f.setTime(30100),f=>f.setTime(99),f=>f.quotes.close(f.player)]){
    const f=fixture();let unblock;f.db.query=()=>new Promise(resolve=>{unblock=()=>resolve({rows:[{capacityMl:5000,remainingMl:500}]});});
    const pending=f.quotes.issue(f.player,'fixture',1000);
    assert.deepEqual(await f.quotes.issue(f.player,'fixture',1000),{code:'busy'});
    change(f);unblock();assert.deepEqual(await pending,{code:'denied'});
    const fresh=fixture(),r=await fresh.quotes.issue(fresh.player,'fixture',1000);
    change(fresh);assert.equal(fresh.quotes.claim(fresh.player,r.quoteId),null);
  }
});
test('replacing a quote invalidates its old token and malformed calls never read SQL',async()=>{
  const f=fixture(),{quotes:q,player:p}=f;
  for(const qty of [0,-1,'1000',1.5,2147483648])assert.deepEqual(await q.issue(p,'fixture',qty),{code:'invalid'});
  assert.deepEqual(await q.issue(p,'fixture',1000,'20'),{code:'invalid'});assert.equal(f.reads(),0);
  const a=await q.issue(p,'fixture',1000),b=await q.issue(p,'fixture',2000);
  assert.notEqual(a.quoteId,b.quoteId);assert.equal(q.claim(p,a.quoteId),null);
  assert.equal(q.claim(p,b.quoteId,'price'),null);assert.ok(q.claim(p,b.quoteId));
});
test('overflow and bad state fail closed; storage errors allow retry without leaking details',async()=>{
  const f=fixture({stations:[station({pricePerLitre:'9007199254740991'})]});
  assert.deepEqual(await f.quotes.issue(f.player,'fixture',2000),{code:'invalid'});assert.equal(f.reads(),0);
  f.setState({capacityMl:1000,remainingMl:1001});
  assert.deepEqual(await f.quotes.issue(f.player,'fixture',1000),{code:'unavailable'});
  const g=fixture(),query=g.db.query;g.db.query=async()=>{throw Error('private storage detail');};
  assert.deepEqual(await g.quotes.issue(g.player,'fixture',1000),{code:'unavailable'});
  g.db.query=query;assert.equal((await g.quotes.issue(g.player,'fixture',1000)).code,'quoted');
});
