'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel'),contents=require('../packages/rp/vehicles/typed-fuel-contents');
const typed=require('../packages/rp/vehicles/typed-refuel');
const {createTypedStationSession}=require('../packages/rp/vehicles/typed-station-session');
async function fixture(t){
  const db0=new PGlite();t.after(()=>db0.close());const c={query:(...a)=>db0.query(...a),tx:fn=>db0.transaction(fn)};
  await migrate(c);await typed.prepareTypedRefuel(c);
  const store=new Store(c),a=await store.create('alice','fixture-a','Анна','Зорина'),b=await store.create('bob','fixture-b','Борис','Денисов');
  async function own(owner,characterId,key){const {vehicle}=await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'});return {owner,characterId,vehicleId:vehicle.id};}
  const mine=await own('alice',a.id,'fixture:a'),old=await own('alice',a.id,'fixture:b');
  const storage=contents.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular','Plus']}]});
  await contents.bindTypedContents(c,storage,{...mine,operationKey:'fueltype:a',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
  await fuel.initialize(c,{...old,capacityMl:5000,initialMl:500});
  await applyCash(c,{owner:mine.owner,characterId:mine.characterId,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  const p={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId}),generation={};
  let selected=identity,d={identity,generation,vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0},allowed=true,time=100;
  const db={...c};
  const config={catalog:{stations:[{id:'fixture',name:'Fixture',displayNumber:1,logoKey:'fixture',
    fuels:['Regular','Plus','Premium','Diesel','Electro'].map(type=>({type,available:true,pricePerLitre:type==='Regular'||type==='Plus'?'21':null}))}],
    models:[{model:'sultan',name:'Fixture',manufacturerLogoKey:'fixture',recommendedFuel:'Plus'}]},
    locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],policy:{version:'fixture-v1',models:[{model:'sultan',storage:'typed-liquid-ml',eligibleTypes:['Regular','Plus']}],
    stations:[{stationId:'fixture',offers:[{type:'Regular',pricePerLitre:'21'},{type:'Plus',pricePerLitre:'21'}]}]},readDriver:()=>d,getIdentity:()=>selected,
    canRefuel:()=>allowed,db,now:()=>time};
  const station=createTypedStationSession(config);
  return {c,db,p,station,config,mine,old,identity,d:()=>d,driver:v=>d=v,selected:v=>selected=v,allowed:v=>allowed=v,time:v=>time=v,other:{owner:'bob',characterId:b.id}};
}
test('typed current station snapshot distinguishes recommendation, policy eligibility and actual bound type; quote/pay/recover',async t=>{
  const f=await fixture(t),o=await f.station.open(f.p);assert.equal(o.code,'opened');
  assert.equal(o.snapshot.tank.kind,'typed');assert.equal(o.snapshot.tank.type,'Regular');
  assert.equal(o.snapshot.fuels[0].recommended,false);assert.equal(o.snapshot.fuels[0].eligible,true);assert.equal(o.snapshot.fuels[0].canQuote,true);
  assert.equal(o.snapshot.fuels[0].bounds.maxQuantityMl,4000);
  assert.equal(o.snapshot.fuels[1].recommended,true);assert.equal(o.snapshot.fuels[1].eligible,true);assert.equal(o.snapshot.fuels[1].canQuote,false);
  assert.equal(o.snapshot.fuels[4].canQuote,false);assert.equal(o.snapshot.fuels[4].bounds,null);
  assert.equal(o.snapshot.purchaseEnabled,false);
  assert.equal((await f.station.quote(f.p,o.sessionId,'Plus',1000)).code,'ineligible');
  const q=await f.station.quote(f.p,o.sessionId,'Regular',1000);assert.equal(q.code,'quoted');
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'applied');
  assert.notEqual((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'applied');
  f.station.close(f.p,o.sessionId);f.driver(null);
  const recovered=await f.station.recover(f.p,q.quoteId);assert.equal(recovered.code,'settled');assert.equal(recovered.receipt.cost,'21');
  assert.equal(recovered.receipt.model,undefined);assert.equal(recovered.receipt.stationId,undefined);
  f.selected(f.other);assert.equal((await f.station.recover(f.p,q.quoteId)).code,'unknown');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
});
test('legacy unknown, native gating, stale context and closed generation deny without payment',async t=>{
  const f=await fixture(t);f.allowed(false);assert.equal((await f.station.open(f.p)).code,'denied');f.allowed(true);
  f.driver({...f.d(),vehicleId:f.old.vehicleId});
  const old=await f.station.open(f.p);assert.equal(old.snapshot.tank.kind,'unknown');assert.ok(old.snapshot.fuels.every(x=>!x.canQuote));
  assert.equal((await f.station.quote(f.p,old.sessionId,'Regular',1000)).code,'ineligible');
  f.station.close(f.p,old.sessionId);f.driver({...f.d(),vehicleId:f.mine.vehicleId});
  const o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000);
  f.allowed(false);assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'denied');f.allowed(true);
  const fresh=await f.station.open(f.p);assert.notEqual(fresh.sessionId,o.sessionId);
  assert.equal(f.station.close(f.p,o.sessionId),false);
  assert.equal((await f.station.refresh(f.p,fresh.sessionId)).code,'ready');
  f.time(30100);assert.equal((await f.station.refresh(f.p,fresh.sessionId)).code,'denied');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
});
test('current selected session loss around SQL suppresses response and rollback; recovery read does not mutate',async t=>{
  const f=await fixture(t),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000);
  const tx=f.db.tx;f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_cash_ledger'))f.selected({...f.identity});return r;}}));
  const paid=await f.station.pay(f.p,o.sessionId,q.quoteId);assert.ok(['denied','unknown'].includes(paid.code));assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
  f.selected(f.identity);f.driver(null);assert.equal((await f.station.recover(f.p,q.quoteId)).code,'unknown');
  assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
});
test('lost current context after COMMIT recovers exact server quote on new session without driver; late recovery discarded',async t=>{
  const f=await fixture(t),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000);
  const tx=f.db.tx;f.db.tx=async fn=>{const r=await tx(fn);f.driver(null);return r;};
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'unknown');
  const reconnect=createTypedStationSession(f.config);
  f.selected({...f.identity});
  assert.equal((await reconnect.recover(f.p,q.quoteId)).code,'settled');
  assert.equal((await reconnect.recover(f.p,'a'.repeat(32))).code,'unknown');
  const query=f.db.query;f.db.query=async(...args)=>{const r=await query(...args);f.selected({...f.identity});return r;};
  assert.equal((await reconnect.recover(f.p,q.quoteId)).code,'denied');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
});
