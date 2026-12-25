'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const url=process.env.REGAL_DISPOSABLE_CONTACTS_PG_URL,conf={bind:'127.0.0.1',announce:false};
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
const input=(p,n,revision)=>({...p,targetPhoneId:id(n),revision});
test('real PostgreSQL: same-book revision race, reverse direction and reconnect',{skip:!url},async()=>{
  const {prepareContacts,listContacts,addContact,removeContact,mutateContactAt}=require('../packages/rp/phone/contacts');
  const {issueIdentity}=require('../packages/rp/phone/identity');
  const probe=new Client(testConfig(url,conf)); await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}
  finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf); let a,b;
  try{
    const [s,t]=await Promise.all([x.store(),y.store()]),c=s.connection,d=t.connection;
    await Promise.all([prepareContacts(c),prepareContacts(d)]);
    a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id};
    b={owner:'bob',characterId:(await t.create('bob','b','Борис','Денисов')).id};
    const alt={owner:'alice',characterId:(await s.create('alice','alt','Лена','Зорина')).id};
    for(const [p,n] of [[a,1],[b,2],[alt,3]])assert.equal((await issueIdentity(c,{...p,phoneId:id(n)})).code,'issued');
    const race=await Promise.all([addContact(c,input(a,2,'0')),addContact(d,input(a,3,'0'))]);
    assert.deepEqual(race.map(r=>r.code).sort(),['added','stale']);
    const loser=race[0].code==='stale'?2:3;
    await Promise.all([addContact(c,input(a,loser,'1')),addContact(d,input(b,1,'0'))]).then(rs=>assert.deepEqual(rs.map(r=>r.code),['added','added']));
    assert.equal((await listContacts(c,a)).contacts.length,2);
    const removeRace=await Promise.all([removeContact(c,input(a,2,'2')),removeContact(d,input(a,2,'2'))]);
    assert.deepEqual(removeRace.map(r=>r.code).sort(),['removed','stale']);
    assert.deepEqual(await addContact(c,input(a,2,'0')),{code:'stale'});
    // Simulate a failed transaction after mutation; neither revision nor link may commit.
    const rollback={tx:fn=>c.tx(async tx=>{await fn(tx);throw Error('fixture rollback');})};
    await assert.rejects(addContact(rollback,input(a,2,'3')),/fixture rollback/);
    assert.deepEqual(await listContacts(d,a),{revision:'3',contacts:[{phoneId:id(3),nickname:'Лена Зорина'}]});
  }finally{await Promise.all([x.close(),y.close()]);}
  const fresh=connect(url,conf);
  try{
    const c=(await fresh.store()).connection; await prepareContacts(c);
    assert.deepEqual(await listContacts(c,a),{revision:'3',contacts:[{phoneId:id(3),nickname:'Лена Зорина'}]});
    assert.deepEqual(await listContacts(c,b),{revision:'1',contacts:[{phoneId:id(1),nickname:'Анна Зорина'}]});
    assert.equal(await listContacts(c,{...a,owner:'bob'}),null);
    assert.deepEqual(await addContact(c,input(a,2,'3')),{code:'added',revision:'4'});
    assert.deepEqual(await removeContact(c,input(a,2,'2')),{code:'stale'});
    let live=true;
    const revoke={tx:f=>c.tx(tx=>f({query:async(...args)=>{
      const result=await tx.query(...args);if(args[0].startsWith('DELETE FROM regal_phone_contacts'))live=false;return result;
    }}))};
    assert.deepEqual(await mutateContactAt(revoke,input(a,2,'4'),'remove',()=>live),{code:'denied'});
    assert.equal((await listContacts(c,a)).revision,'4');
    live=true;
    const lost={tx:async f=>{await c.tx(f);throw Error('lost commit response');}};
    assert.deepEqual(await mutateContactAt(lost,input(a,2,'4'),'remove',()=>live),{code:'unknown'});
    assert.deepEqual(await listContacts(c,a),{revision:'5',contacts:[{phoneId:id(3),nickname:'Лена Зорина'}]});
    assert.deepEqual(await mutateContactAt(c,input(a,2,'4'),'add',()=>true),{code:'stale'});
  }finally{await fresh.close();}
});
