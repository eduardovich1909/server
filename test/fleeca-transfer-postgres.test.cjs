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
    const second=connect(url,conf);
    try{
      const z=await second.store();
      await Promise.all([b.prepareTransferUsage(a.connection),b.prepareTransferUsage(z.connection)]);
      const tracked=[];
      for(const [owner,given] of [['tracka','Алексей'],['trackb','Илья']]){
        const p={owner,characterId:(await a.create(owner,'first',given,'Иванов')).id};
        p.number=(await b.openAccount(a.connection,{...p,branchId:'fixture',operationKey:'bank:open:'+owner})).accountNumber;
        await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+owner,source:'fixture:credit',delta:'100'});
        await b.moveCash(a.connection,{...p,operationKey:'bank:cash:'+owner,kind:'deposit',amount:'100'});
        tracked.push(p);
      }
      const [sender,recipient]=tracked,w={policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing',
        usageBasis:'principal',periodId:'p1',startTick:'10',endTick:'20',observedTick:'11'};
      const old=q(sender,recipient,'untracked-old','10','2');
      assert.equal((await b.transfer(a.connection,old)).code,'applied');
      assert.deepEqual(await b.transfer(a.connection,old,w),{code:'usage_conflict'});
      const request=q(sender,recipient,'tracked-dup','10','2');
      const dup=await Promise.all([b.transfer(a.connection,request,w),b.transfer(z.connection,request,w)]);
      assert.deepEqual(dup.map(v=>v.code).sort(),['applied','replayed']);
      const next=[{...w,periodId:'p2',startTick:'20',endTick:'30',observedTick:'20'},
        {...w,periodId:'p3',startTick:'25',endTick:'35',observedTick:'25'}];
      const overlap=await Promise.all([b.transfer(a.connection,q(sender,recipient,'tracked-p2','5','1'),next[0]),
        b.transfer(z.connection,q(sender,recipient,'tracked-p3','5','1'),next[1])]);
      assert.deepEqual(overlap.map(v=>v.code).sort(),['applied','usage_conflict']);
      const latest=next[overlap[0].code==='applied'?0:1];
      const inspect=connect(url,conf);
      try{
        const fresh=await inspect.store();
        const first=await b.readTrackedTransferUsage(fresh.connection,sender,w);
        assert.equal(first.coverage,'partial');assert.equal(first.trackedPrincipal,'10');assert.equal(first.trackedCount,'1');
        assert.equal((await b.readTrackedTransferUsage(fresh.connection,sender,latest)).trackedPrincipal,'5');
        assert.equal(await b.readTrackedTransferUsage(fresh.connection,recipient,w),null);
        assert.equal((await b.readAccount(fresh.connection,sender)).balance,'70');
        await Promise.all([b.prepareManagedTransferUsage(fresh.connection),b.prepareManagedTransferUsage(z.connection)]);
        const managed={...w,periodId:'managed',startTick:'40',endTick:'50',observedTick:'40'};
        const race=await Promise.all([b.enrollManagedTransferUsage(fresh.connection,sender,managed),
          b.transfer(z.connection,q(sender,recipient,'enroll-race','5','1'))]);
        assert.equal(race[0].code,'enrolled');assert.ok(['applied','usage_required'].includes(race[1].code));
        const initial=await b.readManagedTransferUsage(fresh.connection,sender,managed);
        assert.equal(initial.baselineCount,race[1].code==='applied'?'4':'3');
        assert.equal(initial.trackedCount,'0');assert.equal(initial.clockVerified,false);
        const dup=await Promise.all([b.transfer(fresh.connection,q(sender,recipient,'managed-duplicate','5','1'),managed),
          b.transfer(z.connection,q(sender,recipient,'managed-duplicate','5','1'),managed)]);
        assert.deepEqual(dup.map(v=>v.code).sort(),['applied','replayed']);
        assert.equal((await b.readManagedTransferUsage(z.connection,sender,managed)).trackedPrincipal,'5');
        await assert.rejects(z.connection.tx(t=>t.query('INSERT INTO regal_bank_transfers(operation_key,sender_account,sender_character,recipient_account,recipient_character,recipient_name,amount,fee,sender_after,recipient_after) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
          ['bank:transfer:unmarked-direct',sender.number,sender.characterId,recipient.number,recipient.characterId,'Fixture','1','1','1','1'])),/managed transfer usage/i);
        assert.equal((await b.closeManagedTransferUsage(z.connection,sender,{...managed,observedTick:'50'})).code,'closed');
        assert.equal((await b.transfer(fresh.connection,q(sender,recipient,'managed-later','1','1'))).code,'applied');
        const final=await b.readManagedTransferUsage(fresh.connection,sender,managed);
        assert.equal(final.status,'closed');assert.equal(final.trackedCount,'1');assert.equal(final.trackedPrincipal,'5');
        await Promise.all([b.prepareRenewableManagedTransferUsage(fresh.connection),b.prepareRenewableManagedTransferUsage(z.connection)]);
        const renewed={...managed,periodId:'renewed',policyVersion:'fixture-v2',startTick:'50',endTick:'60',observedTick:'50'};
        const renewal=await Promise.all([b.renewManagedTransferUsage(fresh.connection,sender,managed,renewed),
          b.renewManagedTransferUsage(z.connection,sender,managed,renewed)]);
        assert.deepEqual(renewal.map(v=>v.code).sort(),['renewed','replayed']);
        assert.deepEqual(await b.renewManagedTransferUsage(z.connection,sender,managed,{...renewed,policyVersion:'different'}),{code:'conflict'});
        const newBaseline=await b.readManagedTransferUsage(z.connection,sender,renewed);
        assert.equal(newBaseline.baselineCount,(BigInt(final.baselineCount)+2n).toString());
        assert.equal(newBaseline.baselinePrincipal,(BigInt(final.baselinePrincipal)+6n).toString());
        assert.equal(newBaseline.trackedCount,'0');assert.equal(newBaseline.settlementAllowed,false);
        assert.deepEqual(await b.readManagedTransferUsage(z.connection,sender,managed),final);
        assert.deepEqual(await b.transfer(z.connection,q(sender,recipient,'renewed-untracked','1','1')),{code:'usage_required'});
        const trackedNew=await Promise.all([b.transfer(z.connection,q(sender,recipient,'renewed-duplicate','2','1'),renewed),
          b.transfer(fresh.connection,q(sender,recipient,'renewed-duplicate','2','1'),renewed)]);
        assert.deepEqual(trackedNew.map(v=>v.code).sort(),['applied','replayed']);
        assert.equal((await b.readManagedTransferUsage(fresh.connection,sender,renewed)).trackedPrincipal,'2');
        const request={...q(sender,recipient,'guarded-transfer','3','1'),senderAccountNumber:sender.number};
        const beforeSender=(await b.readAccount(fresh.connection,sender)).balance,
          beforeRecipient=(await b.readAccount(fresh.connection,recipient)).balance;
        let live=true,mode='rollback';
        const guardedDb={tx:async fn=>{
          const result=await fresh.connection.tx(t=>fn({query:async(sql,args)=>{
            const row=await t.query(sql,args);
            if(mode==='rollback'&&sql.startsWith('INSERT INTO regal_bank_transfer_usage_marks'))live=false;
            return row;
          }}));
          if(mode==='commit')throw Error('fixture lost COMMIT response');
          return result;
        }};
        assert.deepEqual(await b.transferAt(guardedDb,request,()=>live,renewed),{code:'denied'});
        assert.equal(await b.readTransferReceipt(z.connection,request,renewed),null);
        assert.equal((await b.readAccount(z.connection,sender)).balance,beforeSender);
        assert.equal((await b.readAccount(z.connection,recipient)).balance,beforeRecipient);
        assert.equal((await b.readManagedTransferUsage(z.connection,sender,renewed)).trackedPrincipal,'2');
        mode='commit';live=true;
        assert.deepEqual(await b.transferAt(guardedDb,request,()=>live,renewed),{code:'unknown'});
        const recovered=await b.readTransferReceiptAt(z.connection,request,()=>true,renewed);
        assert.equal(recovered.code,'settled');assert.equal(recovered.receipt.debited,'4');
        assert.equal(await b.readTransferReceipt(z.connection,{...request,owner:recipient.owner},renewed),null);
        assert.equal(await b.readTransferReceipt(z.connection,request,{...renewed,observedTick:'51'}),null);
        assert.deepEqual(await b.transferAt(z.connection,request,()=>true,renewed),{code:'replayed',receipt:recovered.receipt});
        assert.equal((await b.readAccount(z.connection,sender)).balance,(BigInt(beforeSender)-4n).toString());
        assert.equal((await b.readAccount(z.connection,recipient)).balance,(BigInt(beforeRecipient)+3n).toString());
        assert.equal((await b.readManagedTransferUsage(z.connection,sender,renewed)).trackedPrincipal,'5');

        await Promise.all([b.prepareTransferIntents(fresh.connection),b.prepareTransferIntents(z.connection)]);
        const intent={...q(sender,recipient,'durable-intent','2','1'),senderAccountNumber:sender.number};
        const beforeIntent=(await b.readAccount(z.connection,sender)).balance;
        const reservations=await Promise.all([b.reserveTransferIntent(fresh.connection,intent,()=>true,renewed),
          b.reserveTransferIntent(z.connection,intent,()=>true,renewed)]);
        assert.deepEqual(reservations.map(v=>v.code).sort(),['recoveryRequired','reserved']);
        const token=reservations.find(v=>v.code==='reserved').attemptToken;
        assert.equal((await b.transfer(z.connection,intent,renewed)).code,'recoveryRequired');
        let commits=0;
        const lostIntent={tx:async fn=>{const result=await fresh.connection.tx(fn);if(++commits===2)throw Error('lost debit COMMIT');return result;}};
        assert.equal((await b.settleTransferIntent(lostIntent,intent,token,()=>true,renewed)).code,'unknown');
        assert.equal((await b.recoverTransferIntent(z.connection,intent,()=>true,renewed)).code,'settled');
        assert.equal((await b.settleTransferIntent(z.connection,intent,token,()=>true,renewed)).code,'conflict');
        assert.equal((await b.readAccount(z.connection,sender)).balance,(BigInt(beforeIntent)-3n).toString());
        assert.equal((await b.readManagedTransferUsage(z.connection,sender,renewed)).trackedPrincipal,'7');
        assert.deepEqual(await b.readManagedTransferUsage(fresh.connection,sender,managed),final);
        assert.equal((await b.closeManagedTransferUsage(z.connection,sender,{...renewed,observedTick:'60'})).code,'closed');


      }finally{await inspect.close();}
    }finally{await second.close();}

  }finally{await n.close();}
});
