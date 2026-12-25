'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const url=process.env.REGAL_DISPOSABLE_FLEECATRANSFER_PG_URL,conf={bind:'127.0.0.1',announce:false};
const q=(p,r,key,amount,fee)=>({...p,recipientCharacterId:r.characterId,recipientAccountNumber:r.number,operationKey:'bank:transfer:'+key,amount,fee});
test('real PostgreSQL Fleeca transfers: opposite locks, duplicate and disjoint global keys, spending race, reconnect',{skip:!url,timeout:60000},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected new disposable database');}
  finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let people,first,receipt,appliedGlobal,globalReceipt;
  try{
    const [a,z]=await Promise.all([x.store(),y.store()]);
    await Promise.all([b.prepareTransfers(a.connection),b.prepareTransfers(z.connection)]);
    people=[];
    for(const [owner,given,family] of [['a','Анна','Зорина'],['b','Борис','Денисов'],['c','Вера','Смирнова'],['d','Глеб','Орлов']]){
      const p={owner,characterId:(await a.create(owner,'first',given,family)).id};
      p.number=(await b.openAccount(a.connection,{...p,branchId:'fixture',operationKey:'bank:open:'+owner})).accountNumber;
      await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+owner,source:'fixture:credit',delta:'100'});
      await b.moveCash(a.connection,{...p,operationKey:'bank:cash:'+owner,kind:'deposit',amount:'100'});
      people.push(p);
    }
    const [p,r,s,u]=people;
    first=q(p,r,'duplicate','10','2');
    const dup=await Promise.all([b.transfer(a.connection,first),b.transfer(z.connection,first)]);
    assert.deepEqual(dup.map(v=>v.code).sort(),['applied','replayed']);receipt=dup[0].receipt;assert.deepEqual(dup[1].receipt,receipt);
    const opposite=await Promise.all([b.transfer(a.connection,q(p,r,'forward','15','1')),b.transfer(z.connection,q(r,p,'opposite','20','3'))]);
    assert.deepEqual(opposite.map(v=>v.code),['applied','applied']);
    // Same globally unique key across non-overlapping account pairs.
    const options=[q(p,r,'global','5','4'),q(s,u,'global','5','4')];
    const global=await Promise.all([b.transfer(a.connection,options[0]),b.transfer(z.connection,options[1])]);
    assert.deepEqual(global.map(v=>v.code).sort(),['applied','conflict']);
    const winner=global.findIndex(v=>v.code==='applied');appliedGlobal=options[winner];globalReceipt=global[winner].receipt;
    const available=(await b.readAccount(a.connection,s)).balance;
    const spending=await Promise.all([b.transfer(a.connection,q(s,u,'spend1',available,'0')),b.transfer(z.connection,q(s,p,'spend2',available,'0'))]);
    assert.deepEqual(spending.map(v=>v.code).sort(),['applied','insufficient']);
    // A transfer and cash withdrawal also share the same sender lock.
    const balance=(await b.readAccount(a.connection,r)).balance;
    const mix=await Promise.all([b.transfer(a.connection,q(r,p,'mix',balance,'0')),b.moveCash(z.connection,{...r,operationKey:'bank:cash:mix',kind:'withdraw',amount:balance})]);
    assert.deepEqual(mix.map(v=>v.code).sort(),['applied','insufficient']);
  }finally{await Promise.all([x.close(),y.close()]);}
  const n=connect(url,conf);
  try{
    const a=await n.store();
    assert.deepEqual(await b.transfer(a.connection,first),{code:'replayed',receipt});
    assert.deepEqual(await b.transfer(a.connection,appliedGlobal),{code:'replayed',receipt:globalReceipt});
    assert.deepEqual(await b.transfer(a.connection,{...first,owner:'b'}),{code:'denied'});
    assert.deepEqual(await b.resolveRecipient(a.connection,people[0],{kind:'character',value:people[1].characterId}),
      {code:'ready',recipient:{accountNumber:people[1].number,characterId:people[1].characterId,name:'Борис Денисов'}});
    let total=0n;
    for(const p of people){
      total+=BigInt((await b.readAccount(a.connection,p)).balance)+BigInt(await readCash(a.connection,p.owner,p.characterId));
    }
    assert.equal(total,390n); // Only the explicit fees 2+1+3+4 leave accounts.
    const rows=(await a.connection.query('SELECT count(*)::int AS n,sum(fee)::text AS fee FROM regal_bank_transfers')).rows[0];
    assert.ok([5,6].includes(rows.n));assert.equal(rows.fee,'10');
  }finally{await n.close();}
});
