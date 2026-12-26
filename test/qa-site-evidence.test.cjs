'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateSiteEvidence}=require('../packages/rp/qa/site-evidence');
const SHA='a'.repeat(40),observation=()=>({version:1,source:'rage-server-observed',wrapperBuildSha:SHA,observedTick:123,
 position:{x:1.25,y:-2.5,z:30.75,dimension:0},heading:90});
const attestation=()=>({label:'branch-candidate',purpose:'fleeca-branch',model:'fixture_clerk',radius:2,
 observationConfirmed:true,labelConfirmed:true,purposeConfirmed:true,modelConfirmed:true,radiusConfirmed:true,clearanceConfirmed:true});
const input=()=>({expectedWrapperBuildSha:SHA,observation:observation(),attestation:attestation()});
test('strict observed DTO plus explicit separate operator attestations returns immutable candidate only',()=>{
 const raw=input(),v=validateSiteEvidence(raw);assert.ok(v);assert.deepEqual(v,{version:1,kind:'operator-site-candidate',nativeAccepted:false,
 observation:raw.observation,attestation:raw.attestation});
 assert.ok(Object.isFrozen(v)&&Object.isFrozen(v.observation.position)&&Object.isFrozen(v.attestation));
 raw.observation.position.x=99;raw.attestation.radius=100;assert.equal(v.observation.position.x,1.25);assert.equal(v.attestation.radius,2);
 assert.equal(v.locations,undefined);assert.equal(v.enabled,undefined);
});
test('unknown build, source, geometry, private fields and false/missing manual evidence fail closed',()=>{
 for(const mutate of [
  x=>x.expectedWrapperBuildSha='b'.repeat(40),x=>x.observation.wrapperBuildSha='A'.repeat(40),
  x=>x.observation.source='client',x=>x.observation.observedTick=-1,x=>x.observation.position.x=Infinity,
  x=>x.observation.position.dimension=-1,x=>x.observation.heading=360,x=>x.observation.owner='private',
  x=>x.observation.position.actorId=1,x=>x.attestation.account='private',x=>x.attestation.label='a@b',
  x=>x.attestation.radius=0,x=>x.attestation.purpose='unknown',x=>x.attestation.model=null,
  x=>delete x.attestation.observationConfirmed,x=>x.attestation.clearanceConfirmed=false,
  x=>x.attestation.modelConfirmed=false,x=>x.nativeAccepted=true
 ]){
  const raw=input();mutate(raw);assert.equal(validateSiteEvidence(raw),null);
 }
});
test('all supported purposes are explicit; ATM model absence is explicit, observations never auto-label',()=>{
 for(const purpose of ['fleeca-atm','fuel-point','school-kiosk','school-slot','school-checkpoint','dealer','delivery-office','delivery-warehouse']){
  const raw=input();raw.attestation.purpose=purpose;raw.attestation.model=purpose==='fleeca-atm'?null:'fixture_model';
  assert.equal(validateSiteEvidence(raw)?.attestation.purpose,purpose);
 }
 const atm=input();atm.attestation.purpose='fleeca-atm';assert.equal(validateSiteEvidence(atm),null);
 assert.equal(validateSiteEvidence({expectedWrapperBuildSha:SHA,observation:observation()}),null);
});
test('accessors and hidden extra private metadata never become evidence; actual measurement DTO is compatible',()=>{
 const bad=input();Object.defineProperty(bad.observation.position,'x',{enumerable:true,get(){throw Error('must not invoke');}});
 assert.equal(validateSiteEvidence(bad),null);
 const hidden=input();Object.defineProperty(hidden.attestation,'owner',{value:'private'});assert.equal(validateSiteEvidence(hidden),null);
 const {createMeasurement}=require('../packages/rp/qa/site-measurement');
 const proof={buildSha:SHA,resourceDigest:'b'.repeat(64),bootId:'c'.repeat(32)},p={id:1,health:100,vehicle:null,
  position:{x:1.25,y:-2.5,z:30.75},dimension:0,heading:90},identity=Object.freeze({owner:'account:7',characterId:'1'});
 const measure=createMeasurement({players:{at:id=>id===1?p:null,exists:x=>x===p}},{
  env:{REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',
   REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_BUILD_SHA:SHA,REGAL_QA_RESOURCE_DIGEST:proof.resourceDigest,REGAL_QA_BOOT_ID:proof.bootId},
  config:{bind:'127.0.0.1',announce:false,port:22105},proof,qaAccepted:true,player:p,getSelectedIdentity:()=>identity,now:()=>123});
 const raw=measure.sample();assert.ok(raw);const candidate=validateSiteEvidence({expectedWrapperBuildSha:SHA,observation:raw,attestation:attestation()});
 assert.deepEqual(candidate.observation,raw);assert.equal(candidate.nativeAccepted,false);
 assert.equal(require('../packages/rp/economy/fleeca-site-profile').createSiteProfile(candidate),null);
});
