'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const identity=require('../packages/rp/phone/identity');
const contacts=()=>require('../packages/rp/phone/contacts');
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t){
  const db=new PGlite(); t.after(()=>db.close());
  const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
  await migrate(c); await identity.preparePhone(c);
  const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
  const b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
  await identity.issueIdentity(c,{...a,phoneId:id(1)});
  await identity.issueIdentity(c,{...b,phoneId:id(2)});
  return {c,a,b,alt};
}
const input=(scope,target,revision)=>({...scope,targetPhoneId:target,revision});
test('explicit prepare and scoped empty book; no implicit issuance or book mutation',async t=>{
  const {c,a,alt}=await fixture(t),p=contacts();
  const version=async()=>(await c.query('SELECT version FROM regal_migrations WHERE version=67')).rows.length;
  assert.equal(await version(),0);
  await assert.rejects(p.listContacts(c,a));
  await p.prepareContacts(c); await p.prepareContacts(c);
  assert.equal(await version(),1);
  assert.deepEqual(await p.listContacts(c,a),{revision:'0',contacts:[]});
  assert.equal(await p.listContacts(c,alt),null);
  assert.equal(await p.listContacts(c,{...a,owner:'bob'}),null);
  assert.deepEqual(await p.addContact(c,input(alt,id(1),'0')),{code:'unavailable'});
  assert.deepEqual(await p.addContact(c,input(a,id(1),'0')),{code:'unavailable'});
  assert.deepEqual(await p.addContact(c,input(a,id(3),'0')),{code:'unavailable'});
  assert.deepEqual(await p.addContact(c,input({...a,owner:'bob'},id(2),'0')),{code:'unavailable'});
  assert.deepEqual(await p.removeContact(c,input({...a,owner:'bob'},id(2),'0')),{code:'unavailable'});
  assert.deepEqual(await p.removeContact(c,input(a,id(2),'0')),{code:'absent',revision:'0'});
  assert.equal((await c.query('SELECT count(*)::int n FROM regal_phone_contact_books')).rows[0].n,0);
  for(const bad of ['01',1,'-1','9223372036854775808','0\n',null])assert.deepEqual(await p.addContact(c,input(a,id(2),bad)),{code:'invalid'});
  assert.deepEqual(await p.addContact(c,input(a,id(2)+'\n','0')),{code:'invalid'});
});
test('add/remove exact target, revision rejects stale retries and book isolation',async t=>{
  const {c,a,b,alt}=await fixture(t),p=contacts();await p.prepareContacts(c);
  await identity.issueIdentity(c,{...alt,phoneId:id(3)});
  const first=input(a,id(3),'0');
  assert.deepEqual(await p.addContact(c,first),{code:'added',revision:'1'});
  assert.deepEqual(await p.addContact(c,first),{code:'stale'});
  assert.deepEqual(await p.addContact(c,input(a,id(3),'1')),{code:'exists',revision:'1'});
  assert.deepEqual(await p.addContact(c,{...input(a,id(2),'1'),nickname:'fake'}),{code:'added',revision:'2'});
  const expected={revision:'2',contacts:[{phoneId:id(2),nickname:'Борис Денисов'},{phoneId:id(3),nickname:'Лена Зорина'}]};
  assert.deepEqual(await p.listContacts(c,a),expected);
  for(const target of [id(1),id(2),id(999)])await assert.rejects(c.query('INSERT INTO regal_phone_contacts(book_phone_id,target_phone_id) VALUES($1,$2)',[id(1),target]));
  const rollback={tx:fn=>c.tx(async tx=>{await fn(tx);throw Error('fixture rollback');})};
  await assert.rejects(p.removeContact(rollback,input(a,id(2),'2')),/fixture rollback/);
  assert.deepEqual(await p.listContacts(c,a),expected);
  assert.deepEqual(await p.listContacts(c,b),{revision:'0',contacts:[]});
  assert.deepEqual(await p.listContacts(c,alt),{revision:'0',contacts:[]});
  await c.query('UPDATE regal_characters SET first_name=$2 WHERE id=$1',[b.characterId,'Игорь']);
  expected.contacts[0].nickname='Игорь Денисов';
  assert.deepEqual(await p.listContacts(c,a),expected);
  const remove=input(a,id(3),'2');
  assert.deepEqual(await p.removeContact(c,remove),{code:'removed',revision:'3'});
  assert.deepEqual(await p.removeContact(c,remove),{code:'stale'});
  assert.deepEqual(await p.addContact(c,first),{code:'stale'});
  assert.deepEqual(await p.addContact(c,input(a,id(3),'3')),{code:'added',revision:'4'});
  assert.deepEqual(await p.removeContact(c,remove),{code:'stale'});
  assert.equal((await p.listContacts(c,a)).contacts.length,2);
});
test('bounded address book rejects new entries at capacity without mutation',async t=>{
  const {c,a}=await fixture(t),p=contacts(); await p.prepareContacts(c);
  // Test-only fixture seeding; no real identities or automatic creation in the service.
  for(let n=3;n<=102;n++){
    const owner='fixture'+n;
    await c.query('INSERT INTO regal_character_owners(owner_id) VALUES($1)',[owner]);
    const row=(await c.query("INSERT INTO regal_characters(owner_id,slot,first_name,last_name,name_key,create_request) VALUES($1,1,'Test','Fixture',$1,'seed') RETURNING id",[owner])).rows[0];
    await c.query('INSERT INTO regal_phone_identities(character_id,phone_id) VALUES($1,$2)',[row.id,id(n)]);
  }
  for(let n=2;n<=101;n++)assert.deepEqual(await p.addContact(c,input(a,id(n),String(n-2))),{code:'added',revision:String(n-1)});
  assert.deepEqual(await p.addContact(c,input(a,id(102),'100')),{code:'capacity'});
  assert.deepEqual(await p.addContact(c,input(a,id(2),'100')),{code:'exists',revision:'100'});
  assert.equal((await p.listContacts(c,a)).contacts.length,100);
  assert.deepEqual(await p.removeContact(c,input(a,id(2),'100')),{code:'removed',revision:'101'});
  assert.deepEqual(await p.addContact(c,input(a,id(102),'101')),{code:'added',revision:'102'});
});
