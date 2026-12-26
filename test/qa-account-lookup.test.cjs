'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lookup}=require('../tools/qa-account-lookup.cjs');
const {randomBytes}=require('node:crypto');
const ephemeralFixtureValue=()=>randomBytes(18).toString('hex');
const env={REGAL_QA_DATABASE_URL:'postgres://qa_fixture@127.0.0.1/regal_qa',
 REGAL_QA_EXPECTED_ROLE:'qa_fixture',REGAL_QA_LOOKUP_LOGIN:'Qa_Actor'};
function harness({proof={database:'regal_qa',role:'qa_fixture',superuser:false,readOnly:'on'},rows=[{accountId:'7',characterId:'12',slot:1}],fail=false}={}){
 const calls=[];const factory=config=>{calls.push(['factory',config]);return {
 connect:async()=>calls.push(['connect']),end:async()=>calls.push(['end']),
 query:async(sql,params)=>{calls.push([sql,params]);if(/current_database/.test(sql))return {rows:[proof]};
 if(/regal_accounts/.test(sql)){if(fail)throw Error('synthetic read failure');return {rows};}return {rows:[]};}
 };};return {factory,calls};
}
test('only explicit QA login/role/URL, never ordinary fallback or enumeration',async()=>{
 for(const [args,patch] of [[[],{}],[['--qa','x'],{}],[['--qa'],{REGAL_QA_LOOKUP_LOGIN:''}],
 [['--qa'],{REGAL_QA_LOOKUP_LOGIN:'abc\n'}],[['--qa'],{REGAL_QA_LOOKUP_LOGIN:'abc%'}],[['--qa'],{REGAL_QA_EXPECTED_ROLE:'other'}],
 [['--qa'],{REGAL_TEST_DATABASE_URL:'anything'}],[['--qa'],{REGAL_QA_DATABASE_URL:env.REGAL_QA_DATABASE_URL.replace('regal_qa','regal_test')}]]){
 const h=harness();assert.equal((await lookup({args,env:{...env,...patch},factory:h.factory})).ok,false);assert.deepEqual(h.calls,[]);
 }
});
test('fixed read-only transaction validates DB and role then returns only ids/slots, rollback and close',async()=>{
 const h=harness();assert.deepEqual(await lookup({args:['--qa'],env,factory:h.factory}),{ok:true,accountId:'7',characters:[{id:'12',slot:1}]});
 assert.equal(h.calls[0][1].database,'regal_qa');assert.equal(h.calls[0][1].host,'127.0.0.1');
 assert.match(h.calls[2][0],/^BEGIN .*READ ONLY$/);assert.deepEqual(h.calls[4][1],['qa_actor']);
 assert.deepEqual(h.calls.slice(-2).map(x=>x[0]),['ROLLBACK','end']);
});
test('wrong role/database/superuser or read-only failure never queries accounts, sanitized rollback/close',async()=>{
 for(const patch of [{database:'regal_test'},{role:'other'},{superuser:true},{readOnly:'off'}]){
 const h=harness({proof:{database:'regal_qa',role:'qa_fixture',superuser:false,readOnly:'on',...patch}});
 assert.deepEqual(await lookup({args:['--qa'],env,factory:h.factory}),{ok:false,reason:'unavailable'});
 assert.equal(h.calls.some(x=>/regal_accounts/.test(x[0])),false);assert.deepEqual(h.calls.slice(-2).map(x=>x[0]),['ROLLBACK','end']);
 }
});
test('missing schema/actor or invalid rows fail without secret, an existing actor with no characters is valid',async()=>{
 for(const args of [{fail:true},{rows:[]},{rows:[{accountId:'7',characterId:'12',slot:3}]},{rows:[{accountId:'7',characterId:'12',slot:1},{accountId:'8',characterId:'13',slot:2}]}]){
 const h=harness(args);assert.deepEqual(await lookup({args:['--qa'],env,factory:h.factory}),{ok:false,reason:'unavailable'});
 assert.deepEqual(h.calls.slice(-2).map(x=>x[0]),['ROLLBACK','end']);
 }
 const h=harness({rows:[{accountId:'7',characterId:null,slot:null}]});
 assert.deepEqual(await lookup({args:['--qa'],env,factory:h.factory}),{ok:true,accountId:'7',characters:[]});
});
test('disposable SQL: exact owned rows, actual nonsuperuser/read-only proof, missing actor, no mutation',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store'),
  {Accounts,migrateAccounts}=require('../packages/rp/accounts/store');
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 await migrate(c);await migrateAccounts(c);
 const accounts=new Accounts(c),store=new Store(c);
 const owner=await accounts.register('12345','qa_actor',ephemeralFixtureValue());
 const other=await accounts.register('23456','other_actor',ephemeralFixtureValue());
 const first=await store.create(owner,'first','Анна','Море'),second=await store.create(owner,'second','Игорь','Море');
 await store.create(other,'third','Павел','Север');
 await db.exec('CREATE ROLE qa_fixture NOSUPERUSER; GRANT USAGE ON SCHEMA public TO qa_fixture; GRANT SELECT ON public.regal_accounts,public.regal_characters TO qa_fixture');
 await db.exec('SET ROLE qa_fixture');
 let closes=0,queries=0;
 const connect=override=>()=>({connect:async()=>{},end:async()=>{closes++;},query:async(sql,params)=>{
  const result=await db.query(sql,params);
  if(/current_database/.test(sql)){
   assert.equal(result.rows[0].database,'template1');assert.equal(result.rows[0].role,'qa_fixture');
   assert.equal(result.rows[0].superuser,false);assert.equal(result.rows[0].readOnly,'on');
   // PGlite's embedded database name is template1. Only this test transport
   // simulates the dedicated name after independently proving actual SQL.
   if(override)result.rows[0].database='regal_qa';
  }
  if(/regal_accounts/.test(sql))queries++;
  return result;
 }});
 assert.deepEqual(await lookup({args:['--qa'],env,factory:connect(false)}),{ok:false,reason:'unavailable'});
 assert.equal(queries,0);
 assert.deepEqual(await lookup({args:['--qa'],env,factory:connect(true)}),
  {ok:true,accountId:owner.slice(8),characters:[{id:first.id,slot:1},{id:second.id,slot:2}]});
 assert.deepEqual(await lookup({args:['--qa'],env:{...env,REGAL_QA_LOOKUP_LOGIN:'missing_actor'},factory:connect(true)}),{ok:false,reason:'unavailable'});
 assert.equal(closes,3);assert.equal(queries,2);
 assert.equal((await db.query("SELECT current_setting('transaction_read_only') AS value")).rows[0].value,'off');
 assert.equal((await db.query('SELECT count(*)::int AS n FROM public.regal_characters')).rows[0].n,3);
});
