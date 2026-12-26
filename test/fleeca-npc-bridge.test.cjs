'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install,NS}=require('../packages/rp/economy/fleeca-npc-bridge');
const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
const bank=require('../packages/rp/economy/fleeca'),{applyCash}=require('../packages/rp/economy/cash');
const locations=[{id:'branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},{id:'atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}];
function fixture(db){
 const p={id:1,health:100,position:{x:0,y:0,z:0},dimension:0,vehicle:null},npc={id:2,position:{x:0,y:0,z:0},dimension:0},events=new Map(),out=[],focus=new Map();
 const pool=o=>({at:id=>id===o.id?o:null,exists:x=>x===o});
 let identity=Object.freeze({owner:'alice',characterId:'1'}),time={hour:10,minute:0},now=1000;
 p.call=(n,args)=>out.push([n,...args]);
 const mp={players:pool(p),peds:pool(npc),events:{add:(n,f)=>events.set(n,[...(events.get(n)||[]),f]),remove:(n,f)=>{const rest=(events.get(n)||[]).filter(x=>x!==f);if(rest.length)events.set(n,rest);else events.delete(n);}}};
 const config={env:{REGAL_FLEECA_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},
 config:{bind:'127.0.0.1',announce:false,port:22005},locations,db,nativeReadAccepted:true,uiAccepted:true,
 getSelectedIdentity:x=>x===p?identity:null,getBranchNpc:id=>id==='branch'?npc:null,readGameTime:()=>time,
 acquireFocus:x=>{if(focus.has(x))return null;const l={};focus.set(x,l);return l;},getFocusLease:x=>focus.get(x),
 releaseFocus:(x,l)=>{if(focus.get(x)===l)focus.delete(x);},now:()=>now};
 return {p,npc,mp,config,events,out,focus,time:v=>time=v,advance:()=>now+=6000,identity:v=>identity=v,
 fire:async(n,...args)=>{let result;for(const fn of events.get(n)||[])result=await fn(p,...args);return result;}};
}
test('missing trusted acceptance/profiles register no E transport or old command',()=>{
 const f=fixture({query:()=>assert.fail('SQL')});
 for(const patch of [{nativeReadAccepted:false},{uiAccepted:false},{locations:[]},{acquireFocus:undefined},
 {env:{...f.config.env,REGAL_FLEECA_READ_ENABLED:'0'}}])assert.equal(install(f.mp,{...f.config,...patch}),null);
 assert.equal(f.events.size,0);
});
test('registered nonce-only NPC interact opens approved read-only binding, exact generation and native revocation',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 await migrate(c);await bank.prepareOpeningIntents(c);const store=new Store(c),a=await store.create('alice','a','Анна','Море');
 await applyCash(c,{owner:'alice',characterId:a.id,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture',fees:{standard:'10',premium:'20',luxury:'30'}});
 // Genuine existing paid receipt, created by fixture only, not the bridge.
 const quote=bank.quoteOpening(policy,'standard');
 assert.equal((await bank.openWithCard(c,policy,{branchId:'branch',owner:'alice',characterId:a.id,operationKey:'bank:open:'+ 'a'.repeat(32),tariff:'standard',policyVersion:quote.policyVersion,initialFee:quote.initialFee})).code,'opened');
 const f=fixture(c);f.identity(Object.freeze({owner:'alice',characterId:a.id}));
 const bridge=install(f.mp,f.config);t.after(()=>bridge.dispose());
 assert.equal(typeof f.events.get(NS+'interact')[0],'function');
 assert.equal(await f.fire(NS+'interact','foreign'),false);assert.deepEqual(f.out,[]);
 const nonce=n=>n.toString(16).padStart(32,'0');
 f.p.position.x=10;assert.equal(await f.fire(NS+'interact',nonce(1)),false);assert.deepEqual(f.out.at(-1),[NS+'refused',nonce(1)]);
 f.p.position.x=0;f.time({hour:13,minute:1});assert.equal(await f.fire(NS+'interact',nonce(2)),false);
 f.time({hour:10,minute:0});f.advance();assert.equal(await f.fire(NS+'interact',nonce(3)),true);
 const generation=f.out.at(-1)[2];assert.deepEqual(f.out.at(-1),[NS+'admitted',nonce(3),generation]);
 assert.equal(await f.fire(NS+'ready',nonce(3),'0'.repeat(32)),false);
 assert.equal(await f.fire(NS+'ready',nonce(3),generation),true);
 const view=JSON.parse(f.out.at(-1)[3]);assert.equal(view.payable,false);assert.equal(view.balance,'0');
 assert.equal(await f.fire(NS+'command',nonce(3),generation,'pay',view.revision),false);
 f.p.position.x=100;bridge.pulse();assert.deepEqual(f.out.at(-1),[NS+'invalidate',nonce(3),generation]);assert.equal(f.focus.size,0);
 assert.equal(await f.fire(NS+'ready',nonce(3),generation),false);
 f.p.position.x=0;f.advance();assert.equal(await f.fire(NS+'interact',nonce(4)),true);
 const next=f.out.at(-1)[2];assert.notEqual(next,generation);
 await f.fire('playerDeath');assert.deepEqual(f.out.at(-1),[NS+'invalidate',nonce(4),next]);assert.equal(f.focus.size,0);
 assert.equal(await f.fire(NS+'interact',nonce(5)),false);
 await f.fire('playerSpawn');f.advance();assert.equal(await f.fire(NS+'interact',nonce(6)),true);
 f.advance();f.advance();f.advance();bridge.pulse();assert.equal(f.focus.size,0);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,2);
});
