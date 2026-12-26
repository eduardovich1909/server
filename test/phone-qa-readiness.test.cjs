'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install}=require('../packages/rp/phone/preview-session');
const NS='regal:phonePreview:',qa={REGAL_AUTH_ENABLED:'1',REGAL_QA_PHONE_PREVIEW_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)};
const qaConfig={bind:'127.0.0.1',announce:false,port:22105};
const ordinary={REGAL_AUTH_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'};
const identifier='phone:12345678-1234-4123-8123-123456789abc';
function fixture({accepted=true,env=qa,config=qaConfig}={}){
 const events=new Map(),out=[],queries=[];
 const a={owner:'account:7',characterId:'1'},b={owner:'account:8',characterId:'2'},other={owner:'account:9',characterId:'3'};
 const p={id:1,health:100,call:(n,args)=>out.push([1,n,...args])},q={id:2,health:100,call:(n,args)=>out.push([2,n,...args])};
 const f={a,b,other,p,q,out,queries,now:1000,selected:a,row:{phoneId:identifier},getStoreCalls:0};
 const connection={query(sql,params){queries.push([sql,params]);assert.match(sql,/^SELECT p\.phone_id/);assert.match(sql,/WHERE ch.owner_id=\$1 AND ch.id=\$2$/);return f.delayQuery?f.delayQuery():Promise.resolve({rows:f.row?[f.row]:[]});},tx(){throw Error('readiness must not use transaction/DDL');}};
 const mp={events:{add:(n,fn)=>events.set(n,fn)},players:{at:i=>{f.atCalls=(f.atCalls||0)+1;f.onAt?.();return i===p.id?(f.poolReplacement||p):i===q.id?q:null;},exists:v=>v===p||v===q}};
 f.installed=install(mp,{env,config,getIdentity:v=>{f.onIdentity?.(v);return v===p?f.selected:b;},getStore:()=>{f.getStoreCalls++;return f.delayStore?f.delayStore():{connection};},now:()=>f.now,identityReadinessQaAccepted:accepted});
 f.open=(actor=p)=>{events.get(NS+'open')(actor,'req1');return out.at(-1)?.[3];};
 f.read=(token,seq=1,actor=p,...extra)=>events.get(NS+'read')(actor,token,seq,'identityReadiness',...extra);
 f.death=()=>events.get('playerDeath')(p);
 return f;
}
test('explicit isolated QA readiness reads exact own character with SELECT and returns only enum; no foreign identity authority',async()=>{
 const f=fixture(),token=f.open();
 await f.read(token,1,f.q);await f.read('f'.repeat(32));await f.read(token,1,f.p,'2');assert.equal(f.getStoreCalls,0);
 await f.read(token);assert.deepEqual(f.queries.map(x=>x[1]),[['account:7','1']]);assert.deepEqual(f.out.at(-1),[1,NS+'identityReadiness',token,1,'identityReady']);
 f.now+=500;f.row={phoneId:null};await f.read(token,2);assert.deepEqual(f.out.at(-1),[1,NS+'identityReadiness',token,2,'unissued']);
 f.now+=500;f.row=null;await f.read(token,3);assert.deepEqual(f.out.at(-1),[1,NS+'identityReadiness',token,3,'unavailable']);
 f.now+=500;f.row={phoneId:'invalid'};await f.read(token,4);assert.deepEqual(f.out.at(-1),[1,NS+'identityReadiness',token,4,'unavailable']);
 f.now+=500;f.delayQuery=()=>Promise.reject(Error('missing relation regal_phone_identities'));await f.read(token,5);assert.deepEqual(f.out.at(-1),[1,NS+'identityReadiness',token,5,'unavailable']);
 assert.equal(f.queries.length,5);assert.ok(!JSON.stringify(f.out).includes(identifier));
});
test('no readiness query without explicit acceptance, isolated QA proof, allowlisted selected identity, exact next sequence',async()=>{
 for(const options of [{accepted:false},{accepted:'true'},{env:ordinary,config:{bind:'127.0.0.1',announce:false,port:22005}}]){
  const f=fixture(options),token=f.open();await f.read(token);assert.equal(f.getStoreCalls,0);assert.equal(f.out.length,1);
 }
 const f=fixture();f.selected=f.other;f.open();assert.equal(f.out.length,0);
 f.selected=f.a;f.now+=500;const token=f.open();await f.read(token,2);assert.equal(f.getStoreCalls,0);
 await f.read(token);await f.read(token);await f.read(token,2);assert.equal(f.getStoreCalls,1);
});
test('awaited read loses scope on expiry, rekey, mutable scope, death, switch, and clock reversal; no stale reply',async()=>{
 for(const invalid of [f=>{f.now+=8000;},f=>{f.now+=500;f.open();},f=>{f.a.characterId='2';},f=>f.death(),f=>{f.selected=f.b;},f=>{f.now=999;}]){
  const f=fixture(),token=f.open();let resolve,started;const atQuery=new Promise(r=>started=r);
  f.delayQuery=()=>{started();return new Promise(r=>resolve=r);};
  const pending=f.read(token);await Promise.race([atQuery,pending]);assert.equal(typeof resolve,'function');
  invalid(f);const count=f.out.length;resolve({rows:[{phoneId:identifier}]});await pending;
  assert.equal(f.out.length,count);
 }
 const f=fixture(),token=f.open();f.delayStore=()=>{f.now=1300;return {connection:{query:()=>{f.now=1200;return {rows:[{phoneId:identifier}]};}}};};
 await f.read(token);assert.equal(f.out.length,1);
});
test('owner change during store acquisition blocks SQL; expired token and invalid QA proof never read',async()=>{
 const f=fixture(),token=f.open();let resolve;
 f.delayStore=()=>new Promise(r=>resolve=r);
 const pending=f.read(token);f.selected=f.b;resolve({connection:{query(){f.queries.push('unexpected');throw Error('must not query');}}});await pending;
 assert.equal(f.queries.length,0);assert.equal(f.out.length,1);
 f.selected=f.a;f.now+=60000;await f.read(token,2);assert.equal(f.getStoreCalls,1);
 const denied=fixture({env:{...qa,REGAL_QA_BOOT_ID:undefined}});assert.equal(denied.installed,null);
});
test('native numeric player rekey during SELECT revokes original readiness token even if ID later restored',async()=>{
 const f=fixture(),token=f.open();let resolve,started;const atQuery=new Promise(r=>started=r);
 f.delayQuery=()=>{started();return new Promise(r=>resolve=r);};
 const pending=f.read(token);await atQuery;f.p.id=9;resolve({rows:[{phoneId:identifier}]});await pending;
 assert.equal(f.out.length,1);
 f.p.id=1;f.delayQuery=null;f.now+=500;await f.read(token,2);
 assert.equal(f.queries.length,1);assert.equal(f.out.length,1);
 const fresh=f.open();assert.notEqual(fresh,token);await f.read(fresh);
 assert.equal(f.out.at(-1)[4],'identityReady');
});
test('native ID rekey before read or inside selected callback fails closed and cannot revive old readiness',async()=>{
 for(const mode of ['before','during']){
  const f=fixture(),token=f.open();
  if(mode==='before')f.p.id=9;
  else f.onIdentity=()=>{f.p.id=9;};
  await f.read(token);assert.equal(f.getStoreCalls,0);assert.equal(f.out.length,1);
  f.onIdentity=null;f.p.id=1;f.now+=500;
  await f.read(token);await f.read(token,2);assert.equal(f.getStoreCalls,0);
 }
});
test('native rekey during selection at open does not authorize readiness at later stable ID',async()=>{
 const f=fixture();f.onIdentity=()=>{f.p.id=9;};const token=f.open();f.onIdentity=null;
 await f.read(token);assert.equal(f.getStoreCalls,0);
});
test('original numeric ID with a replacement pool object revokes readiness even after original returns',async()=>{
 const f=fixture(),token=f.open();
 f.poolReplacement={id:1,health:100};await f.read(token);assert.equal(f.getStoreCalls,0);
 f.poolReplacement=null;f.now+=500;await f.read(token);assert.equal(f.getStoreCalls,0);
 const fresh=f.open();await f.read(fresh);assert.equal(f.out.at(-1)[4],'identityReady');
});

test('QA readiness final native boundary cannot send after actor death or selected identity replacement',async()=>{
 const baseline=fixture(),token=baseline.open();baseline.atCalls=0;await baseline.read(token);const finalAt=baseline.atCalls;
 assert.equal(baseline.out.length,2);
 for(const change of [f=>f.death(),f=>{f.selected=f.b;},f=>{f.a.characterId='3';}]){
  const f=fixture(),token=f.open();f.atCalls=0;f.onAt=()=>{if(f.atCalls===finalAt)change(f);};
  await f.read(token);assert.equal(f.out.length,1);
  f.onAt=null;f.selected=f.a;f.a.characterId='1';f.now+=500;await f.read(token,2);assert.equal(f.out.length,1);
  const fresh=f.open();assert.notEqual(fresh,token);await f.read(fresh);assert.equal(f.out.at(-1)[4],'identityReady');
 }
});
