'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {applyCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const {install}=require('../packages/rp/economy/fleeca-read-command');
const env={REGAL_FLEECA_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'};
const config={bind:'127.0.0.1',announce:false,port:22005};
const locations=[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
 {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
function fixtureBus(){
  const players=new Map(),peds=new Map(),identities=new Map(),commands=new Map(),events=new Map(),messages=[];
  let now=100000,time={hour:10,minute:0};
  const player=(id,x=0)=>{const p={id,dimension:0,position:{x,y:0,z:0},health:100,vehicle:null,outputChatBox:m=>messages.push([id,m])};players.set(id,p);return p;};
  const npc={id:99,position:{x:0,y:0,z:0},dimension:0};peds.set(99,npc);
  const pool=m=>({at:id=>m.get(id),exists:v=>m.get(v.id)===v});
  const mp={players:pool(players),peds:pool(peds),events:{addCommand:(k,v)=>commands.set(k,v),add:(k,v)=>events.set(k,v)}};
  const options={env,config,locations,nativeReadAccepted:true,getSelectedIdentity:p=>identities.get(p),getBranchNpc:()=>npc,readGameTime:()=>time,now:()=>now};
  return {mp,options,player,players,peds,identities,commands,events,messages,advance:(ms=5000)=>now+=ms,time:v=>time=v};
}
test('closed read command installs only explicit private profile and verified supplied site callbacks, no DB at boot',()=>{
  const f=fixtureBus(),getStore=()=>assert.fail('DB touched');
  for(const overrides of [{env:{...env,REGAL_FLEECA_READ_ENABLED:'0'}},{env:{...env,REGAL_AUTH_ENABLED:'0'}},
    {env:{...env,REGAL_QA_DATABASE_URL:'x'}},{config:{...config,announce:true}},{locations:undefined},{nativeReadAccepted:false},{readGameTime:undefined}]){
    assert.equal(install(f.mp,{...f.options,getStore,...overrides}),null);assert.equal(f.commands.size,0);
  }
  assert.ok(install(f.mp,{...f.options,getStore}));assert.ok(f.commands.has('bank'));
});
test('actual bank command reads owned paid account and exact historical receipt only at branch or ATM, no raw keys or shared chat',async t=>{
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};
  await migrate(c);await b.prepareCashMoveIntents(c);const store=new Store(c);
  const own={owner:'alice',characterId:(await store.create('alice','a','Анна','Иванова')).id};
  const other={owner:'bob',characterId:(await store.create('bob','b','Борис','Иванов')).id};
  const policy=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  await applyCash(c,{...own,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  await b.openWithCard(c,policy,{...own,branchId:'fixture-branch',operationKey:'bank:open:fixture',...b.quoteOpening(policy,'standard')});
  await b.moveCash(c,{...own,operationKey:'bank:cash:legacy',kind:'deposit',amount:'5'});
  await b.settleCashMoveIntent(c,{...own,accountNumber:'1',operationKey:'bank:cash:actual',kind:'deposit',amount:'20',fee:'0',
    tariff:'standard',openingOperationKey:'bank:open:fixture',openingPolicyVersion:'fixture-open',initialFee:'10',
    policyVersion:'fixture-cash',entitlementProofId:'fixture-current',siteId:'fixture-branch',siteKind:'branch',maxAmount:'30',limitBasis:'single-operation'},()=>true);
  const f=fixtureBus(),p=f.player(1),q=f.player(2),guest=f.player(3);f.identities.set(p,own);f.identities.set(q,other);
  let loads=0;
  install(f.mp,{...f.options,getStore:()=>{loads++;return store;}});
  const command=f.commands.get('bank');
  await command(guest,'');await command(p,'2','2');assert.equal(loads,0);
  p.position.x=100;await command(p,'');assert.equal(loads,0);
  p.position.x=0;f.advance();f.time({hour:13,minute:0});await command(p,'');assert.equal(loads,0);
  f.advance();f.time({hour:10,minute:0});await command(p,'');
  const lines=f.messages.filter(([id])=>id===1).map(([,m])=>m);
  assert.ok(lines.some(m=>m.includes('Баланс счёта: $25')));assert.ok(lines.some(m=>m.includes('Пополнение')&&m.includes('$20')&&m.includes('комиссия $0')));
  assert.ok(!JSON.stringify(lines).includes('bank:cash:actual'));
  assert.equal(f.messages.filter(([id])=>id===2).length,0);
  f.advance();await command(q,'');assert.ok(f.messages.filter(([id])=>id===2).some(([,m])=>m.includes('не открыт')));
  p.position.x=10;f.time({hour:23,minute:0});f.advance();await command(p,'');
  assert.ok(f.messages.filter(([id])=>id===1).at(-1)[1].includes('История'));
  assert.equal((await b.readAccount(c,own)).balance,'25');
  // Read-only lazy connection and request bounds, no extra monetary writes.
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,2);
  const before=f.messages.length;await command(p,'');assert.equal(f.messages.length,before);
});
test('command drops stale identity/NPC/location and late read without exposing previous player balance',async t=>{
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:fn=>db.transaction(fn)};
  await migrate(c);await b.prepareCardOpening(c);const store=new Store(c);
  const own={owner:'alice',characterId:(await store.create('alice','a','Анна','Иванова')).id};
  await applyCash(c,{...own,operationKey:'fixture:credit',source:'fixture:credit',delta:'100'});
  const policy=b.createOpeningPolicy({version:'fixture-open',fees:{standard:'10',premium:'20',luxury:'30'}});
  await b.openWithCard(c,policy,{...own,branchId:'fixture-branch',operationKey:'bank:open:fixture',...b.quoteOpening(policy,'standard')});
  const f=fixtureBus(),p=f.player(1);f.identities.set(p,own);
  let pause=false,release,started,entered;
  const blocked={connection:{query:async(...a)=>{
    const r=await c.query(...a);
    if(pause){pause=false;await new Promise(resolve=>{release=resolve;entered();});}
    return r;
  }}};
  install(f.mp,{...f.options,getStore:()=>blocked});const command=f.commands.get('bank');
  const npc=f.peds.get(99);f.peds.set(99,{...npc});await command(p,'');assert.ok(!f.messages.some(([,m])=>m.includes('Баланс')));
  f.peds.set(99,npc);f.advance();pause=true;started=new Promise(r=>entered=r);
  const reading=command(p,'');await started;f.identities.set(p,{...own});release();await reading;
  assert.ok(!f.messages.some(([,m])=>m.includes('Баланс')));
  f.advance();pause=true;started=new Promise(r=>entered=r);
  const late=command(p,'');await started;f.advance(8000);release();await late;
  assert.ok(!f.messages.some(([,m])=>m.includes('Баланс')));
  f.advance();pause=true;started=new Promise(r=>entered=r);
  const death=command(p,'');await started;f.events.get('playerDeath')(p);f.events.get('playerSpawn')(p);release();await death;
  assert.ok(!f.messages.some(([,m])=>m.includes('Баланс')));
  f.advance();await command(p,'');assert.ok(f.messages.some(([,m])=>m.includes('Баланс счёта: $0')));
});
