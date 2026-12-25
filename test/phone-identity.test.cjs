'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const phone=()=>require('../packages/rp/phone/identity');
const aId='phone:12345678-9abc-4def-8abc-123456789abc';
const bId='phone:12345678-9abc-4def-9abc-123456789abc';
const cId='phone:12345678-9abc-4def-aabc-123456789abc';
async function fixture(t){
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c);
  const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  return {c,a,alt,b};
}

test('phone is an explicit additive migration, never issued by read or character creation',async t=>{
  const {c,a,alt}=await fixture(t),p=phone();
  const version=async()=>(await c.query('SELECT version FROM regal_migrations WHERE version=64')).rows.length;
  assert.equal(await version(),0);
  await assert.rejects(p.readIdentity(c,a));
  assert.equal(await version(),0);
  await p.preparePhone(c); await p.preparePhone(c);
  assert.equal(await version(),1);
  assert.deepEqual(await p.readIdentity(c,a),{kind:'unissued'});
  assert.deepEqual(await p.readIdentity(c,alt),{kind:'unissued'});
  assert.equal(await p.readIdentity(c,{...a,owner:'bob'}),null);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_identities')).rows[0].n,0);
});

test('trusted exact issuance binds a permanent opaque identifier to the owned character',async t=>{
  const {c,a,alt,b}=await fixture(t),p=phone(); await p.preparePhone(c);
  const issue={...a,phoneId:aId};
  assert.deepEqual(await p.issueIdentity(c,{...issue,owner:'bob'}),{code:'denied'});
  for(const bad of [aId.toUpperCase(),aId+'\n',' '+aId,aId.slice(6),'1234567890',aId.replace('-4def','-5def'),aId.replace('-8abc','-7abc'),null]){
    assert.deepEqual(await p.issueIdentity(c,{...issue,phoneId:bad}),{code:'invalid'});
  }
  for(const invalid of [{...issue,characterId:1},{...issue,characterId:a.characterId+'\n'},{...issue,owner:''}]){
    assert.deepEqual(await p.issueIdentity(c,invalid),{code:'invalid'});
  }
  assert.deepEqual(await p.issueIdentity(c,issue),{code:'issued',phoneId:aId});
  assert.deepEqual(await p.issueIdentity(c,issue),{code:'replayed',phoneId:aId});
  assert.deepEqual(await p.issueIdentity(c,{...a,phoneId:bId}),{code:'conflict'});
  assert.deepEqual(await p.issueIdentity(c,{...b,phoneId:aId}),{code:'conflict'});
  assert.deepEqual(await p.readIdentity(c,b),{kind:'unissued'});
  await assert.rejects(c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[alt.characterId,'phone:bad']));
  await assert.rejects(c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[alt.characterId,aId]));
  await assert.rejects(c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[a.characterId,cId]));
  assert.deepEqual(await p.issueIdentity(c,{...alt,phoneId:cId}),{code:'issued',phoneId:cId});
  assert.deepEqual(await p.readIdentity(c,a),{kind:'identity',phoneId:aId});
  assert.deepEqual(await p.readIdentity(c,alt),{kind:'identity',phoneId:cId});
  assert.deepEqual(await p.issueIdentity(c,{...b,phoneId:bId}),{code:'issued',phoneId:bId});
  await p.preparePhone(c);
  assert.deepEqual(await p.readIdentity(c,b),{kind:'identity',phoneId:bId});
});

test('lookup is exact, scoped to an issued and owned caller, with only canonical nickname and phone identity',async t=>{
  const {c,a,alt,b}=await fixture(t),p=phone(); await p.preparePhone(c);
  await p.issueIdentity(c,{...b,phoneId:bId});
  assert.deepEqual(await p.lookupContact(c,a,bId),{code:'unavailable'});
  await p.issueIdentity(c,{...a,phoneId:aId});
  assert.deepEqual(await p.lookupContact(c,a,bId),{code:'ready',contact:{phoneId:bId,nickname:'Борис Денисов'}});
  for(const caller of [{...a,owner:'bob'},alt])assert.deepEqual(await p.lookupContact(c,caller,bId),{code:'unavailable'});
  for(const id of [aId,cId])assert.deepEqual(await p.lookupContact(c,a,id),{code:'unavailable'});
  assert.deepEqual(await p.lookupContact(c,a,bId+'\n'),{code:'invalid'});
  assert.deepEqual(await p.lookupContact(c,a,'Борис Денисов'),{code:'invalid'});
  assert.deepEqual(await p.lookupContact(c,a,bId.slice(0,-1)),{code:'invalid'});
  assert.deepEqual(await p.lookupContact(c,b,aId),{code:'ready',contact:{phoneId:aId,nickname:'Анна Зорина'}});
});

test('transactional issuance can roll back with a future trusted caller',async t=>{
  const {c,a,b}=await fixture(t),p=phone(); await p.preparePhone(c);
  await assert.rejects(c.tx(async tx=>{
    assert.deepEqual(await p.issueInTransaction(tx,{...a,phoneId:aId}),{code:'issued',phoneId:aId});
    throw Error('fixture rollback');
  }),/fixture rollback/);
  assert.deepEqual(await p.readIdentity(c,a),{kind:'unissued'});
  assert.deepEqual(await p.issueIdentity(c,{...b,phoneId:aId}),{code:'issued',phoneId:aId});
});
