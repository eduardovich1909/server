'use strict';
// Dedicated, empty local PG only. The driver and transaction adapter are real.
// The only injected behavior is a selected authorization revocation when the
// application callback resolves, before the production adapter submits COMMIT.
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const bank=require('../packages/rp/economy/fleeca'),cash=require('../packages/rp/economy/cash');
const phone=require('../packages/rp/phone/contacts'),identity=require('../packages/rp/phone/identity');
const owner=require('../packages/rp/vehicles/ownership'),contents=require('../packages/rp/vehicles/typed-fuel-contents'),refuel=require('../packages/rp/vehicles/typed-refuel');
const conf={bind:'127.0.0.1',announce:false},url=process.env.REGAL_DISPOSABLE_COMMIT_GUARD_PG_URL;
const createBoundary=(c,code)=>{
 let live=true,crossings=0,armed=true;
 return {current:()=>live,scoped:{query:c.query,tx:(fn,guard)=>c.tx(async tx=>{
   const out=await fn(tx);
   if(armed&&out.code===code){armed=false;live=false;crossings++;}
   return out;
 },guard)},crossings:()=>crossings,restore(){live=true;}};
};
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
test('real PostgreSQL pre-COMMIT authorization revocation: durable rollback and exact retry',{skip:!url},async t=>{
 // Restrict this integration proof to the dedicated CI or local disposable
 // fixture identity/port alongside the production testConfig validation.
 const config=testConfig(url,conf);
 assert.equal(config.user,'regal_ci');
 assert.ok([35432,55432].includes(config.port),'Use the dedicated CI or local fixture port');
 const probe=new Client(config);await probe.connect();
 try{assert.equal((await probe.query("SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Use an empty disposable fixture');}finally{await probe.end();}
 const adapter=connect(url,conf);
 try{
  const s=await adapter.store(),c=s.connection;
  const a={owner:'guard-a',characterId:(await s.create('guard-a','a','Анна','Зорина')).id};
  const b={owner:'guard-b',characterId:(await s.create('guard-b','b','Борис','Денисов')).id};
  const v={owner:'guard-v',characterId:(await s.create('guard-v','v','Виктор','Северный')).id};
  await t.test('Fleeca withdraw',async()=>{
   await bank.prepareFleeca(c);await bank.prepareCardOpening(c);
   await cash.applyCash(c,{...a,operationKey:'guard:bank:credit',source:'fixture:credit',delta:'110'});
   const pol=bank.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
   assert.equal((await bank.openWithCard(c,pol,{...a,operationKey:'bank:open:guard',branchId:'fixture-branch',...bank.quoteOpening(pol,'standard')})).code,'opened');
   assert.equal((await bank.moveCash(c,{...a,operationKey:'bank:cash:guard:deposit',kind:'deposit',amount:'100'})).code,'applied');
   const p={...a,accountNumber:'1',operationKey:'bank:cash:guard:withdraw',kind:'withdraw',amount:'10'};
   const f=createBoundary(c,'applied'),r=await bank.moveCashAt(f.scoped,p,f.current);
   assert.equal(f.crossings(),1);assert.equal((await bank.readAccount(c,a)).balance,'100');assert.equal(await cash.readCash(c,a.owner,a.characterId),'0');assert.equal(await bank.readCashMoveReceipt(c,p),null);assert.equal(r.code,'denied');
   f.restore();assert.equal((await bank.moveCashAt(f.scoped,p,f.current)).code,'applied');assert.equal((await bank.moveCashAt(f.scoped,p,f.current)).code,'replayed');assert.equal((await bank.readAccount(c,a)).balance,'90');
  });
  await t.test('Phone contact',async()=>{
   await phone.prepareContacts(c);
   for(const [p,n] of [[a,1],[b,2]])assert.equal((await identity.issueIdentity(c,{...p,phoneId:id(n)})).code,'issued');
   const p={...a,targetPhoneId:id(2),revision:'0'},f=createBoundary(c,'added');
   const r=await phone.mutateContactAt(f.scoped,p,'add',f.current);
   assert.equal(f.crossings(),1);assert.deepEqual(await phone.listContacts(c,a),{revision:'0',contacts:[]});assert.equal(r.code,'denied');
   f.restore();assert.equal((await phone.mutateContactAt(f.scoped,p,'add',f.current)).code,'added');assert.equal((await phone.listContacts(c,a)).revision,'1');
  });
  await t.test('Typed fuel purchase',async()=>{
   await refuel.prepareTypedRefuel(c);
   const {vehicle}=await owner.recordAcquisition(c,{...v,acquisitionKey:'fixture:guard-vehicle',model:'sultan'});
   const scope={...v,vehicleId:vehicle.id};
   const pol=contents.createLiquidPolicy({version:'fixture-v1',models:[{model:'sultan',storage:'liquid-ml',types:['Regular']}]});
   await contents.bindTypedContents(c,pol,{...scope,operationKey:'fueltype:guard',mode:'new',policyVersion:'fixture-v1',type:'Regular',capacityMl:5000,initialMl:500});
   await cash.applyCash(c,{...v,operationKey:'guard:fuel:credit',source:'fixture:credit',delta:'100'});
   const p={...scope,operationKey:'typedrefuel:station:'+'a'.repeat(32),stationId:'fixture',model:'sultan',policyVersion:'fixture-v1',type:'Regular',quantityMl:1000,pricePerLitre:'21',expectedCost:'21',expectedCapacityMl:5000,expectedRemainingMl:500,expectedBalance:'100'};
   const f=createBoundary(c,'applied'),r=await refuel.typedRefuelAt(f.scoped,p,f.current);
   assert.equal(f.crossings(),1);assert.equal(await cash.readCash(c,v.owner,v.characterId),'100');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,500);assert.equal(await refuel.readTypedRefuelReceipt(c,scope,p.operationKey),null);assert.equal(r.code,'denied');
   f.restore();assert.equal((await refuel.typedRefuelAt(f.scoped,p,f.current)).code,'applied');assert.equal((await refuel.typedRefuelAt(f.scoped,p,f.current)).code,'replayed');assert.equal(await cash.readCash(c,v.owner,v.characterId),'79');assert.equal((await contents.readTypedContents(c,scope)).remainingMl,1500);
  });
 }finally{await adapter.close();}
});
