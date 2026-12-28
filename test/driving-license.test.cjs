'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {prepareLicenses,listLicenses,hasLicense,createExamRegistry,normalizeRoute}=require('../packages/rp/driving-school/licenses');
const point=x=>({x,y:0,z:30,dimension:0});
const route={id:'training-a',category:'A',modelHash:123,maxSeconds:120,points:[point(0),point(25),point(50)]};
function driving(db,identity,routeConfig=route){
 let tick=1000,ctx=identity,assigned=true;
 const player={health:100,seat:0,dimension:0,position:point(0)};
 const vehicle={model:routeConfig.modelHash,dimension:0,position:point(0),velocity:{x:0,y:0,z:0},bodyHealth:1000,engineHealth:1000,getOccupant:s=>s===0?player:null};player.vehicle=vehicle;
 const registry=createExamRegistry(db,{routes:[routeConfig],getContext:p=>p===player?ctx:null,ownsExamVehicle:(p,v,r)=>assigned&&p===player&&v===vehicle&&r.id===routeConfig.id,now:()=>tick});
 return {registry,player,vehicle,context:v=>{ctx=v;},assign:v=>{assigned=v;},begin:()=>registry.begin(player,vehicle,routeConfig.id),pulse:()=>registry.pulse(player),
 move:async(x,ms=500,speed=10)=>{tick+=ms;player.position=point(x);vehicle.position=point(x);vehicle.velocity={x:speed,y:0,z:0};return registry.pulse(player);}};
}
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareLicenses(c);await prepareLicenses(c);
 const store=new Store(c);
 const a={owner:'alice',characterId:(await store.create('alice','drive-a','Анна','Север')).id};
 const b={owner:'bob',characterId:(await store.create('bob','drive-b','Игорь','Савинов')).id};
 return {c,a,b};
}
async function complete(f){for(const x of [5,10,15,20,25,30,35,40,45])await f.move(x);return f.move(50,500,0);}
test('routes require real coherent server configuration, categories and separated same-world checkpoints',()=>{
 assert.deepEqual(normalizeRoute(route),route);
 for(const raw of [{...route,category:'ALL'},{...route,modelHash:0},{...route,maxSeconds:2},{...route,points:[point(0),point(1),point(50)]},{...route,points:[point(0),point(25),{...point(50),dimension:1}]},{...route,points:[point(0),point(25),point(0)]}])assert.equal(normalizeRoute(raw),null);
});
test('ordered native exam gives only its category, no grant at start or intermediate checkpoint, durable owner-scoped license',async t=>{
 const {c,a,b}=await fixture(t);const f=driving(c,a);
 assert.deepEqual(await listLicenses(c,a.owner,a.characterId),[]);
 assert.equal((await f.begin()).code,'started');
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
 for(const x of [5,10,15,20,25,30,35,40,45])await f.move(x);
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
 const out=await f.move(50,500,0);assert.equal(out.code,'passed');
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),true);assert.equal(await hasLicense(c,a.owner,a.characterId,'B'),false);
 assert.equal(await hasLicense(c,b.owner,a.characterId,'A'),false);assert.equal(await hasLicense(c,b.owner,b.characterId,'A'),false);
 assert.equal((await listLicenses(c,a.owner,a.characterId))[0].category,'A');
 assert.equal((await f.pulse()).code,'missing');
 assert.equal((await driving(c,a).begin()).code,'already_licensed');
 const bRoute={...route,id:'training-b',category:'B',modelHash:234};
 const car=driving(c,a,bRoute);assert.equal((await car.begin()).code,'started');assert.equal((await complete(car)).code,'passed');
 assert.deepEqual((await listLicenses(c,a.owner,a.characterId)).map(r=>r.category),['A','B']);
});
test('wrong car/passenger, teleport, speeding, damage, death, disconnect or sampling gap cannot issue rights',async t=>{
 const {c,a}=await fixture(t);
 for(const reason of ['unassigned','passenger','teleport','speed','damage','death','logout','gap','switch-car','wrong-model']){
  const f=driving(c,a);
  if(reason==='unassigned')f.assign(false);if(reason==='passenger')f.player.seat=1;if(reason==='wrong-model')f.vehicle.model=999;
  const start=await f.begin();
  if(['unassigned','passenger','wrong-model'].includes(reason)){assert.equal(start.code,'denied');continue;}
  assert.equal(start.code,'started');
  if(reason==='damage')f.vehicle.bodyHealth=800;
  if(reason==='death')f.player.health=0;
  if(reason==='logout')f.context(null);
  if(reason==='switch-car')f.player.vehicle={};
  const r=await f.move(reason==='teleport'?50:5,reason==='gap'?3000:500,reason==='speed'?40:10);
  assert.equal(r.code,'failed',reason);assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
 }
});
test('cancel and native context loss during the grant transaction roll back license',async t=>{
 const {c,a}=await fixture(t);
 let f;const guarded={query:(...args)=>c.query(...args),tx:fn=>c.tx(t=>fn({query:async(sql,args)=>{
  const r=await t.query(sql,args);if(sql.startsWith('INSERT INTO regal_driving_licenses'))f.context(null);return r;
 }}))};
 f=driving(guarded,a);assert.equal((await f.begin()).code,'started');assert.equal((await complete(f)).code,'failed');
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
 const retry=driving(c,a);assert.equal((await retry.begin()).code,'started');retry.registry.cancel(retry.player);assert.equal((await retry.pulse()).code,'missing');
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
});
// Inject lifecycle loss after the business callback returns, not within the
// INSERT promise. The underlying SQL transaction is real PGlite/PostgreSQL.
function cancelBeforeCommit(c,cancel){
 return {query:(...args)=>c.query(...args),tx:async(fn,guard)=>c.tx(async tx=>{
  const out=await fn(tx);
  if(out.code==='passed')cancel();
  return out;
 },guard)};
}
test('cancel after final exam callback before COMMIT never issues a license; a new exam can pass',async t=>{
 const {c,a}=await fixture(t);let f,cancelled=0;
 // PGlite's transaction API has no pre-COMMIT hook. Adapt its real transaction
 // to the same guard contract as database.js so a thrown guard rolls it back.
 const guarded={query:(...args)=>c.query(...args),tx:(fn,guard)=>c.tx(async tx=>{
  const out=await fn(tx);if(guard)guard();return out;
 })};
 f=driving(cancelBeforeCommit(guarded,()=>{cancelled++;f.registry.cancel(f.player);}),a);
 assert.equal((await f.begin()).code,'started');
 const r=await complete(f);
 assert.equal(cancelled,1);
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),false);
 assert.equal(r.code,'failed');
 const next=driving(c,a);assert.equal((await next.begin()).code,'started');
 assert.equal((await complete(next)).code,'passed');
 assert.equal((await listLicenses(c,a.owner,a.characterId)).length,1);
});
test('revocation only after a genuine exam COMMIT preserves the earned license',async t=>{
 const {c,a}=await fixture(t);let f;
 const boundary={query:(...args)=>c.query(...args),tx:async(fn,guard)=>{
  const out=await c.tx(async tx=>{const r=await fn(tx);if(guard)guard();return r;});
  if(out.code==='passed')f.registry.cancel(f.player);
  return out;
 }};
 f=driving(boundary,a);assert.equal((await f.begin()).code,'started');
 assert.equal((await complete(f)).code,'passed');
 assert.equal(await hasLicense(c,a.owner,a.characterId,'A'),true);
 assert.equal((await f.pulse()).code,'missing');
 assert.equal((await driving(c,a).begin()).code,'already_licensed');
});
test('cancelled async begin cannot drop newer reservation for the same native vehicle',async t=>{
 const {c,a}=await fixture(t);let deferred;
 const wrapper={query:(sql,args)=>{if(!deferred&&sql.startsWith('SELECT id FROM regal_characters'))return new Promise(resolve=>deferred=()=>c.query(sql,args).then(resolve));return c.query(sql,args);},tx:fn=>c.tx(fn)};
 const f=driving(wrapper,a);const old=f.begin();f.registry.cancel(f.player);
 const newer=await f.begin();assert.equal(newer.code,'started');
 deferred();assert.equal((await old).code,'denied');
 assert.equal((await f.begin()).code,'busy');
 assert.equal((await complete(f)).code,'passed');
});
test('real PostgreSQL driving license: concurrent exam completions produce one durable category', {skip:!process.env.REGAL_DISPOSABLE_LICENSE_PG_URL},async()=>{
 const {Client}=require('pg'),{testConfig}=require('../packages/rp/characters/domain'),{connect}=require('../packages/rp/characters/database');
 const url=process.env.REGAL_DISPOSABLE_LICENSE_PG_URL,config={bind:'127.0.0.1',announce:false};
 const probe=new Client(testConfig(url,config));await probe.connect();
 try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected new disposable database');}finally{await probe.end();}
 const x=connect(url,config),y=connect(url,config);let id,other;
 try{
  const [a,b]=await Promise.all([x.store(),y.store()]);const c=a.connection,d=b.connection;
  await Promise.all([prepareLicenses(c),prepareLicenses(d)]);
  id=(await a.create('alice','exam-pg-a','Анна','Север')).id;other=(await b.create('bob','exam-pg-b','Игорь','Савинов')).id;
  const f=driving(c,{owner:'alice',characterId:id}),g=driving(d,{owner:'alice',characterId:id});
  assert.equal((await f.begin()).code,'started');assert.equal((await g.begin()).code,'started');
  const results=await Promise.all([complete(f),complete(g)]);
  assert.deepEqual(results.map(r=>r.code).sort(),['already_licensed','passed']);
  assert.deepEqual(results[0].license,results[1].license);
  assert.equal((await listLicenses(c,'alice',id)).length,1);assert.equal(await hasLicense(d,'bob',id,'A'),false);
  assert.equal(await hasLicense(d,'bob',other,'A'),false);
  // Exercise the real database.js synchronous guard on a separate character
  // with an independent pool observing the committed rows.
  const scope={owner:'bob',characterId:other};let stopped;
  stopped=driving(cancelBeforeCommit(c,()=>stopped.registry.cancel(stopped.player)),scope);
  assert.equal((await stopped.begin()).code,'started');
  const denied=await complete(stopped);
  assert.equal(await hasLicense(d,scope.owner,scope.characterId,'A'),false);
  assert.equal(denied.code,'failed');
  const again=driving(c,scope);assert.equal((await again.begin()).code,'started');
  assert.equal((await complete(again)).code,'passed');
  assert.equal((await listLicenses(d,scope.owner,scope.characterId)).length,1);

 }finally{await Promise.all([x.close(),y.close()]);}
 const restart=connect(url,config);try{const c=(await restart.store()).connection;assert.equal(await hasLicense(c,'alice',id,'A'),true);assert.equal(await hasLicense(c,'alice',id,'B'),false);}finally{await restart.close();}
});
