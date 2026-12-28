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

test('quote after station lease expiry replaces read-only snapshot, never charges or issues a quote implicitly',async t=>{
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
  const f=await fixture(t,{durableIntents:true}),frames=[];let now=100;
  const bridge=createRefuelBridge({station:f.station,player:f.p,identity:()=>f.identity,now:()=>now,emit:s=>frames.push(s),durableRecovery:true});
  assert.equal(await bridge.open(),true);
  now=30100;f.time(now);
  assert.equal(await bridge.command('quote','Regular',1000),false);
  assert.equal(frames.at(-1).kind,'ready','expired server lease must reopen only a fresh read-only snapshot');
  assert.equal(frames.at(-1).quote,undefined);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
  assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuel_intents')).rows[0].n,0);
  assert.equal(await bridge.command('quote','Regular',1000),true);
  const q=frames.at(-1).quote;assert.equal(q.remainingMs,30000);
  assert.equal(await bridge.command('pay',q.revision),true);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
  assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
});
test('refresh after confirmed payment and expired lease reads new tank with exactly one settlement',async t=>{
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
  const f=await fixture(t,{durableIntents:true}),frames=[];let now=100;
  const bridge=createRefuelBridge({station:f.station,player:f.p,identity:()=>f.identity,now:()=>now,emit:s=>frames.push(s),durableRecovery:true});
  assert.equal(await bridge.open(),true);assert.equal(await bridge.command('quote','Regular',1000),true);
  const q=frames.at(-1).quote;assert.equal(await bridge.command('pay',q.revision),true);
  now=30100;f.time(now);
  assert.equal(await bridge.command('refresh'),true,'expired lease must refresh using a new read-only session');
  assert.equal(frames.at(-1).kind,'ready');assert.equal(frames.at(-1).snapshot.balance,'79');
  assert.equal(frames.at(-1).snapshot.tank.remainingMl,1500);
  assert.equal(await bridge.command('pay',q.revision),false);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
});
test('expired lease refresh cannot open a station for a replacement selected actor or a moved driver',async t=>{
  const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
  const f=await fixture(t,{durableIntents:true}),frames=[];let now=100,selected=f.identity,replace=false,opens=0;
  const station={...f.station,open:async(...a)=>{opens++;return f.station.open(...a);}};
  const bridge=createRefuelBridge({station,player:f.p,identity:()=>selected,now:()=>now,emit:s=>{frames.push(s);if(replace&&s.kind==='closed'){selected={...f.identity};f.selected(selected);}},durableRecovery:true});
  assert.equal(await bridge.open(),true);assert.equal(opens,1);
  f.driver(null);assert.equal(await bridge.command('quote','Regular',1000),false);
  assert.equal(frames.at(-1).kind,'unavailable');assert.equal(opens,2);
  f.driver({identity:f.identity,generation:{},vehicleId:f.mine.vehicleId,position:{x:1,y:2,z:3},dimension:0});
  assert.equal(await bridge.open(),true);assert.equal(opens,3);
  now=30100;f.time(now);replace=true;
  assert.equal(await bridge.command('quote','Regular',1000),false);
  assert.equal(opens,3,'no new station open against a replacement selection');
  assert.equal(frames.at(-1).kind,'closed');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
  assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
});

async function uiFixture(t){
  const f=await fixture(t,{durableIntents:true});f.p.id=1;
  const handlers=new Map(),lease={},endpoint={},frames=[],retired=[];let current=true,focus=lease;
  const mp={players:{at:i=>i===1?f.p:null,exists:p=>p===f.p},events:{add:(n,fn)=>handlers.set(n,fn),remove:(n,fn)=>{if(handlers.get(n)===fn)handlers.delete(n);}}};
  const transport={isCurrent:(p,l,e)=>p===f.p&&l===focus&&e===endpoint&&current,isReady:()=>true,
    emit:(p,l,e,name,g,...args)=>{frames.push([name,g,...args]);return true;},retire:(...args)=>retired.push(args)};
  const {createRefuelUiHost}=require('../packages/rp/vehicles/refuel-ui-host');
  const host=createRefuelUiHost(mp,{...f.config,garage:{observeRefuelDriver:p=>p===f.p?f.d():null},getSelectedIdentity:f.config.getIdentity,transport,uiAccepted:true,nativeReadAccepted:true,now:()=>100});
  t.after(()=>host.dispose());
  return {...f,host,lease,endpoint,frames,retired,transport,mp,handlers,lose:()=>current=false,restore:()=>current=true,
    open:()=>host.open(f.p,lease,endpoint),state:()=>JSON.parse(frames.filter(x=>x[0]==='regal:refuelUI:state').at(-1)[2])};
}
test('closed refuel UI host binds actual endpoint, reads and pays exactly once through real station and DB',async t=>{
  const f=await uiFixture(t),b=f.open();assert.ok(b);const g=f.frames[0][1];
  assert.equal(f.frames[0][0],'regal:refuelUI:bind');assert.equal(await b.ready({},g),false);
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000),false);
  assert.equal(await b.ready(f.endpoint,g),true);assert.equal(f.state().kind,'ready');
  assert.equal(await b.ready(f.endpoint,g),false);
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000,'surplus'),false);
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000),true);const q=f.state().quote;
  assert.equal(await b.command({},g,'pay',q.revision),false);assert.equal(await b.command(f.endpoint,'a'.repeat(32),'pay',q.revision),false);
  assert.equal(await b.command(f.endpoint,g,'pay',q.revision),true);assert.equal(f.state().kind,'settled');
  assert.equal(await b.command(f.endpoint,g,'pay',q.revision),false);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
  assert.ok(!JSON.stringify(f.frames).includes('typedrefuel:station:'));
  assert.equal(b.close(f.endpoint),true);assert.equal(f.retired.length,1);assert.equal(f.open(),null);
});
test('refuel UI focus loss during actual cash insert rolls back and old endpoint cannot recover or reopen',async t=>{
  const f=await uiFixture(t),b=f.open(),g=f.frames[0][1];assert.equal(await b.ready(f.endpoint,g),true);
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000),true);const q=f.state().quote;
  const tx=f.db.tx;f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_cash_ledger'))f.lose();return r;}}));
  assert.equal(await b.command(f.endpoint,g,'pay',q.revision),false);f.restore();
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
  assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,0);
  assert.equal(f.retired.length,1);assert.equal(await b.command(f.endpoint,g,'recover',q.revision),false);assert.equal(f.open(),null);
});
test('native station lifecycle invalidates only its bound CEF generation and keeps production boot untouched',async t=>{
  const f=await uiFixture(t),b=f.open(),g=f.frames[0][1];assert.equal(await b.ready(f.endpoint,g),true);
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000),true);const q=f.state().quote;
  f.handlers.get('playerDeath')(f.p);assert.equal(f.retired.length,1);
  assert.equal(await b.command(f.endpoint,g,'pay',q.revision),false);assert.equal(f.open(),null);
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
});
test('closed duplex path runs real refuel CEF buttons through native owner, server binding and PGlite',async t=>{
  const f=await uiFixture(t),{installRefuelBrowserOwner}=require('../client_packages/regal/refuel-browser-owner'),fs=require('node:fs'),vm=require('node:vm');
  const V=require('../client_packages/regal/refuel/view'),elements={},cefEvents={},clientEvents={};
  const element=()=>({children:[],listeners:{},style:{setProperty(){}},classList:{toggle(){}},append(...a){this.children.push(...a);},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}});
  const document={getElementById(id){return elements[id]||(elements[id]=element());},createElement:element,addEventListener(){}};
  document.getElementById('panel').hidden=true;document.getElementById('quantity').hidden=true;
  const cefMp={events:{add:(k,v)=>cefEvents[k]=v},trigger:(k,...a)=>{for(const fn of clientEvents[k]||[])fn(...a);}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/refuel/app.js'),'utf8'),{window:{RegalRefuelView:V,mp:cefMp,addEventListener(){}},mp:cefMp,document,innerWidth:1920,innerHeight:1080,setInterval(){},Date:{now:()=>1000}});
  const b=f.endpoint;Object.assign(b,{destroyed:false,call:(name,...args)=>cefEvents[name](...args),destroy(){this.destroyed=true;}});
  let focus=null;const clientMp={events:{add(n,fn){(clientEvents[n]??=[]).push(fn);}},browsers:{new:()=>b},gui:{cursor:{show(){}}}};
  const owner=installRefuelBrowserOwner(clientMp,{now:()=>100,acquireFocus:()=>focus=f.lease,isCurrent:lease=>focus===lease,releaseFocus:lease=>{if(focus===lease)focus=null;},connect:input=>{
    const emit=f.transport.emit;f.transport.emit=(p,l,e,n,g,...args)=>{emit(p,l,e,n,g,...args);return input.receive(n,g,...args);};
    const cap=f.host.open(f.p,f.lease,input.endpoint);assert.ok(cap);
    return {ready:g=>cap.ready(input.endpoint,g),command:(g,...args)=>cap.command(input.endpoint,g,...args),close:()=>cap.close(input.endpoint)};
  }});
  const wait=async pred=>{for(let i=0;i<200;i++){if(pred()){await new Promise(r=>setImmediate(r));return;}await new Promise(r=>setTimeout(r,10));}assert.fail('expected actual CEF state not received');};
  assert.equal(owner.open({}),true);clientEvents.browserDomReady[0](b);
  await wait(()=>f.frames.some(x=>x[0]==='regal:refuelUI:state'&&JSON.parse(x[2]).kind==='ready'));
  assert.equal(elements.panel.hidden,false);elements.fuels.children[0].click();assert.equal(elements.quantity.hidden,false);
  elements.primary.click();await wait(()=>f.state().kind==='quoted');assert.equal(elements.total.textContent,'$21');
  elements.primary.click();await wait(()=>f.state().kind==='settled');assert.equal(elements.total.textContent,'$21');
  assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
  elements.close.click();assert.equal(b.destroyed,true);assert.equal(f.retired.length,1);
});
test('same mutable identity reference cannot change selected owner or character inside refuel binding',async t=>{
  const f=await uiFixture(t),identity={...f.identity};f.selected(identity);f.driver({...f.d(),identity});
  const b=f.open(),g=f.frames[0][1];assert.equal(await b.ready(f.endpoint,g),true);
  identity.owner=f.other.owner;identity.characterId=f.other.characterId;
  assert.equal(await b.command(f.endpoint,g,'quote','Regular',1000),false);
  assert.equal(f.retired.length,1);assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
});

async function rageRefuelFixture(t){
 const f=await fixture(t,{durableIntents:true});f.p.id=1;f.p.health=100;
 const raw={catalog:JSON.parse(JSON.stringify(f.config.catalog)),locations:JSON.parse(JSON.stringify(f.config.locations)),policy:JSON.parse(JSON.stringify(f.config.policy)),liquidPolicy:{version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular','Plus']}]}};
 raw.catalog.stations[0].logoKey='fixture_station';raw.catalog.models[0].manufacturerLogoKey='fixture_maker';
 const approved={version:'fixture-v1',stations:[{station:raw.catalog.stations[0],location:raw.locations[0]}],models:[{vehicle:raw.catalog.models[0],storage:'liquid-ml',types:['Regular','Plus']}],assets:[{key:'fixture_station',kind:'station-logo',sha256:'a'.repeat(64)},{key:'fixture_maker',kind:'manufacturer-logo',sha256:'b'.repeat(64)}],registeredModels:['sultan']};
 const events=new Map(),out=[],focus=new Map();let now=100;
 f.p.call=(name,args)=>out.push([name,...args]);
 const mp={players:{at:i=>i===1?f.p:null,exists:p=>p===f.p},events:{add:(n,fn)=>events.set(n,[...(events.get(n)||[]),fn]),remove:(n,fn)=>{const a=(events.get(n)||[]).filter(x=>x!==fn);if(a.length)events.set(n,a);else events.delete(n);}}};
 const opts={env:{REGAL_PRIVATE_REFUEL_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},runtimeConfig:{bind:'127.0.0.1',announce:false,port:22205},privateNativeTest:true,nativeReadAccepted:true,uiAccepted:true,db:f.db,raw,approved,garage:{observeRefuelDriver:p=>p===f.p?f.d():null},getSelectedIdentity:f.config.getIdentity,acquireFocus:p=>{if(focus.has(p))return null;const lease={};focus.set(p,lease);return lease;},getFocusLease:p=>focus.get(p),releaseFocus:(p,lease)=>{if(focus.get(p)===lease)focus.delete(p);},now:()=>now};
 const {installRefuelRage,NS}=require('../packages/rp/vehicles/refuel-rage-transport');
 const fire=async(name,...args)=>{let r;for(const cb of events.get(name)||[])r=await cb(f.p,...args);return r;};
 const nonce=n=>n.toString(16).padStart(32,'0');
 return {...f,opts,mp,events,out,focus,NS,install:patch=>installRefuelRage(mp,{...opts,...patch}),fire,nonce,advance:n=>now+=n,state:()=>JSON.parse(out.filter(x=>x[0]===NS+'state').at(-1)[3])};
}
test('closed RAGE refuel installer refuses primary port, missing authority and disabled flags; no remotes',async t=>{
 const f=await rageRefuelFixture(t);assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_PRIVATE_REFUEL_ENABLED,false);
 for(const patch of [{privateNativeTest:false},{runtimeConfig:{...f.opts.runtimeConfig,port:22005}},{uiAccepted:false},{nativeReadAccepted:false},{approved:null},{env:{...f.opts.env,REGAL_PRIVATE_REFUEL_ENABLED:'0'}}])assert.equal(f.install(patch),null);
 assert.equal(f.events.size,0);
});
test('RAGE refuel nonce + generation maps exact private endpoint, checks actual driver and preserves single payment',async t=>{
 const f=await rageRefuelFixture(t),h=f.install();assert.ok(h);t.after(()=>h.dispose());const {NS,nonce}=f;
 assert.equal(h.announce(f.p),true);assert.equal(f.out.at(-1)[0],NS+'points');
 const original=f.d();f.driver(null);assert.equal(await f.fire(NS+'interact',nonce(1)),false);assert.deepEqual(f.out.at(-1),[NS+'refused',nonce(1)]);f.driver(original);
 assert.equal(await f.fire(NS+'cancel',nonce(2),null),true);assert.equal(await f.fire(NS+'interact',nonce(2)),false);
 assert.equal(await f.fire(NS+'interact',nonce(3),'fixture'),false);assert.equal(await f.fire(NS+'interact',nonce(3)),true);
 const g=f.out.at(-1)[2];assert.deepEqual(f.out.at(-1),[NS+'admitted',nonce(3),g]);assert.equal(await f.fire(NS+'ready',nonce(3),nonce(4)),false);
 assert.equal(await f.fire(NS+'ready',nonce(3),g),true);assert.equal(f.state().kind,'ready');
 assert.equal(await f.fire(NS+'command',nonce(3),g,'quote','Regular',1000),true);const q=f.state().quote;
 assert.equal(await f.fire(NS+'command',nonce(4),g,'pay',q.revision),false);assert.equal(await f.fire(NS+'command',nonce(3),g,'pay',q.revision,'extra'),false);
 assert.equal(await f.fire(NS+'command',nonce(3),g,'pay',q.revision),true);assert.equal(f.state().kind,'settled');
 assert.equal(await f.fire(NS+'command',nonce(3),g,'pay',q.revision),false);assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
 assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);assert.equal(await f.fire(NS+'cancel',nonce(3),g),true);assert.equal(f.focus.size,0);
 f.advance(1001);assert.equal(await f.fire(NS+'interact',nonce(5)),true);const g2=f.out.at(-1)[2];assert.notEqual(g2,g);
 assert.equal(await f.fire(NS+'cancel',nonce(3),g),false);assert.equal(f.focus.size,1);
 await f.fire('playerDeath');assert.equal(f.focus.size,0);assert.equal(await f.fire(NS+'interact',nonce(6)),false);
});
test('closed RAGE client adapter uses shared E admission and actual CEF payment via correlated remote events',async t=>{
 const f=await rageRefuelFixture(t),server=f.install();assert.ok(server);t.after(()=>server.dispose());
 const {installRefuelRageClient}=require('../client_packages/regal/refuel-rage-client'),fs=require('node:fs'),vm=require('node:vm');
 const elements={},cefEvents={},events={},sent=[],browsers=[],menus=new Set();let serial=100;
 const element=()=>({children:[],listeners:{},style:{setProperty(){}},classList:{toggle(){}},append(...a){this.children.push(...a);},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}});
 const document={getElementById(id){return elements[id]||(elements[id]=element());},createElement:element,addEventListener(){}};
 document.getElementById('panel').hidden=true;document.getElementById('quantity').hidden=true;
 const emit=(n,...args)=>{for(const cb of events[n]||[])cb(...args);};
 const cefMp={events:{add:(k,v)=>cefEvents[k]=v},trigger:emit};
 vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/refuel/app.js'),'utf8'),{window:{RegalRefuelView:require('../client_packages/regal/refuel/view'),mp:cefMp,addEventListener(){}},mp:cefMp,document,innerWidth:1920,innerHeight:1080,setInterval(){},Date:{now:()=>1000}});
 const local={handle:1,dimension:0,position:{x:1,y:2,z:3},getHealth:()=>100,isDead:()=>false,isTypingInTextChat:false};
 const car={handle:2,model:3,dimension:0,position:{x:1,y:2,z:3},getClass:()=>1,getPedInSeat:()=>1,getSpeed:()=>0,getIsEngineRunning:()=>false};local.vehicle=car;
 const mp={players:{local},game:{vehicle:{getModelNumberOfSeats:()=>4},ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}},gui:{chat:{active:false},cursor:{visible:false,show(a,b){this.visible=a&&b;}}},
  events:{add(n,fn){(events[n]??=[]).push(fn);},callRemote(n,...args){sent.push([n,...args]);setImmediate(()=>f.fire(n,...args).catch(e=>assert.fail(e)));}},
  browsers:{new(){const b={destroyed:false,call:(name,...args)=>cefEvents[name](...args),destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 const out=f.p.call;f.p.call=(n,args)=>{out(n,args);setImmediate(()=>emit(n,...args));};
 const client=installRefuelRageClient(mp,{clientUiAccepted:true,focusMenu:(n,o)=>o?menus.add(n):menus.delete(n),isMenuOpen:()=>menus.size>0,ownsFocus:()=>menus.size===1&&menus.has('refuel'),now:()=>100,nextNonce:()=>f.nonce(++serial)});
 const wait=async pred=>{for(let i=0;i<200;i++){if(pred()){await new Promise(r=>setImmediate(r));return;}await new Promise(r=>setTimeout(r,10));}assert.fail('expected RAGE remote CEF state');};
 emit('regal:characters:state',JSON.stringify({status:'selected',characterId:f.mine.characterId}));assert.equal(server.announce(f.p),true);await wait(()=>client.interaction()==='fixture');
 car.getIsEngineRunning=()=>true;assert.equal(client.interact('fixture'),false);car.getIsEngineRunning=()=>false;
 assert.equal(client.interact('wrong'),false);assert.equal(client.interact('fixture'),true);assert.equal(sent.length,0);
 emit('browserDomReady',{});assert.equal(sent.length,0);emit('browserDomReady',browsers[0]);
 await wait(()=>f.out.some(x=>x[0]===f.NS+'state'&&JSON.parse(x[3]).kind==='ready'));await wait(()=>elements.panel.hidden===false);
 assert.equal(sent[0].length,2,'no station or price supplied by client');
 assert.equal(server.announce(f.p),true);await new Promise(r=>setImmediate(r));assert.equal(browsers[0].destroyed,false,'identical point announcement must preserve exact CEF owner');
 elements.fuels.children[0].click();elements.primary.click();await wait(()=>f.state().kind==='quoted'&&elements.total.textContent==='$21');
 elements.primary.click();await wait(()=>f.state().kind==='settled'&&elements['total-label'].textContent==='Списано наличными');
 assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
 menus.add('inventory');emit('render');assert.equal(browsers[0].destroyed,true);assert.equal(mp.gui.cursor.visible,true);assert.deepEqual([...menus],['inventory']);await wait(()=>f.focus.size===0);
 menus.clear();mp.gui.cursor.visible=false;local.isDead=()=>true;emit('playerDeath');assert.equal(client.interaction(),null);local.isDead=()=>false;assert.equal(client.interaction(),'fixture','same character can use station after respawn');
});
test('RAGE refuel admission must retain exact native driver generation through focus acquisition',async t=>{
 const f=await rageRefuelFixture(t),h=f.install({acquireFocus:p=>{const lease=f.opts.acquireFocus(p);f.driver({...f.d(),generation:{}});return lease;}});assert.ok(h);t.after(()=>h.dispose());
 assert.equal(await f.fire(f.NS+'interact',f.nonce(1)),false);assert.equal(f.focus.size,0);
 assert.equal(f.out.at(-1)[0],f.NS+'refused');assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');
});
test('RAGE refuel remote loses focus during cash write, does not debit or release another modal',async t=>{
 const f=await rageRefuelFixture(t),h=f.install();t.after(()=>h.dispose());const {NS,nonce}=f;
 assert.equal(await f.fire(NS+'interact',nonce(1)),true);const g=f.out.at(-1)[2];assert.equal(await f.fire(NS+'ready',nonce(1),g),true);
 assert.equal(await f.fire(NS+'command',nonce(1),g,'quote','Regular',1000),true);const q=f.state().quote;
 const tx=f.db.tx,foreign={foreign:true};f.db.tx=fn=>tx(t=>fn({query:async(sql,args)=>{const r=await t.query(sql,args);if(sql.includes('INSERT INTO regal_cash_ledger'))f.focus.set(f.p,foreign);return r;}}));
 assert.equal(await f.fire(NS+'command',nonce(1),g,'pay',q.revision),false);assert.equal(f.focus.get(f.p),foreign);
 assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'100');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,500);
 assert.equal(await f.fire(NS+'cancel',nonce(1),g),false);
});
test('lost RAGE settled response recovers exact historical receipt after new admission without rebilling',async t=>{
 const f=await rageRefuelFixture(t),h=f.install();t.after(()=>h.dispose());const {NS,nonce}=f;
 assert.equal(await f.fire(NS+'interact',nonce(1)),true);let g=f.out.at(-1)[2];assert.equal(await f.fire(NS+'ready',nonce(1),g),true);
 assert.equal(await f.fire(NS+'command',nonce(1),g,'quote','Regular',1000),true);const q=f.state().quote;
 const send=f.p.call;f.p.call=(n,args)=>{if(n===NS+'state'&&JSON.parse(args[2]).kind==='settled')throw Error('lost response');return send(n,args);};
 assert.equal(await f.fire(NS+'command',nonce(1),g,'pay',q.revision),false);f.p.call=send;
 assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');assert.equal((await contents.readTypedContents(f.c,f.mine)).remainingMl,1500);
 assert.equal(f.state().kind,'unknown');assert.equal(await f.fire(NS+'command',nonce(1),g,'recover',q.revision),true,'unknown display must retain exact read-only recovery even before reconnect');assert.equal(f.state().kind,'settled');
 await f.fire(NS+'cancel',nonce(1),g);f.advance(1001);
 assert.equal(await f.fire(NS+'interact',nonce(2)),true);g=f.out.at(-1)[2];assert.equal(await f.fire(NS+'ready',nonce(2),g),true);assert.equal(f.state().kind,'unknown');
 const rev=f.state().quote.revision;assert.equal(await f.fire(NS+'command',nonce(2),g,'pay',rev),false);assert.equal(await f.fire(NS+'command',nonce(2),g,'recover',rev),true);
 assert.equal(f.state().kind,'settled');assert.equal(f.state().historical,true);assert.equal(f.state().snapshot,null);assert.equal(await readCash(f.c,f.mine.owner,f.mine.characterId),'79');
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_typed_refuels')).rows[0].n,1);
});
