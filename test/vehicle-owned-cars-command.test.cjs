'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {install:installCharacters}=require('../packages/rp/characters/session');
const {recordAcquisition,prepareOwnership}=require('../packages/rp/vehicles/ownership');
const command=require('../packages/rp/vehicles/owned-cars-command');
const env={REGAL_OWNED_CARS_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://fixture@127.0.0.1:35432/regal_test'},config={bind:'127.0.0.1',announce:false};
test('preflight needs explicit closed authorized local test profile, no garage bay',()=>{
  assert.equal(command.options(env,config),true);
  for(const e of [{...env,REGAL_OWNED_CARS_READ_ENABLED:'0'},{...env,REGAL_AUTH_ENABLED:'0'},{...env,REGAL_QA_DATABASE_URL:'fake'},{...env,REGAL_QA_DIAGNOSTICS_ENABLED:'1'},{...env,REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL.replace('regal_test','postgres')}])assert.equal(command.options(e,config),false);
  assert.equal(command.options(env,{...config,announce:true}),false);assert.equal(command.options(env,{...config,bind:'0.0.0.0'}),false);
  let registrations=0;const mp={events:{add(){registrations++;},addCommand(){registrations++;}},players:{exists:()=>true}};
  assert.equal(command.install(mp,{env:{...env,REGAL_OWNED_CARS_READ_ENABLED:'0'},config,getStore(){},getContext(){},getIdentity(){}}),null);assert.equal(registrations,0);
});
async function fixture(t){
  const pg=new PGlite();t.after(()=>pg.close());const db={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
  await migrate(db);await prepareOwnership(db);const store=new Store(db);
  const alice=await store.create('alice','fixture-a','Анна','Зорина'),other=await store.create('alice','fixture-b','Анна','Север'),bob=await store.create('bob','fixture-c','Борис','Зорин');
  const events=new Map(),commands=new Map(),messages=[],views=[];
  let time=1000,owner='alice',present=true;
  const newPlayer=()=>({rgscId:'fixture',call:(name,args)=>views.push([name,args]),outputChatBox:line=>messages.push(line)});let p=newPlayer();
  const mp={events:{add:(name,handler)=>{const rows=events.get(name)||[];rows.push(handler);events.set(name,rows);},addCommand:(name,handler)=>commands.set(name,handler)},players:{exists:v=>v===p&&present}};
  const session=installCharacters(mp,async()=>store,()=>{},()=>time,()=>owner,{spawnSelection:false});
  let reads=0;const getStore=async()=>{reads++;return store;};
  const installed=command.install(mp,{env,config,getStore,getContext:session.selectedContext,getIdentity:session.selectedIdentity,now:()=>time});
  async function event(name,...args){for(const handler of events.get(name)||[])await handler(p,...args);}
  async function select(id){session.ready(p);await event('regal:characters:list','fixture-list');time+=1500;await event('regal:characters:select','fixture-select',id);time+=1500;assert.equal(session.selectedIdentity(p)?.characterId,id);}
  const run=async(...args)=>{const handler=commands.get('mycars');assert.equal(typeof handler,'function');await handler(p,...args);};
  return {db,store,p,alice,other,bob,session,installed,select,run,event,messages,reads:()=>reads,advance:()=>time+=1500,lose:()=>present=false,reconnect:()=>{p=newPlayer();present=true;}};
}
test('actual selected character command lists own SQL rows only, empty and bounded next page; no native spawn',async t=>{
  const f=await fixture(t);assert.ok(f.installed);await f.run('');assert.equal(f.reads(),0);
  for(let i=0;i<26;i++)await recordAcquisition(f.db,{owner:'alice',characterId:f.alice.id,model:i===25?'futo':'sultan',acquisitionKey:'fixture:car'+i});
  await recordAcquisition(f.db,{owner:'bob',characterId:f.bob.id,model:'blista',acquisitionKey:'fixture:foreign'});
  await f.select(f.alice.id);f.messages.length=0;await f.run('');
  assert.ok(f.messages.join(' ').includes('Sultan'));assert.ok(!f.messages.join(' ').includes('Blista'));assert.ok(!f.messages.join(' ').includes('Futo'));
  assert.ok(f.messages.join(' ').includes('/mycars next'));assert.ok(f.messages.length<=9);
  const count=f.messages.length;await f.run('next','next');assert.equal(f.messages.length,count);
  f.advance();f.messages.length=0;await f.run('next','next');assert.ok(f.messages.join(' ').includes('Futo'));assert.ok(!f.messages.join(' ').includes('Sultan'));
  await f.event('playerQuit');f.reconnect();await f.select(f.other.id);f.messages.length=0;await f.run('');assert.ok(f.messages.join(' ').includes('Нет личных автомобилей'));
});
test('late SQL after selected session quit suppresses personal output and invalid cursor never queries',async t=>{
  const f=await fixture(t);await f.select(f.alice.id);f.messages.length=0;
  const reads=f.reads();await f.run('123','123');assert.equal(f.reads(),reads);f.messages.length=0;
  f.advance();let started,release;const begin=new Promise(r=>started=r),gate=new Promise(r=>release=r),query=f.db.query;
  f.db.query=async(sql,args)=>{const r=await query(sql,args);if(sql.includes('LEFT JOIN regal_owned_vehicles')){started();await gate;}return r;};
  const pending=f.run('');await begin;await f.event('playerQuit');f.lose();release();await pending;assert.deepEqual(f.messages,[]);
});
