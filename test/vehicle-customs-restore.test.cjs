'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {prepareCustomsSettlement,createCustomsSettlement}=require('../packages/rp/vehicles/customs-settlement');
const {fixtureStore,observation}=require('./vehicle-customs-observed-fixture.cjs');
let createRestore;try{({createCustomsRestorePlan:createRestore}=require('../packages/rp/vehicles/customs-restore'));}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('customs-restore'))throw e;}
async function fixture(t){
 assert.equal(typeof createRestore,'function','missing paid Customs restore projection');
 const pg=new PGlite();t.after(()=>pg.close());
 const db={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async x=>{const out=await fn(x);if(guard)guard();return out;})};
 await migrate(db);await prepareCustomsSettlement(db);
 const a=await new Store(db).create('alice','fixture-a','Анна','Зорина'),b=await new Store(db).create('bob','fixture-b','Борис','Денисов');
 const acquire=async(owner,id,key)=>(await recordAcquisition(db,{owner,characterId:id,acquisitionKey:key,model:'sultan'})).vehicle;
 const car=await acquire('alice',a.id,'test:car'),foreign=await acquire('bob',b.id,'test:foreign');
 await applyCash(db,{owner:'alice',characterId:a.id,operationKey:'test:cash',source:'fixture:seed',delta:'100'});
 const f=fixtureStore(db,'alice',a.id,car.id),service=createCustomsSettlement({...f.config,db,installationAccepted:true,verifyInstalled:()=>true});
 const capture=async (at,revision,engine,turbo,k)=>{f.obs(observation(revision,engine,turbo));assert.equal((await f.store.capture(f.p,at,k.repeat(32))).code,'recorded');};
 await capture('0','native-a',71,false,'1');
 const begin=async(k,expected,slot,option,price)=>service.begin(f.p,{orderKey:k.repeat(32),expectedRevision:expected,slot,option,expectedPrice:price});
 const session={},claim={owner:'alice',characterId:a.id,id:car.id,session};let selected=true;
 const opts={catalog:f.config.catalog,approved:f.config.approved,db,isCurrent:p=>selected&&p.session===session&&p.owner==='alice'&&p.characterId===a.id};
 const make=(over={})=>createRestore({...opts,...over}),read=()=>make().read(claim);
 return {db,service,player:f.p,claim,foreign,read,make,capture,begin,opts,selected:v=>selected=v,balance:()=>readCash(db,'alice',a.id)};
}
test('no paid plan from observation alone; pending suppresses; paid slot survives fresh process and cancellation of another slot',async t=>{
 const f=await fixture(t);assert.deepEqual(await f.read(),{code:'none'});
 assert.equal((await f.begin('a','1','engine','level1','25')).code,'prepared');assert.deepEqual(await f.read(),{code:'pending'});
 await f.capture('1','native-b',72,false,'2');assert.equal((await f.service.settle(f.player,'a'.repeat(32),'2'.repeat(32))).code,'paid');
 const result=await f.read();assert.equal(result.code,'planned');assert.deepEqual(result.plan.entries,[{slot:'engine',option:'level1',revision:'2'}]);assert.equal(result.plan.current,false);assert.equal(result.plan.applyEnabled,false);
 assert.equal((await f.begin('b','2','turbo','on','10')).code,'prepared');assert.deepEqual(await f.read(),{code:'pending'});
 assert.equal((await f.service.cancel(f.player,'b'.repeat(32),'2'.repeat(32))).code,'cancelled');assert.deepEqual(await f.read(),result);assert.equal(await f.balance(),'75');
 assert.deepEqual(await f.make().read({...f.claim,id:f.foreign.id}),{code:'denied'});
 assert.ok(Object.isFrozen(result.plan.entries));
});

test('paid slot projection is catalog-bound, read only, and rejects stale session or unavailable DB',async t=>{
 const f=await fixture(t);assert.equal((await f.begin('a','1','engine','level1','25')).code,'prepared');await f.capture('1','native-b',72,false,'2');assert.equal((await f.service.settle(f.player,'a'.repeat(32),'2'.repeat(32))).code,'paid');
 const catalog=JSON.parse(JSON.stringify(f.opts.catalog));catalog.version='fixture-v2';const approved={version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']};
 assert.deepEqual(await f.make({catalog,approved}).read(f.claim),{code:'unavailable'});
 const tx=f.db.tx;f.db.tx=async(fn,guard)=>tx(async x=>{f.selected(false);return fn(x)},guard);assert.deepEqual(await f.read(),{code:'denied'});
 f.selected(true);f.db.tx=async()=>{throw Error('offline')};assert.deepEqual(await f.read(),{code:'unavailable'});
 f.db.tx=tx;assert.equal(await f.balance(),'75');
});
test('requires exact charged terminal receipt and only the purchased slots, not unrelated observations',async t=>{
 const f=await fixture(t);assert.equal((await f.begin('a','1','engine','level1','25')).code,'prepared');await f.capture('1','native-b',72,false,'2');assert.equal((await f.service.settle(f.player,'a'.repeat(32),'2'.repeat(32))).code,'paid');
 assert.equal((await f.begin('b','2','turbo','on','10')).code,'prepared');await f.capture('2','native-c',72,true,'3');assert.equal((await f.service.settle(f.player,'b'.repeat(32),'3'.repeat(32))).code,'paid');
 assert.deepEqual((await f.read()).plan.entries,[{slot:'engine',option:'level1',revision:'2'},{slot:'turbo',option:'on',revision:'3'}]);
 await f.capture('3','native-d',71,true,'4');assert.deepEqual((await f.read()).plan.entries,[{slot:'engine',option:'level1',revision:'2'},{slot:'turbo',option:'on',revision:'3'}]);assert.equal(await f.balance(),'65');
 // Only disposable DB: even a directly created terminal receipt with a
 // valid ledger cannot grant restoration if its snapshots contradict it.
 await f.db.query(`INSERT INTO regal_customs_install_intents(order_key,vehicle_id,character_id,model_key,catalog_version,catalog_digest,before_revision,slot_key,before_option,target_option,price) VALUES($1,$2,$3,'sultan',$4,$5,3,'engine','stock','level1',25)`,['c'.repeat(32),f.claim.id,f.claim.characterId,f.opts.approved.version,f.opts.approved.digest]);
 await applyCash(f.db,{owner:'alice',characterId:f.claim.characterId,operationKey:'customs:install:'+'c'.repeat(32),source:'vehicle:customs',delta:'-25'});
 await f.db.query("UPDATE regal_customs_install_intents SET state='paid',after_revision=4,balance_after=40,charge_key=$2,settled_at=now() WHERE order_key=$1",['c'.repeat(32),'customs:install:'+'c'.repeat(32)]);
 assert.deepEqual(await f.read(),{code:'unavailable'});
});
