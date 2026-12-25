'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {prepareCustomsObservations,createCustomsObservationStore,newObservationKey}=require('../packages/rp/vehicles/customs-observed');
const {fixtureStore,observation,raw}=require('./vehicle-customs-observed-fixture.cjs');
async function fixture(t){
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
 await migrate(c);await prepareOwnership(c);const users=new Store(c),a=await users.create('alice','fixture-a','Анна','Зорина'),b=await users.create('bob','fixture-b','Борис','Денисов');
 const mine=(await recordAcquisition(c,{owner:'alice',characterId:a.id,acquisitionKey:'customs:fixture-a',model:'sultan'})).vehicle;
 const other=(await recordAcquisition(c,{owner:'bob',characterId:b.id,acquisitionKey:'customs:fixture-b',model:'sultan'})).vehicle;
 await prepareCustomsObservations(c);await prepareCustomsObservations(c);
 const db={...c},f=fixtureStore(db,'alice',a.id,mine.id),g=fixtureStore(c,'bob',b.id,other.id);
 return {...f,c,db,g,mine,other};
}
test('existing vehicles stay unknown; accepted complete permanent observed snapshot persists, historically only',async t=>{
 const f=await fixture(t),key=newObservationKey();
 assert.deepEqual(await f.store.readLatest(f.p),{code:'unknown',revision:'0'});
 assert.throws(()=>createCustomsObservationStore({...f.config,nativeReadAccepted:false}));
 f.obs(observation('native-a',71,false,'preview'));assert.equal((await f.store.capture(f.p,'0',key)).code,'unproven');
 f.obs(observation('native-a'));f.permanent(false);assert.equal((await f.store.capture(f.p,'0',key)).code,'unproven');f.permanent(true);
 f.obs({kind:'confirmed',revision:'native-a',values:[{slot:'engine',nativeValue:71}]});assert.equal((await f.store.capture(f.p,'0',key)).code,'unproven');
 f.obs(observation('native-a',999));assert.equal((await f.store.capture(f.p,'0',key)).code,'unproven');
 f.obs(observation('native-a'));const r=await f.store.capture(f.p,'0',key);assert.equal(r.code,'recorded');assert.equal(r.observation.revision,'1');assert.equal(r.observation.current,false);
 assert.deepEqual(r.observation.parts,[{slot:'engine',option:'stock'},{slot:'turbo',option:'off'}]);assert.equal(r.observation.catalogVersion,'fixture-v1');assert.equal(r.observation.installEnabled,false);
 assert.equal(r.observation.nativeRevision,undefined);assert.equal((await f.store.readLatest(f.p)).observation.revision,'1');
 assert.equal((await f.g.store.recover(f.g.p,key)).code,'unknown');
 assert.equal((await f.store.capture(f.p,'0',key)).code,'conflict');
 f.driver(null);assert.equal((await f.store.readLatest(f.p)).code,'denied');assert.deepEqual((await f.store.recover(f.p,key)).observation,r.observation);
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_customs_observations')).rows[0].n,1);
});
test('exact CAS and monotone ABA revisions, immutable records, catalog version conflict, no automatic migration',async t=>{
 const f=await fixture(t),a=newObservationKey(),b=newObservationKey(),c=newObservationKey();await f.store.capture(f.p,'0',a);
 assert.equal((await f.store.capture(f.p,'1',newObservationKey())).code,'unchanged');
 f.obs(observation('native-b',72));assert.equal((await f.store.capture(f.p,'0',b)).code,'stale');assert.equal((await f.store.capture(f.p,'1',b)).code,'recorded');
 f.obs(observation('native-a'));assert.equal((await f.store.capture(f.p,'2',c)).code,'conflict');
 f.obs(observation('native-c'));assert.equal((await f.store.capture(f.p,'2',c)).observation.revision,'3');
 assert.equal((await f.store.recover(f.p,a)).observation.revision,'1');
 const changed=raw();changed.models[0].slots[0].options[1].price='99';const conflict=fixtureStore(f.db,'alice',f.identity.characterId,f.mine.id,{catalog:changed,approved:{version:changed.version,digest:customsDigest(changed),registeredModels:['sultan']}});
 assert.equal((await conflict.store.capture(conflict.p,'3',newObservationKey())).code,'policyMismatch');
 const cross=fixtureStore(f.db,'bob',f.g.identity.characterId,f.other.id,{catalog:changed,approved:{version:changed.version,digest:customsDigest(changed),registeredModels:['sultan']}});
 assert.equal((await cross.store.capture(cross.p,'0',newObservationKey())).code,'policyMismatch');
 changed.version='fixture-v2';const versioned=fixtureStore(f.db,'alice',f.identity.characterId,f.mine.id,{catalog:changed,approved:{version:changed.version,digest:customsDigest(changed),registeredModels:['sultan']}});
 assert.equal((await versioned.store.capture(versioned.p,'3',newObservationKey())).code,'policyMismatch');
 await assert.rejects(f.c.query('UPDATE regal_customs_observations SET revision=9 WHERE vehicle_id=$1',[f.mine.id]),/immutable/i);
 await assert.rejects(f.c.query('DELETE FROM regal_customs_observations WHERE vehicle_id=$1',[f.mine.id]),/immutable/i);
 await assert.rejects(f.c.query('UPDATE regal_owned_vehicles SET character_id=$1 WHERE id=$2',[f.g.identity.characterId,f.mine.id]),/foreign key/i);
});
test('actual driver loss after insert rolls back; lost context after commit only exact historical recovery',async t=>{
 const f=await fixture(t),a=newObservationKey(),tx=f.db.tx;
 f.db.tx=fn=>tx(t=>fn({query:async(...args)=>{const r=await t.query(...args);if(args[0].includes('INSERT INTO regal_customs_observations'))f.driver(null);return r;}}));
 assert.equal((await f.store.capture(f.p,'0',a)).code,'denied');assert.equal((await f.store.recover(f.p,a)).code,'unknown');
 f.driver(f.original);f.db.tx=async fn=>{const r=await tx(fn);f.driver(null);return r;};
 const b=newObservationKey();assert.equal((await f.store.capture(f.p,'0',b)).code,'unknown');
 const reopened=fixtureStore(f.c,'alice',f.identity.characterId,f.mine.id);assert.equal((await reopened.store.recover(reopened.p,b)).observation.revision,'1');
 assert.equal((await f.g.store.recover(f.g.p,b)).code,'unknown');
});
test('proof changes during SQL abort observation, repeated native revision with changed part conflicts, ownership never inferred',async t=>{
 const f=await fixture(t),key=newObservationKey(),tx=f.db.tx;
 f.db.tx=fn=>tx(t=>fn({query:async(...args)=>{const r=await t.query(...args);if(args[0].includes('INSERT INTO regal_customs_observation_catalogs'))f.obs(observation('native-b',72));return r;}}));
 assert.equal((await f.store.capture(f.p,'0',key)).code,'unproven');assert.equal((await f.store.recover(f.p,key)).code,'unknown');
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_customs_observation_catalogs')).rows[0].n,0);
 f.db.tx=tx;f.obs(observation('native-a'));assert.equal((await f.store.capture(f.p,'0',key)).code,'recorded');
 f.obs(observation('native-a',72));assert.equal((await f.store.capture(f.p,'1',newObservationKey())).code,'conflict');
 f.driver({...f.original,vehicleId:f.other.id});assert.equal((await f.store.capture(f.p,'0',newObservationKey())).code,'denied');assert.equal((await f.store.readLatest(f.p)).code,'denied');
});
test('pending capture cannot race another operation, explicit invalidate during SQL prevents publish and write',async t=>{
 const f=await fixture(t),key=newObservationKey(),tx=f.db.tx;let release;
 f.db.tx=fn=>tx(t=>fn({query:(...args)=>new Promise(resolve=>{release=()=>resolve(t.query(...args));})}));
 const work=f.store.capture(f.p,'0',key);
 // PGlite opens transaction asynchronously; wait only for deterministic test barrier.
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await f.store.capture(f.p,'0',newObservationKey())).code,'busy');
 f.store.invalidate(f.p);f.db.tx=tx;release();assert.equal((await work).code,'denied');
 assert.equal((await f.store.recover(f.p,key)).code,'unknown');
});
