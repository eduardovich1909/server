'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const fuel=require('../packages/rp/vehicles/fuel'),contents=require('../packages/rp/vehicles/typed-fuel-contents');
const typed=require('../packages/rp/vehicles/typed-refuel');
const {createTypedStationSession}=require('../packages/rp/vehicles/typed-station-session');
async function fixture(t,{durableIntents=false}={}){
  const db0=new PGlite();t.after(()=>db0.close());const c={query:(...a)=>db0.query(...a),tx:fn=>db0.transaction(fn)};
  await migrate(c);await typed.prepareTypedRefuel(c);if(durableIntents)await require('../packages/rp/vehicles/typed-refuel-intents').prepareTypedRefuelIntents(c);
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
    canRefuel:()=>allowed,db,now:()=>time,durableIntents};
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
test('durable typed station lost payment COMMIT discovers exact original settled intent after reconnect without key or driver',async t=>{
  const f=await fixture(t,{durableIntents:true}),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000);
  assert.equal(q.code,'quoted');const tx=f.db.tx;
  f.db.tx=async fn=>{let payment=false;const r=await tx(t=>fn({query:async(sql,args)=>{const out=await t.query(sql,args);if(sql.includes('INSERT INTO regal_typed_refuels'))payment=true;return out;}}));if(payment)f.driver(null);return r;};
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'unknown');
  const reconnect=createTypedStationSession(f.config);f.selected({...f.identity});
  const d=await reconnect.discoverRecovery(f.p);assert.equal(d.code,'discovered');assert.equal(d.pending,false);assert.equal(d.quote.expectedCost,'21');assert.equal(d.quote.quoteId,undefined);
  assert.ok(!JSON.stringify(d).includes(q.quoteId));assert.equal((await reconnect.recoverDiscovered(f.p,{})).code,'denied');assert.equal((await reconnect.recoverDiscovered({},d.recovery)).code,'denied');
  f.time(8100);assert.equal((await reconnect.recoverDiscovered(f.p,d.recovery)).code,'denied');
  assert.equal((await reconnect.recoverOriginal(f.p,d.recovery)).code,'settled');
  const rediscovered=await reconnect.discoverRecovery(f.p);assert.equal(rediscovered.code,'discovered');
  const r=await reconnect.recoverDiscovered(f.p,rediscovered.recovery);assert.equal(r.code,'settled');assert.equal(r.historical,true);assert.equal(r.receipt.cost,'21');assert.equal(r.receipt.remainingMl,1500);assert.equal(r.receipt.balanceAfter,'79');
  f.selected(f.other);assert.equal((await reconnect.recoverOriginal(f.p,rediscovered.recovery)).code,'denied');assert.equal((await reconnect.recoverDiscovered(f.p,rediscovered.recovery)).code,'denied');assert.equal((await reconnect.discoverRecovery(f.p)).code,'none');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
});
test('lost reservation COMMIT stays pending; reconnect blocks any fresh station purchase and read-only recovery never retries',async t=>{
  const f=await fixture(t,{durableIntents:true}),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000),tx=f.db.tx;
  f.db.tx=async fn=>{let reserve=false;const r=await tx(t=>fn({query:async(sql,args)=>{const out=await t.query(sql,args);if(sql.includes('INSERT INTO regal_typed_refuel_intents'))reserve=true;return out;}}));if(reserve)f.driver(null);return r;};
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'unknown');
  f.db.tx=tx;f.selected({...f.identity});const host=createTypedStationSession(f.config),d=await host.discoverRecovery(f.p);
  assert.equal(d.code,'discovered');assert.equal(d.pending,true);assert.equal(d.quote.expectedCost,'21');assert.equal((await host.recoverDiscovered(f.p,d.recovery)).code,'unknown');
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge'),out=[];
  const bridge=createRefuelBridge({station:host,player:f.p,identity:()=>f.identity,now:()=>100,emit:s=>out.push(s),durableRecovery:true});
  assert.equal(await bridge.open(),true);assert.equal(out.at(-1).kind,'unknown');const revision=out.at(-1).quote.revision;
  assert.equal(await bridge.command('recover',revision),false);assert.equal(out.at(-1).kind,'unknown');assert.equal(await bridge.command('pay',revision),false);
  assert.equal(await bridge.command('refresh'),false);bridge.close();assert.equal(await bridge.command('recover',revision),false);

  f.driver({...o.snapshot,identity:{...f.identity},generation:{},vehicleId:f.mine.vehicleId,position:{x:1,y:2,z:3},dimension:0});
  f.selected(f.d().identity);assert.equal((await host.open(f.p)).code,'recoveryRequired');
  const raw={...f.mine,operationKey:'typedrefuel:station:'+'a'.repeat(32),stationId:'fixture',model:'sultan',policyVersion:'fixture-v1',type:'Regular',quantityMl:1000,pricePerLitre:'21',expectedCost:'21',expectedRemainingMl:500,expectedBalance:'100',expectedCapacityMl:5000};
  assert.equal((await typed.typedRefuelAt(f.c,raw,()=>true)).code,'recoveryRequired');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
  assert.equal((await f.c.query('SELECT state FROM regal_typed_refuel_intents')).rows[0].state,'pending');
  await assert.rejects(f.c.query("UPDATE regal_typed_refuel_intents SET quantity_ml=2000"),/immutable/i);
  await assert.rejects(f.c.query("DELETE FROM regal_typed_refuel_intents"),/immutable/i);
});
test('durable typed payment rollback after debit keeps original unresolved; definitive stale release allows only explicit new quote',async t=>{
  const f=await fixture(t,{durableIntents:true}),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000),tx=f.db.tx;
  f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_cash_ledger'))f.driver(null);return r;}}));
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'unknown');f.db.tx=tx;
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
  assert.equal((await f.c.query('SELECT state FROM regal_typed_refuel_intents')).rows[0].state,'pending');
  const g=await fixture(t,{durableIntents:true}),o2=await g.station.open(g.p),q2=await g.station.quote(g.p,o2.sessionId,'Regular',1000),tx2=g.db.tx;
  g.db.tx=async fn=>{let reserve=false;const out=await tx2(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_typed_refuel_intents'))reserve=true;return r;}}));
    if(reserve)await applyCash(g.c,{owner:g.mine.owner,characterId:g.mine.characterId,operationKey:'fixture:spend',source:'fixture:debit',delta:'-1'});return out;};
  assert.equal((await g.station.pay(g.p,o2.sessionId,q2.quoteId)).code,'stale');
  assert.equal((await g.c.query('SELECT state FROM regal_typed_refuel_intents')).rows[0].state,'released');
  assert.equal(await readCash(g.c,g.mine.owner,g.mine.characterId),'99');assert.equal((await contents.readTypedContents(g.c,g.mine)).remainingMl,500);
  assert.equal((await g.station.pay(g.p,o2.sessionId,q2.quoteId)).code,'denied');
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge'),states=[],next=createTypedStationSession(g.config);
  const bridge=createRefuelBridge({station:next,player:g.p,identity:()=>g.identity,now:()=>100,emit:s=>states.push(s),durableRecovery:true});
  assert.equal(await bridge.open(),true);const old=states.at(-1);assert.equal(old.kind,'unknown');assert.equal(await bridge.command('recover',old.quote.revision),true);
  assert.equal(states.at(-1).kind,'rejected');assert.equal(states.at(-1).historical,true);
  assert.equal(await bridge.command('pay',old.quote.revision),false);assert.equal(await bridge.command('refresh'),true);assert.equal(states.at(-1).kind,'ready');
  assert.equal(await readCash(g.c,g.mine.owner,g.mine.characterId),'99');

});
test('durable schema forbids unreserved receipt insertion even with matching cash ledger, rolls back orphan debit',async t=>{
  const f=await fixture(t,{durableIntents:true}),{applyInTransaction}=require('../packages/rp/economy/cash'),key='typedrefuel:station:'+'f'.repeat(32);
  await assert.rejects(f.c.tx(async tx=>{
    const paid=await applyInTransaction(tx,{owner:f.mine.owner,characterId:f.mine.characterId,operationKey:key,source:'vehicle:typed-refuel',delta:'-21'});
    assert.equal(paid.code,'applied');
    await tx.query('INSERT INTO regal_typed_refuels(operation_key,vehicle_id,character_id,model_key,policy_version,fuel_type,bind_key,station_id,capacity_ml,previous_ml,quantity_ml,remaining_ml,price_per_litre,cost) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [key,f.mine.vehicleId,f.mine.characterId,'sultan','fixture-v1','Regular','fueltype:a','fixture',5000,500,1000,1500,'21','21']);
  }),/pending intent/i);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
  assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
  assert.equal(await typed.readTypedRefuelReceipt(f.c,f.mine,key),null);
});
test('fresh opted-in refuel bridge presents original lost COMMIT only; explicit late exact recovery without driver',async t=>{
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
  const f=await fixture(t,{durableIntents:true}),o=await f.station.open(f.p),q=await f.station.quote(f.p,o.sessionId,'Regular',1000),tx=f.db.tx;
  f.db.tx=async fn=>{let payment=false;const r=await tx(t=>fn({query:async(sql,args)=>{const out=await t.query(sql,args);if(sql.includes('INSERT INTO regal_typed_refuels'))payment=true;return out;}}));if(payment)throw Error('lost COMMIT response');return r;};
  assert.equal((await f.station.pay(f.p,o.sessionId,q.quoteId)).code,'unknown');f.db.tx=tx;
  f.driver(null);const selected={...f.identity};f.selected(selected);const out=[];let now=100;
  const bridge=createRefuelBridge({station:createTypedStationSession(f.config),player:f.p,identity:()=>selected,now:()=>now,emit:s=>out.push(s),durableRecovery:true});
  assert.equal(await bridge.open(),true);const u=out.at(-1);assert.equal(u.kind,'unknown');assert.equal(u.snapshot,null);assert.equal(u.quote.expectedCost,'21');assert.equal(u.quote.remainingMs,0);assert.ok(!JSON.stringify(out).includes(q.quoteId));
  assert.equal(await bridge.command('pay',u.quote.revision),false);assert.equal(await bridge.command('refresh'),false);
  f.time(9000);now=9000;assert.equal(await bridge.command('recover',u.quote.revision),true);assert.equal(out.at(-1).kind,'settled');assert.equal(out.at(-1).receipt.cost,'21');assert.equal(out.at(-1).snapshot,null);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
});

test('actual late station quote countdown cannot outlive its original lease; valid early payment and reconnect stay exact',async t=>{
 const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
 const f=await fixture(t,{durableIntents:true}),frames=[];let now=100;
 const at=n=>{now=n;f.time(n);};
 const bridge=createRefuelBridge({station:f.station,player:f.p,identity:()=>f.identity,now:()=>now,emit:s=>frames.push(s),durableRecovery:true});
 assert.equal(await bridge.open(),true);assert.equal(frames.at(-1).snapshot.balance,'100');
 at(25100);assert.equal(await bridge.command('quote','Regular',1000),true);
 const issued=frames.at(-1).quote;assert.equal(issued.remainingMs,5000,'displayed quote must not exceed the original station lease');
 assert.equal(issued.expectedCost,'21');
 at(30100);assert.equal(await bridge.command('pay',issued.revision),false);
 assert.equal(frames.at(-1).kind,'expired');
 assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
 assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuel_intents')).rows[0].n,0);
 bridge.close();at(30200);assert.equal(await bridge.open(),true);
 at(55200);assert.equal(await bridge.command('quote','Regular',1000),true);
 const live=frames.at(-1).quote;assert.equal(live.remainingMs,5000);
 at(60199);assert.equal(await bridge.command('pay',live.revision),true);
 assert.equal(frames.at(-1).kind,'settled');assert.equal(frames.at(-1).receipt.cost,'21');
 assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
 assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
 bridge.close();at(60200);
 const reconnect=createRefuelBridge({station:createTypedStationSession(f.config),player:f.p,identity:()=>f.identity,now:()=>now,emit:s=>frames.push(s),durableRecovery:true});
 assert.equal(await reconnect.open(),true);assert.equal(frames.at(-1).kind,'unknown');
 assert.equal(await reconnect.command('recover',frames.at(-1).quote.revision),true);
 assert.equal(frames.at(-1).historical,true);assert.equal(frames.at(-1).snapshot,null);
 assert.equal(frames.at(-1).receipt.balanceAfter,'79');
 assert.equal(await reconnect.command('refresh'),true);assert.equal(frames.at(-1).kind,'ready');
 assert.equal(frames.at(-1).snapshot.balance,'79');assert.equal(frames.at(-1).snapshot.tank.remainingMl,1500);
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
});
