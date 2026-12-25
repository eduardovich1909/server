'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const url=process.env.REGAL_DISPOSABLE_FLEECACARD_PG_URL,conf={bind:'127.0.0.1',announce:false};
const policy=()=>b.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
const req=(p,key)=>({...p,operationKey:'bank:open:'+key,branchId:'fixture-branch',policyVersion:'fixture-v1',tariff:'standard',initialFee:'10'});
test('real PostgreSQL Fleeca paid opening: row and key races, insufficient rollback without number gaps, reconnect',{skip:!url,timeout:60000},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}
  finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);let alice,bob,alt,first,receipt,second,secondReceipt;
  try{
    const [a,z]=await Promise.all([x.store(),y.store()]);
    await Promise.all([b.prepareCardOpening(a.connection),b.prepareCardOpening(z.connection)]);
    alice={owner:'alice',characterId:(await a.create('alice','a','Анна','Зорина')).id};
    bob={owner:'bob',characterId:(await z.create('bob','b','Борис','Денисов')).id};
    alt={owner:'alice',characterId:(await a.create('alice','alt','Лена','Зорина')).id};
    for(const p of [alice,bob])await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'10'});
    assert.deepEqual(await b.openWithCard(a.connection,policy(),req(alt,'poor')),{code:'insufficient'});
    const sameKey=await Promise.all([b.openWithCard(a.connection,policy(),req(alice,'global')),b.openWithCard(z.connection,policy(),req(bob,'global'))]);
    assert.deepEqual(sameKey.map(v=>v.code).sort(),['conflict','opened']);
    const winner=sameKey[0].code==='opened'?alice:bob,loser=winner===alice?bob:alice;
    first=req(winner,'global');receipt=sameKey.find(v=>v.code==='opened').receipt;
    assert.equal(receipt.accountNumber,'1');assert.equal(await readCash(a.connection,winner.owner,winner.characterId),'0');
    assert.equal(await readCash(a.connection,loser.owner,loser.characterId),'10');
    second=req(loser,'duplicate');
    const duplicate=await Promise.all([b.openWithCard(a.connection,policy(),second),b.openWithCard(z.connection,policy(),second)]);
    assert.deepEqual(duplicate.map(v=>v.code).sort(),['opened','replayed']);
    secondReceipt=duplicate[0].receipt;assert.deepEqual(duplicate[1].receipt,secondReceipt);assert.equal(secondReceipt.accountNumber,'2');
    await applyCash(a.connection,{...alt,operationKey:'fixture:alt',source:'fixture:credit',delta:'10'});
    const mix=await Promise.all([b.openWithCard(a.connection,policy(),req(alt,'race')),
      applyCash(z.connection,{...alt,operationKey:'fixture:spend',source:'fixture:spend',delta:'-10'})]);
    assert.deepEqual(mix.map(v=>v.code).sort(),[mix[0].code==='opened'?'insufficient':'applied',mix[0].code==='opened'?'opened':'insufficient'].sort());
    assert.equal(await readCash(a.connection,alt.owner,alt.characterId),'0');
    if(mix[0].code==='insufficient'){
      await applyCash(a.connection,{...alt,operationKey:'fixture:alt-again',source:'fixture:credit',delta:'10'});
      assert.equal((await b.openWithCard(a.connection,policy(),req(alt,'after-race'))).receipt.accountNumber,'3');
    }else assert.equal(mix[0].receipt.accountNumber,'3');
  }finally{await Promise.all([x.close(),y.close()]);}
  const n=connect(url,conf);
  try{
    const a=await n.store();
    assert.deepEqual(await b.openWithCard(a.connection,policy(),first),{code:'replayed',receipt});
    assert.deepEqual(await b.openWithCard(a.connection,policy(),second),{code:'replayed',receipt:secondReceipt});
    for(const p of [alice,bob,alt]){
      assert.equal(await readCash(a.connection,p.owner,p.characterId),'0');
      assert.equal((await b.readAccount(a.connection,p)).balance,'0');
      assert.equal((await b.readInitialCard(a.connection,p)).initialFee,'10');
    }
    assert.equal((await a.connection.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'3');
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_card_openings')).rows[0].n,3);
    assert.deepEqual((await a.connection.query("SELECT count(*)::int AS n,sum(delta)::text AS delta FROM regal_cash_ledger WHERE source='bank:open'")).rows[0],{n:3,delta:'-30'});
    const guard={owner:'guard',characterId:(await a.create('guard','guard','Иван','Иванов')).id};
    await applyCash(a.connection,{...guard,operationKey:'fixture:guard',source:'fixture:credit',delta:'10'});
    let live=true,mode='rollback';
    const db={query:(...args)=>a.connection.query(...args),tx:async fn=>{
      const result=await a.connection.tx(t=>fn({query:async(sql,params)=>{
        const result=await t.query(sql,params);
        if(mode==='rollback'&&sql.startsWith('INSERT INTO regal_bank_card_openings'))live=false;
        return result;
      }}));
      if(mode==='commit')live=false;
      return result;
    }};
    const request=req(guard,'guarded');
    assert.deepEqual(await b.openWithCardAt(db,policy(),request,()=>live),{code:'denied'});
    assert.equal(await readCash(a.connection,guard.owner,guard.characterId),'10');
    assert.deepEqual(await b.readAccount(a.connection,guard),{kind:'unopened'});
    assert.deepEqual(await b.readCashMoveAccount(a.connection,guard),{code:'unopened'});
    assert.equal((await a.connection.query('SELECT last_number::text AS n FROM regal_bank_counter')).rows[0].n,'3');
    assert.equal(await b.readCardOpeningReceipt(a.connection,request),null);
    mode='commit';live=true;
    assert.deepEqual(await b.openWithCardAt(db,policy(),request,()=>live),{code:'unknown'});
    const exact=await b.readCardOpeningReceipt(a.connection,request);
    assert.deepEqual(exact,{accountNumber:'4',tariff:'standard',policyVersion:'fixture-v1',initialFee:'10',cashAfter:'0'});
    assert.equal(await b.readCardOpeningReceipt(a.connection,{...request,...alice}),null);
    assert.equal(await readCash(a.connection,guard.owner,guard.characterId),'0');
    assert.deepEqual(await b.openWithCard(a.connection,policy(),request),{code:'replayed',receipt:exact});
    assert.deepEqual(await b.readCashMoveAccount(a.connection,guard),{code:'card_access_unverified',accountNumber:'4',tariff:'standard'});
    assert.equal(await b.readCashMoveAccount(a.connection,{...guard,owner:'alice'}),null);
    const legacy={owner:'legacy',characterId:(await a.create('legacy','legacy','Алексей','Иванов')).id};
    assert.equal((await b.openAccount(a.connection,{...legacy,operationKey:'bank:open:legacy',branchId:'fixture-branch'})).code,'opened');
    assert.deepEqual(await b.readCashMoveAccount(a.connection,legacy),{code:'unissued'});
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_ledger')).rows[0].n,0);
    // Actual paid account read, stable bounded cross-ledger history after reconnect.
    const {createBankReadSession}=require('../packages/rp/economy/fleeca-bank-read');
    await applyCash(a.connection,{...guard,operationKey:'fixture:history',source:'fixture:credit',delta:'100'});
    await applyCash(a.connection,{...alice,operationKey:'fixture:history-peer',source:'fixture:credit',delta:'10'});
    for(let i=0;i<27;i++)assert.equal((await b.moveCash(a.connection,{...guard,kind:'deposit',amount:'1',
      operationKey:'bank:cash:row'+String(i).padStart(2,'0')})).code,'applied');
    assert.equal((await b.moveCash(a.connection,{...alice,kind:'deposit',amount:'10',operationKey:'bank:cash:peer'})).code,'applied');
    const peer=(await b.readAccount(a.connection,alice)).accountNumber;
    assert.equal((await b.transfer(a.connection,{...guard,recipientCharacterId:alice.characterId,recipientAccountNumber:peer,
      operationKey:'bank:transfer:sent',amount:'5',fee:'1'})).code,'applied');
    assert.equal((await b.transfer(a.connection,{...alice,recipientCharacterId:guard.characterId,recipientAccountNumber:'4',
      operationKey:'bank:transfer:received',amount:'3',fee:'1'})).code,'applied');
    await a.connection.query("UPDATE regal_bank_ledger SET recorded_at='2020-01-01 00:00:00.123456+00' WHERE account_number=4");
    await a.connection.query("UPDATE regal_bank_transfers SET recorded_at='2020-01-01 00:00:00.123456+00'");
    const readback=connect(url,conf);
    try{
      const fresh=await readback.store(),player={health:100,dimension:0,position:{x:0,y:0,z:0}},other={...player};
      const npc={},session=createBankReadSession({db:fresh.connection,
        locations:[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
          {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],
        getSelectedIdentity:p=>p===player?guard:alice,readGameTime:()=>({hour:10,minute:0}),
        readBranchNpc:()=>({entity:npc,position:{x:0,y:0,z:0},dimension:0})});
      const first=await session.open(player,'fixture-branch');
      assert.equal(first.code,'ready');assert.equal(first.account.bankBalance,'24');assert.equal(first.account.cashBalance,'73');
      assert.equal(first.account.cardAccess,'unverified');assert.equal(first.account.settlementAllowed,false);
      assert.equal(first.history.length,25);assert.equal(first.history[0].recordedAt,'2020-01-01T00:00:00.123456Z');
      assert.deepEqual(first.history.slice(0,2).map(v=>v.kind),['transfer-out','transfer-in']);
      assert.equal(first.history[0].fee,'1');assert.equal(first.history[1].fee,null);
      assert.deepEqual(await session.page(other,first.nextToken),{code:'denied'});
      const second=await session.page(player,first.nextToken);
      assert.equal(second.history.length,4);assert.equal(second.nextToken,null);
      assert.equal(new Set([...first.history,...second.history].map(v=>v.receiptKey)).size,29);
      assert.deepEqual(await session.page(player,first.nextToken),{code:'denied'});
    }finally{await readback.close();}
    await b.prepareOpeningIntents(a.connection);
    const hostOwner={owner:'host',characterId:(await a.create('host','host','Сергей','Иванов')).id};
    await applyCash(a.connection,{...hostOwner,operationKey:'fixture:host-credit',source:'fixture:credit',delta:'10'});
    const {createNativeFleecaHost}=require('../packages/rp/economy/fleeca-native-host');
    const player={id:1,health:100,dimension:0,position:{x:0,y:0,z:0},vehicle:null},npc={id:2,dimension:0,position:{x:0,y:0,z:0}};
    const handlers=new Map(),mp={events:{add:(name,fn)=>handlers.set(name,fn),remove:(name,fn)=>{if(handlers.get(name)===fn)handlers.delete(name);}},
      players:{at:id=>id===1?player:null,exists:p=>p===player},peds:{at:id=>id===2?npc:null,exists:p=>p===npc}};
    let lease={identity:hostOwner,siteId:'fixture-branch'},consent=null,hostMode='rollback';
    const approved=policy(),hostDb={query:(...args)=>a.connection.query(...args),tx:async fn=>{
      let issued=false;
      const result=await a.connection.tx(t=>fn({query:async(sql,args)=>{
        const row=await t.query(sql,args);
        if(sql.startsWith('INSERT INTO regal_bank_card_openings')){issued=true;if(hostMode==='rollback')handlers.get('playerDeath')(player);}
        return row;
      }}));
      if(hostMode==='commit'&&issued)handlers.get('playerStartEnterVehicle')(player);
      return result;
    }};
    const host=createNativeFleecaHost(mp,{db:hostDb,nativeReadAccepted:true,
      locations:[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
        {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],
      getSelectedIdentity:p=>p===player?hostOwner:null,getAccessLease:()=>lease,canUseFleeca:()=>true,
      getBranchNpc:()=>npc,readGameTime:()=>({hour:10,minute:0}),getPolicy:()=>approved,getOpeningConsent:()=>consent});
    try{
      assert.equal((await host.openBank(player,'fixture-branch')).code,'unopened');
      const firstQuote=await host.issueOpening(player,'fixture-branch','standard');consent={operationKey:firstQuote.operationKey};
      assert.equal((await host.payOpening(player,firstQuote.operationKey)).code,'denied');
      assert.equal(await readCash(a.connection,hostOwner.owner,hostOwner.characterId),'10');
      assert.deepEqual(await b.readAccount(a.connection,hostOwner),{kind:'unopened'});
      handlers.get('playerSpawn')(player);lease={identity:hostOwner,siteId:'fixture-branch'};hostMode='commit';
      const secondQuote=await host.issueOpening(player,'fixture-branch','standard');consent={operationKey:secondQuote.operationKey};
      assert.equal((await host.payOpening(player,secondQuote.operationKey)).code,'unknown');
      const recoveryConnection=connect(url,conf);
      try{
        const independent=await recoveryConnection.store();
        const durable=await b.readPendingOpeningIntent(independent.connection,hostOwner);
        assert.equal(durable.operationKey,secondQuote.operationKey);
        assert.equal(durable.attemptToken,undefined);
        assert.equal(await b.readPendingOpeningIntent(independent.connection,{...hostOwner,owner:'alice'}),null);
        const another={...hostOwner,operationKey:'bank:open:'+'f'.repeat(32),branchId:'fixture-branch',
          policyVersion:'fixture-v1',tariff:'standard',initialFee:'10'};
        assert.deepEqual(await b.reserveOpeningIntent(independent.connection,another),{code:'recoveryRequired',operationKey:secondQuote.operationKey});
        assert.deepEqual(await b.openWithCard(independent.connection,approved,another),{code:'recoveryRequired',operationKey:secondQuote.operationKey});
      }finally{await recoveryConnection.close();}

      handlers.get('playerEnterVehicle')(player);handlers.get('playerExitVehicle')(player);
      lease={identity:hostOwner,siteId:'fixture-branch'};
      assert.deepEqual(await host.issueOpening(player,'fixture-branch','standard'),{code:'recoveryRequired',operationKey:secondQuote.operationKey});
      assert.deepEqual(await host.recoverOpening(player,'bank:open:'+'0'.repeat(32)),{code:'recoveryRequired',operationKey:secondQuote.operationKey});
      player.vehicle={};
      assert.equal((await host.recoverOpening(player,secondQuote.operationKey)).code,'settled');
      assert.equal(await b.readPendingOpeningIntent(a.connection,hostOwner),null);
      assert.equal(await readCash(a.connection,hostOwner.owner,hostOwner.characterId),'0');
    }finally{host.dispose();}
    assert.equal(handlers.size,0);
    const term=require('../packages/rp/economy/fleeca-term-deposits');
    const termConnection=connect(url,conf);
    try{
      const other=await termConnection.store();
      await Promise.all([term.prepareTermDeposits(a.connection),term.prepareTermDeposits(other.connection)]);
      const rule={minPrincipal:'5',maxPrincipal:'20',durationTicks:'30',rateNumerator:'1',rateDenominator:'10',rateBasis:'simple-at-maturity',rounding:'floor'};
      const termPolicy=term.createTermDepositPolicy({version:'fixture-term',timeBasis:'fixture-clock',fundingSource:'bank-account',tiers:{start:rule,growth:rule,capital:rule}});
      const termInput={...guard,accountNumber:'4',operationKey:'bank:term:'+'a'.repeat(32),tier:'start',principal:'10',timeBasis:'fixture-clock',observedTick:'100'};
      const quote=term.quoteTermDeposit(termPolicy,termInput),clock=()=>({timeBasis:'fixture-clock',tick:'100'});
      assert.equal((await b.readAccount(a.connection,guard)).balance,'24');
      const dup=await Promise.all([term.placeTermDepositAt(a.connection,termPolicy,quote,()=>true,clock),
        term.placeTermDepositAt(other.connection,termPolicy,quote,()=>true,clock)]);
      assert.deepEqual(dup.map(v=>v.code).sort(),['applied','replayed']);
      assert.deepEqual(dup[0].receipt,dup[1].receipt);
      assert.equal((await term.readTermDepositReceipt(other.connection,guard,quote.operationKey)).maturityTick,'130');
      assert.equal(await term.readTermDepositReceipt(other.connection,alice,quote.operationKey),null);
      assert.equal((await b.readAccount(a.connection,guard)).balance,'14');
      let live=true;
      const revoked={tx:fn=>a.connection.tx(t=>fn({query:async(sql,args)=>{
        const row=await t.query(sql,args);
        if(sql.startsWith('UPDATE regal_bank_accounts SET balance='))live=false;return row;
      }}))};
      const second=term.quoteTermDeposit(termPolicy,{...termInput,operationKey:'bank:term:'+'b'.repeat(32),principal:'5'});
      assert.equal((await term.placeTermDepositAt(revoked,termPolicy,second,()=>live,clock)).code,'denied');
      assert.equal(await term.readTermDepositReceipt(other.connection,guard,second.operationKey),null);
      assert.equal((await b.readAccount(a.connection,guard)).balance,'14');
      assert.equal(await readCash(a.connection,guard.owner,guard.characterId),'73');
      assert.equal((await a.connection.query('SELECT sum(principal)::text AS p FROM regal_bank_term_deposits')).rows[0].p,'10');
      await Promise.all([term.prepareMaturePrincipalReturns(a.connection),term.prepareMaturePrincipalReturns(other.connection)]);
      const matureInput={...guard,accountNumber:'4',depositKey:quote.operationKey,operationKey:'bank:mature:'+'a'.repeat(32),
        settlementMode:'principal-only-interest-pending',timeBasis:'fixture-clock',observedTick:'130'};
      const matureClock=()=>({timeBasis:'fixture-clock',tick:'130'});
      assert.equal(await term.quoteMaturePrincipalReturn(a.connection,termPolicy,{...matureInput,observedTick:'129'}),null);
      const firstReturn=await term.quoteMaturePrincipalReturn(a.connection,termPolicy,matureInput);
      assert.equal(firstReturn.interestEstimate,'1');assert.equal(firstReturn.bankCredit,'10');
      live=true;
      assert.equal((await term.returnMaturePrincipalAt(revoked,termPolicy,firstReturn,()=>live,matureClock)).code,'denied');
      assert.equal(await term.readMaturePrincipalReceipt(other.connection,guard,firstReturn.operationKey),null);
      assert.equal((await b.readAccount(a.connection,guard)).balance,'14');
      const competing=await term.quoteMaturePrincipalReturn(other.connection,termPolicy,{...matureInput,operationKey:'bank:mature:'+'b'.repeat(32)});
      const returns=await Promise.all([term.returnMaturePrincipalAt(a.connection,termPolicy,firstReturn,()=>true,matureClock),
        term.returnMaturePrincipalAt(other.connection,termPolicy,competing,()=>true,matureClock)]);
      assert.deepEqual(returns.map(v=>v.code).sort(),['already_returned','applied']);
      const winner=returns[0].code==='applied'?firstReturn:competing;
      const exactReturn=await term.readMaturePrincipalReceipt(other.connection,guard,winner.operationKey);
      assert.equal(exactReturn.interestSettlement,'unsettled');assert.equal(exactReturn.bankAfter,'24');
      assert.deepEqual(await term.returnMaturePrincipalAt(a.connection,termPolicy,winner,()=>true,matureClock),{code:'replayed',receipt:exactReturn});
      assert.equal(await term.readMaturePrincipalReceipt(other.connection,alice,winner.operationKey),null);
      assert.equal((await term.readTermDepositPosition(other.connection,guard,quote.operationKey)).state,'principal-returned-interest-unsettled');
      assert.equal((await b.readAccount(other.connection,guard)).balance,'24');
      assert.equal(await readCash(other.connection,guard.owner,guard.characterId),'73');
      // Portfolio page across real committed placement and return receipts,
      // no chronology inferred from differing clock bases or operation keys.
      await b.moveCash(a.connection,{...guard,kind:'deposit',amount:'40',operationKey:'bank:cash:portfolio-funds'});
      const portfolioRule={...rule,minPrincipal:'1'};
      const portfolioPolicy=term.createTermDepositPolicy({version:'fixture-portfolio',timeBasis:'fixture-clock',fundingSource:'bank-account',
        tiers:{start:portfolioRule,growth:portfolioRule,capital:portfolioRule}});
      for(let i=1;i<=27;i++){
        const q=term.quoteTermDeposit(portfolioPolicy,{...termInput,operationKey:'bank:term:'+i.toString(16).padStart(32,'0'),principal:'1'});
        assert.equal((await term.placeTermDepositAt(a.connection,portfolioPolicy,q,()=>true,clock)).code,'applied');
      }
      const {createTermDepositReadSession}=require('../packages/rp/economy/fleeca-term-portfolio');
      const portfolioPlayer={health:100,dimension:0,position:{x:0,y:0,z:0}},foreign={...portfolioPlayer},portfolioNpc={},clockSource={};
      const portfolio=createTermDepositReadSession({db:other.connection,
        locations:[{id:'fixture-branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:3},
          {id:'fixture-atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],
        getSelectedIdentity:p=>p===portfolioPlayer?guard:alice,readGameTime:()=>({hour:10,minute:0}),
        readBranchNpc:()=>({entity:portfolioNpc,position:{x:0,y:0,z:0},dimension:0}),
        readTermClock:()=>({source:clockSource,timeBasis:'fixture-clock',tick:'130'})});
      const firstPage=await portfolio.open(portfolioPlayer,'fixture-branch');
      assert.equal(firstPage.code,'ready');assert.equal(firstPage.positions.length,25);
      assert.equal(firstPage.settlementAllowed,false);assert.equal(firstPage.positions[0].maturityStatus,'matured');
      assert.equal((await portfolio.page(foreign,firstPage.nextToken)).code,'denied');
      const lastPage=await portfolio.page(portfolioPlayer,firstPage.nextToken);
      assert.equal(lastPage.positions.length,3);assert.equal(lastPage.nextToken,null);
      const returned=lastPage.positions.find(v=>v.state==='principal-returned-interest-unsettled');
      assert.equal(returned.returnReceipt.interestEstimate,'1');assert.equal(returned.returnReceipt.bankCredit,'10');
      assert.equal(returned.returnReceipt.interestSettlement,'unsettled');
      assert.deepEqual(await portfolio.page(portfolioPlayer,firstPage.nextToken),{code:'denied'});
      assert.equal((await b.readAccount(other.connection,guard)).balance,'37');
      assert.equal(await readCash(other.connection,guard.owner,guard.characterId),'33');


    }finally{await termConnection.close();}





  }finally{await n.close();}
});
