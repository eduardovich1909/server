'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {prepareCash,applyCash,readCash}=require('../packages/rp/economy/cash');
const {prepareCustomsObservations,newObservationKey}=require('../packages/rp/vehicles/customs-observed');
const {fixtureStore,observation}=require('./vehicle-customs-observed-fixture.cjs');
let api;try{api=require('../packages/rp/vehicles/customs-settlement')}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('customs-settlement'))throw e;}
const key=x=>x.repeat(32);
async function fixture(t){
 assert.equal(typeof api?.prepareCustomsSettlement,'function','missing closed settlement implementation');
 const pg=new PGlite();t.after(()=>pg.close());
 const c={query:(...a)=>pg.query(...a),tx:(fn,guard)=>pg.transaction(async tx=>{const out=await fn(tx);if(guard)guard();return out;})};
 await migrate(c);await prepareOwnership(c);await prepareCash(c);await prepareCustomsObservations(c);await api.prepareCustomsSettlement(c);await api.prepareCustomsSettlement(c);
 const users=new Store(c),a=await users.create('alice','fixture-a','Анна','Зорина'),b=await users.create('bob','fixture-b','Борис','Денисов');
 const mine=(await recordAcquisition(c,{owner:'alice',characterId:a.id,acquisitionKey:'customs:fixture-a',model:'sultan'})).vehicle,other=(await recordAcquisition(c,{owner:'bob',characterId:b.id,acquisitionKey:'customs:fixture-b',model:'sultan'})).vehicle;
 await applyCash(c,{owner:'alice',characterId:a.id,operationKey:'fixture:cash',source:'fixture:seed',delta:'100'});
 const f=fixtureStore(c,'alice',a.id,mine.id),g=fixtureStore(c,'bob',b.id,other.id);
 const db={...c};let accepted=true;
 const cfg={...f.config,db,installationAccepted:true,verifyInstalled:(p,scope,snapshot)=>accepted===true};
 const make=cfg=>api.createCustomsSettlement(cfg);
 assert.throws(()=>make({...cfg,installationAccepted:false}));
 const service=make(cfg),otherService=make({...g.config,installationAccepted:true,verifyInstalled:()=>true});
 const begin=(token=key('a'),price='25')=>service.begin(f.p,{orderKey:token,expectedRevision:'1',slot:'engine',option:'level1',expectedPrice:price});
 const capture=async (rev,obs,k)=>{f.obs(obs);const r=await f.store.capture(f.p,rev,k);assert.equal(r.code,'recorded');return r;};
 const balance=()=>readCash(c,'alice',a.id);
 const charges=async()=>Number((await c.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='vehicle:customs'")).rows[0].n);
 await capture('0',observation('native-a'),key('1'));
 return {c,db,f,g,service,otherService,cfg,begin,capture,balance,charges,accepted:v=>accepted=v};
}
test('durable intent first, no charge until exact accepted after snapshot; paid recovery and duplicate do not debit twice',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 assert.equal((await f.begin()).code,'recoveryRequired');assert.equal((await f.begin(key('b'))).code,'recoveryRequired');assert.equal((await f.otherService.recover(f.g.p,key('a'))).code,'unknown');
 assert.equal((await f.service.settle(f.f.p,key('a'),key('1'))).code,'unproven');assert.equal(await f.charges(),0);
 await f.capture('1',observation('native-b',72),key('2'));
 const r=await f.service.settle(f.f.p,key('a'),key('2'));assert.equal(r.code,'paid');assert.equal(r.receipt.price,'25');assert.equal(r.receipt.balanceAfter,'75');
 assert.equal(await f.balance(),'75');assert.equal(await f.charges(),1);
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'replayed');assert.equal(await f.charges(),1);
 f.f.driver(null);assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'paid');
});
test('price, wrong slot, missing native proof and wrong actor cannot create or settle an intent',async t=>{
 const f=await fixture(t);assert.equal((await f.begin(key('a'),'99')).code,'priceChanged');f.accepted(false);assert.equal((await f.begin()).code,'unproven');f.accepted(true);
 assert.equal((await f.begin()).code,'prepared');
 await f.capture('1',observation('native-b',72,true),key('2')); // extra turbo change
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'unproven');
 assert.equal((await f.otherService.settle(f.g.p,key('a'),key('2'))).code,'denied');
 assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');
});
test('insufficient balance leaves durable recovery pending; only verified restored baseline can cancel without debit',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');
 await applyCash(f.c,{owner:'alice',characterId:f.f.identity.characterId,operationKey:'fixture:spent',source:'fixture:spend',delta:'-90'});
 await f.capture('1',observation('native-b',72),key('2'));
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'recoveryRequired');assert.equal(await f.charges(),0);
 assert.equal((await f.service.cancel(f.f.p,key('a'),key('2'))).code,'unproven');
 await f.capture('2',observation('native-c',71),key('3'));f.accepted(false);assert.equal((await f.service.cancel(f.f.p,key('a'),key('3'))).code,'unproven');f.accepted(true);
 assert.equal((await f.service.cancel(f.f.p,key('a'),key('3'))).code,'cancelled');assert.equal(await f.balance(),'10');assert.equal(await f.charges(),0);
 assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'cancelled');
});
test('scope revocation at final commit guard rolls back payment and journal together; exact pending receipt survives',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 const tx=f.db.tx;f.db.tx=(fn,guard)=>tx(fn,()=>{f.f.driver(null);if(guard)guard()});
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'denied');assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 f.f.driver(f.f.original);f.db.tx=tx;assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'paid');assert.equal(await f.charges(),1);
});
test('SQL terminal receipt and immutable terms cannot be rewritten or deleted',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');
 await assert.rejects(f.c.query("UPDATE regal_customs_install_intents SET price=1 WHERE order_key=$1",[key('a')]),/immutable/i);
 await f.capture('1',observation('native-b',72),key('2'));assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'paid');
 await assert.rejects(f.c.query("DELETE FROM regal_customs_install_intents WHERE order_key=$1",[key('a')]),/immutable/i);
});
test('pending receipt discovered after disconnect only by current selected owner; empty is authoritative',async t=>{
 const f=await fixture(t);assert.equal((await f.service.readPending(f.f.p)).code,'none');
 assert.equal((await f.begin()).code,'prepared');f.f.driver(null);
 const r=await f.service.readPending(f.f.p);assert.equal(r.code,'pending');assert.equal(r.receipt.orderKey,key('a'));assert.equal(r.receipt.state,'pending');
 assert.equal((await f.otherService.readPending(f.g.p)).code,'none');
 f.f.selected(null);assert.equal((await f.service.readPending(f.f.p)).code,'denied');
});
test('database refuses a terminal paid row without exact immutable matching charge',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 await assert.rejects(f.c.query("UPDATE regal_customs_install_intents SET state='paid',after_revision=2,balance_after=75,settled_at=now() WHERE order_key=$1",[key('a')]),/constraint|charge/i);
 assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');
});
test('explicit lifecycle invalidation during native/SQL continuation permanently aborts current attempt',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 const tx=f.db.tx;f.db.tx=(fn,guard)=>tx(t=>fn({query:async(...a)=>{const r=await t.query(...a);if(a[0].includes('INSERT INTO regal_cash_ledger'))f.service.invalidate(f.f.p);return r;}}),guard);
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'denied');assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 f.db.tx=tx;assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');
});
test('unknown commit acknowledgement never retries debit; exact recovery returns paid',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 const tx=f.db.tx;f.db.tx=async(...a)=>{await tx(...a);throw Error('ack lost')};
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'unknown');assert.equal(await f.balance(),'75');assert.equal(await f.charges(),1);
 f.db.tx=tx;assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'paid');
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'replayed');assert.equal(await f.charges(),1);
});
test('expired monotonic admission cannot settle a charged operation and cannot infer rollback from timeout',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 const tx=f.db.tx;f.db.tx=(fn,guard)=>tx(t=>fn({query:async(...a)=>{const r=await t.query(...a);if(a[0].includes('UPDATE regal_customs_install_intents'))f.f.time(9000);return r;}}),guard);
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'denied');assert.equal(await f.balance(),'100');assert.equal(await f.charges(),0);
 f.db.tx=tx;assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');
});
test('wrong ledger source or amount cannot satisfy the database terminal constraint',async t=>{
 const f=await fixture(t);assert.equal((await f.begin()).code,'prepared');await f.capture('1',observation('native-b',72),key('2'));
 await applyCash(f.c,{owner:'alice',characterId:f.f.identity.characterId,operationKey:'customs:install:'+key('a'),source:'fixture:wrong',delta:'-1'});
 await assert.rejects(f.c.query("UPDATE regal_customs_install_intents SET state='paid',after_revision=2,balance_after=99,charge_key=$2,settled_at=now() WHERE order_key=$1",[key('a'),'customs:install:'+key('a')]),/exact charge/i);
 assert.equal((await f.service.recover(f.f.p,key('a'))).receipt.state,'pending');assert.equal(await f.charges(),0);
 assert.equal((await f.service.settle(f.f.p,key('a'),key('2'))).code,'conflict');assert.equal(await f.balance(),'99');
});
