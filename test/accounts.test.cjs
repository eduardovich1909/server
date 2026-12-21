'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { PGlite }=require('@electric-sql/pglite');
const { migrate, Store }=require('../packages/rp/characters/store');
const { install }=require('../packages/rp/characters/session');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const password='зимнее солнце 1234';
const authPath='../packages/rp/accounts/';
const dbConnection=db=>({query:(q,p)=>db.query(q,p),tx:f=>db.transaction(f)});

test('signup and login persist a bound account without taking legacy characters or storing a password',async t=>{
  const {Accounts,migrateAccounts}=require(authPath+'store');
  const db=new PGlite(); t.after(()=>db.close());
  const c=dbConnection(db); await migrate(c);
  const old=await new Store(c).create('42','legacy','Иван','Северный');
  await migrateAccounts(c); await migrateAccounts(c);
  const accounts=new Accounts(c);
  const user=await accounts.register('42','My_Login',password);
  assert.match(user,/^account:[1-9][0-9]*$/);
  const record=(await c.query('SELECT login, salt, verifier FROM regal_accounts')).rows[0];
  assert.equal(record.login,'my_login');
  assert.equal(record.salt.length,32); assert.equal(record.verifier.length,64);
  assert.ok(!JSON.stringify(record).includes(password));
  assert.equal(await new Accounts(c).login('42','my_login',password),user);
  for(const [rgsc,login,pw] of [['45','my_login',password],['42','my_login',password+'!'],['42','other_login',password]]) {
    await assert.rejects(accounts.login(rgsc,login,pw),e=>e.code==='INVALID');
  }
  await assert.rejects(accounts.register('42','another',password),e=>e.code==='INVALID');
  await assert.rejects(accounts.register('43','MY_login',password),e=>e.code==='INVALID');
  assert.deepEqual(await new Store(c).list(user),[]);
  assert.equal((await new Store(c).list('42'))[0].id,old.id);
  const fresh=await new Store(c).create(user,'new','Анна','Северная');
  assert.equal((await new Store(c).select(user,fresh.id)).id,fresh.id);
});

test('credentials retain whitespace and bound Unicode by code points; no argument coercion',()=>{
  const {validate}=require(authPath+'credentials');
  assert.equal(validate('Some_Name','  '+password).password,'  '+password);
  assert.equal(validate('abc','🌙'.repeat(128)).password.length,256);
  for(const [n,p] of [['ab',password],['a b',password],['name\n',password],['user','1234'],['user','a'.repeat(129)],['user','x'.repeat(14)+'\0'],['user','x'.repeat(14)+'\uD800'],[{},password]]) {
    assert.throws(()=>validate(n,p),e=>e.code==='INPUT');
  }
});

test('auth lifecycle gates characters, ignores disconnected promises and rate limits reconnects before storage',async()=>{
  const {installAuth}=require(authPath+'session');
  const events=new Map(),add=(k,f)=>events.set(k,[...(events.get(k)||[]),f]);
  const mp={events:{add}}, emit=async(k,p,...args)=>Promise.all((events.get(k)||[]).map(f=>f(p,...args)));
  const visits=[],spawned=[],replies=[];
  const old={id:'8',firstName:'Марк',lastName:'Южный',slot:1};
  const charStore={list:async owner=>(visits.push(owner),[old]),select:async owner=>(visits.push(owner),old)};
  const pl=()=>({id:1,rgscId:'77',call:(event,args)=>replies.push([event,args])});
  let time=0,p=pl(),allow='defer',finish,attempts=0;
  let auth;
  const chars=install(mp,()=>charStore,(_,c)=>spawned.push(c.id),()=>time,p=>auth.owner(p));
  const accounts={login:async()=>{attempts++; if(allow==='defer') return await new Promise(r=>{finish=r;}); if(allow==='no') throw Object.assign(new Error(),{code:'INVALID'});return 'account:1';}};
  auth=installAuth(mp,async()=>accounts,pl=>chars.ready(pl),()=>time);
  auth.ready(p);
  assert.equal(replies.at(-1)[0],'regal:auth:open'); assert.equal(p.dimension,2);
  await emit('regal:characters:list',p); await emit('regal:characters:select',p,'req','8');
  assert.deepEqual(visits,[]); assert.deepEqual(spawned,[]);
  const pending=emit('regal:auth:submit',p,'login','my_name',password);
  while(!finish) await new Promise(r=>setImmediate(r));
  await emit('playerQuit',p);const before=replies.length; finish('account:1');await pending;
  assert.equal(replies.length,before);
  p=pl();time+=60001;allow='yes';auth.ready(p);
  await emit('regal:auth:submit',p,'login','my_name',password);
  assert.equal(JSON.parse(replies.find(x=>x[0]==='regal:auth:state')[1][0]).status,'authenticated');
  await emit('regal:characters:list',p);
  await emit('regal:characters:select',p,'req','8');
  assert.deepEqual(visits,['account:1','account:1']); assert.deepEqual(spawned,['8']);
  await emit('playerQuit',p);time+=60001;allow='no';const start=attempts;
  for(let i=0;i<8;i++){p=pl();auth.ready(p);await emit('regal:auth:submit',p,'login','my_name',password);await emit('playerQuit',p);}
  assert.equal(attempts-start,5);
  assert.equal(JSON.parse(replies.at(-1)[1][0]).code,'RATE');
  assert.ok(!JSON.stringify(replies).includes(password));
});

test('requiring accounts without configured DB never falls back to unauthenticated spawn',()=>{
  const src=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
  const events=new Map(),mp={events:{add:(k,f)=>events.set(k,f),addCommand(){}}};
  assert.throws(()=>vm.runInNewContext(src,{mp,process:{env:{REGAL_AUTH_ENABLED:'1'}}}),/REGAL_TEST_DATABASE_URL/);
  assert.ok(!events.has('playerReady'));
});

test('first client readiness handshake replays a possibly lost auth open immediately; duplicates are bounded',()=>{
  const {installAuth}=require(authPath+'session');
  const handlers=new Map(),api={events:{add:(k,f)=>handlers.set(k,f)}},messages=[];
  const p={id:1,rgscId:'111',call:k=>messages.push(k)};
  const auth=installAuth(api,()=>{throw Error('not used');},()=>{},()=>100);
  auth.ready(p);handlers.get('regal:auth:hello')(p);handlers.get('regal:auth:hello')(p);
  assert.deepEqual(messages,['regal:auth:open','regal:auth:open']);
});
