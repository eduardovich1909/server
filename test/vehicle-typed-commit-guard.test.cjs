'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const contents=require('../packages/rp/vehicles/typed-fuel-contents');
const fuel=require('../packages/rp/vehicles/fuel');
const {prepareTypedRefuel,typedRefuelAt,readTypedRefuelReceipt}=require('../packages/rp/vehicles/typed-refuel');
const {prepareTypedRefuelIntents,createTypedRefuelIntents}=require('../packages/rp/vehicles/typed-refuel-intents');

// Real database.js transaction adapter over disposable PGlite. The pg driver
// double revokes a generic selected authorization when its COMMIT callable is
// retrieved, i.e. after the last SQL promise and business callback return but
// before SQL COMMIT submission. No platform/native APIs are involved.
async function fixture(t,durable=false,legacy=false){
 const core=new PGlite();t.after(()=>core.close());
 const c={query:(...args)=>core.query(...args),tx:fn=>core.transaction(fn)};
 await migrate(c);if(legacy)await fuel.prepareRefuel(c);else await prepareTypedRefuel(c);if(durable)await prepareTypedRefuelIntents(c);
 const owner='alice',id=(await new Store(c).create(owner,'fixture-commit','Анна','Зорина')).id;
 const {vehicle}=await recordAcquisition(c,{owner,characterId:id,acquisitionKey:'fixture:commit',model:'sultan'});
 const scope={owner,characterId:id,vehicleId:vehicle.id};
 if(legacy)await fuel.initialize(c,{...scope,capacityMl:5000,initialMl:500});
 else{
   const policy=contents.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular']}]});
   await contents.bindTypedContents(c,policy,{...scope,operationKey:'fueltype:commit',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
 }
 await applyCash(c,{owner,characterId:id,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
 const input={...scope,operationKey:'typedrefuel:station:'+'a'.repeat(32),stationId:'fixture',model:'sultan',policyVersion:'fixture-v1',type:'Regular',quantityMl:1000,pricePerLitre:'21',expectedCost:'21',expectedCapacityMl:5000,expectedRemainingMl:500,expectedBalance:'100'};
 const root=path.join(__dirname,'../packages/rp/characters'),mod={exports:{}},queries=[];let armed=false,hook=null,current=true,crossings=0,afterCommit=false;
 const client={get query(){
   if(armed){armed=false;hook=null;crossings++;current=false;}
   return async(sql,...args)=>{queries.push(sql);const out=await c.query(sql,...args);if(hook?.(sql))armed=true;if(afterCommit&&sql==='COMMIT'){afterCommit=false;current=false;}return out;};
 },release(){}};
 class Pool{on(){}async connect(){return client;}query(...args){return c.query(...args);}}
 vm.runInNewContext(fs.readFileSync(path.join(root,'database.js'),'utf8'),{module:mod,exports:mod.exports,require:k=>k==='pg'?{Pool}:k==='./store'?{Store,migrate:async()=>{}}:k==='./domain'?require(path.join(root,'domain')):require(k),console:{error(){}}});
 const db=(await mod.exports.connect('postgres://fixture@127.0.0.1/regal_test',{bind:'127.0.0.1',announce:false,port:22205}).store()).connection;
 const count=async(table,key)=>(await c.query('SELECT count(*)::int AS n FROM '+table+' WHERE operation_key=$1',[key])).rows[0].n;
 return {c,db,input,scope,queries,current:()=>current,arm(fn){assert.equal(hook,null);hook=fn;},restore(){current=true;},armAfterCommit(){afterCommit=true;},crossings:()=>crossings,
   async snapshot(key=input.operationKey){return {cash:await readCash(c,owner,id),ml:(await (legacy?fuel.readFuel(c,scope):contents.readTypedContents(c,scope))).remainingMl,receipts:await count(legacy?'regal_vehicle_refuels':'regal_typed_refuels',key),ledger:await count('regal_cash_ledger',key),...(durable?{intents:(await c.query('SELECT state FROM regal_typed_refuel_intents WHERE operation_key=$1',[input.operationKey])).rows.map(r=>r.state)}:{})};}};
}
const start={cash:'100',ml:500,receipts:0,ledger:0};
const paid={cash:'79',ml:1500,receipts:1,ledger:1};

test('typed payment revoked after callback before SQL COMMIT rolls back cash, tank and receipt',async t=>{
 const f=await fixture(t);f.arm(sql=>sql.includes('FROM regal_typed_refuels r JOIN')&&sql.includes('AND r.vehicle_id=$4::bigint'));
 const r=await typedRefuelAt(f.db,f.input,f.current);assert.equal(f.crossings(),1);
 assert.deepEqual(await f.snapshot(),start);assert.equal(r.code,'denied');assert.equal(f.queries.at(-1),'ROLLBACK');
 f.restore();assert.equal((await typedRefuelAt(f.db,f.input,f.current)).code,'applied');assert.deepEqual(await f.snapshot(),paid);
 assert.equal((await typedRefuelAt(f.db,f.input,f.current)).code,'replayed');assert.deepEqual(await f.snapshot(),paid);
});
test('durable reservation revoked at COMMIT leaves no orphan pending intent and fresh authorized reserve can pay once',async t=>{
 const f=await fixture(t,true),host=createTypedRefuelIntents(f.db);f.arm(sql=>sql.startsWith('INSERT INTO regal_typed_refuel_intents'));
 const r=await host.reserve(f.input,f.current);assert.equal(f.crossings(),1);
 assert.deepEqual(await f.snapshot(),{...start,intents:[]});assert.equal(r.code,'denied');assert.equal(f.queries.at(-1),'ROLLBACK');
 f.restore();const authorized=await host.reserve(f.input,f.current);assert.equal(authorized.code,'reserved');
 assert.equal((await host.pay(authorized.attempt,f.current)).code,'applied');assert.deepEqual(await f.snapshot(),{...paid,intents:['settled']});
 assert.equal((await host.pay(authorized.attempt,f.current)).code,'denied');assert.deepEqual(await f.snapshot(),{...paid,intents:['settled']});
});
test('durable payment revoked at COMMIT preserves exact pending intent, no debit or added fuel',async t=>{
 const f=await fixture(t,true),host=createTypedRefuelIntents(f.db),reserved=await host.reserve(f.input,f.current);assert.equal(reserved.code,'reserved');
 f.arm(sql=>sql.startsWith("UPDATE regal_typed_refuel_intents SET state='settled'"));
 assert.equal((await host.pay(reserved.attempt,f.current)).code,'unknown');assert.equal(f.crossings(),1);
 assert.deepEqual(await f.snapshot(),{...start,intents:['pending']});assert.equal(f.queries.at(-1),'ROLLBACK');
 f.restore();const newHost=createTypedRefuelIntents(f.db);
 assert.equal((await newHost.reserve({...f.input,operationKey:'typedrefuel:station:'+'b'.repeat(32)},f.current)).code,'recoveryRequired');
 const found=await newHost.discover(f.scope,f.current);assert.equal(found.pending,true);assert.equal((await newHost.recoverDiscovered(f.scope,found.recovery,f.current)).code,'unknown');
 assert.equal(await readTypedRefuelReceipt(f.db,f.scope,f.input.operationKey),null);assert.deepEqual(await f.snapshot(),{...start,intents:['pending']});
});
test('durable release revoked at COMMIT preserves pending instead of reporting a stale release as available',async t=>{
 const f=await fixture(t,true),host=createTypedRefuelIntents(f.db),reserved=await host.reserve(f.input,f.current);assert.equal(reserved.code,'reserved');
 await applyCash(f.c,{owner:f.scope.owner,characterId:f.scope.characterId,operationKey:'fixture:spend',source:'fixture:debit',delta:'-1'});
 f.arm(sql=>sql.startsWith("UPDATE regal_typed_refuel_intents SET state='released'"));
 assert.equal((await host.pay(reserved.attempt,f.current)).code,'unknown');assert.equal(f.crossings(),1);
 assert.deepEqual(await f.snapshot(),{...start,cash:'99',intents:['pending']});assert.equal(f.queries.at(-1),'ROLLBACK');
 f.restore();assert.equal((await host.pending(f.scope,f.current)).code,'recoveryRequired');assert.equal(await readTypedRefuelReceipt(f.db,f.scope,f.input.operationKey),null);
});

test('authorization lost only after genuine COMMIT preserves paid result and exact read-only recovery',async t=>{
 const f=await fixture(t,true),host=createTypedRefuelIntents(f.db),reserved=await host.reserve(f.input,f.current);assert.equal(reserved.code,'reserved');
 f.armAfterCommit();assert.equal((await host.pay(reserved.attempt,f.current)).code,'unknown');assert.equal(f.queries.at(-1),'COMMIT');
 assert.deepEqual(await f.snapshot(),{...paid,intents:['settled']});f.restore();
 const reconnect=createTypedRefuelIntents(f.db),found=await reconnect.discover(f.scope,f.current);assert.equal(found.pending,false);
 const recovered=await reconnect.recoverDiscovered(f.scope,found.recovery,f.current);assert.equal(recovered.code,'settled');
 assert.equal(recovered.historical,true);assert.equal(recovered.receipt.cost,'21');assert.equal(recovered.receipt.remainingMl,1500);assert.equal(recovered.receipt.balanceAfter,'79');
 assert.deepEqual(await f.snapshot(),{...paid,intents:['settled']});
});

test('legacy station quote cannot charge when its exact context expires after callback before COMMIT',async t=>{
 const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
 const f=await fixture(t,false,true),player={},identity=Object.freeze({owner:f.scope.owner,characterId:f.scope.characterId}),generation={};
 const driver={identity,generation,vehicleId:f.scope.vehicleId,position:{x:1,y:2,z:3},dimension:0};
 const quotes=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'21'}],readDriver:()=>f.current()?driver:null,db:f.db});
 const q=await quotes.issue(player,'fixture',1000);assert.equal(q.code,'quoted');const key='refuel:station:'+q.quoteId;
 f.arm(sql=>sql.startsWith('UPDATE regal_vehicle_fuel SET remaining_ml='));
 const r=await quotes.pay(player,q.quoteId);assert.equal(f.crossings(),1);
 assert.deepEqual(await f.snapshot(key),start);assert.equal(r.code,'denied');assert.equal(f.queries.at(-1),'ROLLBACK');
 assert.equal(await fuel.readRefuelReceipt(f.db,{...f.scope,operationKey:key}),null);
 f.restore();const fresh=await quotes.issue(player,'fixture',1000);assert.equal(fresh.code,'quoted');assert.notEqual(fresh.quoteId,q.quoteId);
 const freshKey='refuel:station:'+fresh.quoteId;assert.equal((await quotes.pay(player,fresh.quoteId)).code,'applied');
 assert.deepEqual(await f.snapshot(freshKey),paid);assert.notEqual((await quotes.pay(player,fresh.quoteId)).code,'applied');
 assert.deepEqual(await f.snapshot(freshKey),paid);assert.equal(await fuel.readRefuelReceipt(f.db,{...f.scope,operationKey:key}),null);
});
