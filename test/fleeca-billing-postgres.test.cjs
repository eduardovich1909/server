'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const b=require('../packages/rp/economy/fleeca');
const url=process.env.REGAL_DISPOSABLE_FLEECABILLING_PG_URL,conf={bind:'127.0.0.1',announce:false};
const terms={version:'billing-v1',timeBasis:'fixture-clock',fees:{standard:'3',premium:'4',luxury:'5'}};
const policy=(version=terms.version,standard=terms.fees.standard)=>b.createBillingPolicy({...terms,version,fees:{...terms.fees,standard}});
const window=(periodId,startTick,endTick)=>({periodId,startTick,endTick});
const request=(p,pol,w)=>({...p,...b.quoteBillingPeriod(pol,'standard',w),observedTick:w.startTick});
test('real PostgreSQL Fleeca period quotes: concurrent prepare, duplicate and overlapping period, cross-account policy collision, reconnect',
  {skip:!url,timeout:60000},async()=>{
    const probe=new Client(testConfig(url,conf));await probe.connect();
    try{assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');}
    finally{await probe.end();}
    const x=connect(url,conf),y=connect(url,conf);let alice,bob,latest,otherState;
    try{
      const [a,z]=await Promise.all([x.store(),y.store()]);
      await Promise.all([b.prepareCardBilling(a.connection),b.prepareCardBilling(z.connection)]);
      alice={owner:'alice',characterId:(await a.create('alice','a','Анна','Зорина')).id};
      bob={owner:'bob',characterId:(await z.create('bob','b','Борис','Денисов')).id};
      const opening=b.createOpeningPolicy({version:'opening-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
      for(const p of [alice,bob]){
        await applyCash(a.connection,{...p,operationKey:'fixture:credit:'+p.characterId,source:'fixture:credit',delta:'100'});
        assert.equal((await b.openWithCard(a.connection,opening,{...p,operationKey:'bank:open:'+p.characterId,branchId:'fixture-branch',
          policyVersion:'opening-v1',tariff:'standard',initialFee:'10'})).code,'opened');
      }
      const p=policy(),first=window('p1','10','20'),q=request(alice,p,first);
      const duplicate=await Promise.all([b.recordCardPeriod(a.connection,p,q),b.recordCardPeriod(z.connection,p,q)]);
      assert.deepEqual(duplicate.map(v=>v.code).sort(),['recorded','replayed']);
      assert.deepEqual(duplicate[0].state,duplicate[1].state);
      const next=[window('p2','20','30'),window('p3','25','35')];
      const overlap=await Promise.all([b.recordCardPeriod(a.connection,p,request(alice,p,next[0])),
        b.recordCardPeriod(z.connection,p,request(alice,p,next[1]))]);
      assert.deepEqual(overlap.map(v=>v.code).sort(),['recorded','window_conflict']);
      latest=overlap.find(v=>v.code==='recorded').state;
      const v2=policy('billing-v2','7'),conflict=policy('billing-v2','8');
      const concurrent=await Promise.all([
        b.recordCardPeriod(a.connection,v2,request(alice,v2,window('p4','35','50'))),
        b.recordCardPeriod(z.connection,conflict,request(bob,conflict,first))]);
      assert.deepEqual(concurrent.map(v=>v.code).sort(),['policy_conflict','recorded']);
      if(concurrent[0].code==='recorded'){
        latest=concurrent[0].state;
        assert.equal((await b.recordCardPeriod(z.connection,v2,request(bob,v2,first))).code,'recorded');
      }else otherState=concurrent[1].state;
      otherState=otherState||await b.readCardBillingState(z.connection,bob);
      assert.equal(otherState.serviceFee,concurrent.find(v=>v.code==='recorded').state.serviceFee);
      // A quote remains historical evidence and does not change wallets.
      assert.equal((await b.recordCardPeriod(a.connection,v2,{...q,observedTick:'100'})).code,'replayed');
    }finally{await Promise.all([x.close(),y.close()]);}
    const n=connect(url,conf);
    try{
      const a=await n.store();
      assert.deepEqual(await b.readCardBillingState(a.connection,alice),latest);
      assert.deepEqual(await b.readCardBillingState(a.connection,bob),otherState);
      for(const p of [alice,bob]){
        assert.equal(await readCash(a.connection,p.owner,p.characterId),'90');
        assert.equal((await b.readAccount(a.connection,p)).balance,'0');
      }
      assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_billing_policies')).rows[0].n,2);
      assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,4);
      assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_bank_card_periods')).rows[0].n,latest.periodId==='p4'?4:3);
      // Current access is not implied by any valid period quotation, even
      // when the initial opening receipt is confirmed after reconnect.
      const ent=require('../packages/rp/economy/fleeca-card-entitlement');
      const accessPolicy=ent.createCardEntitlementPolicy({version:'fixture-access',timeBasis:'fixture-clock',
        evidenceSource:'fixture-observer',initialCoverage:'explicit-window',renewalCoverage:'unsupported'});
      const proof=ent.createInitialCardEvidence(accessPolicy,{...alice,policyVersion:'fixture-access',timeBasis:'fixture-clock',
        evidenceSource:'fixture-observer',source:'paid-initial',accountNumber:'1',operationKey:'bank:open:'+alice.characterId,
        tariff:'standard',openingPolicyVersion:'opening-v1',initialFee:'10',windowId:'fixture-window',startTick:'10',endTick:'20'});
      const player={},foreign={};let selected=alice,tick='10';
      const make=db=>ent.createCardAccessAssessment({db,getSelectedIdentity:p=>p===player?selected:bob,
        getPolicy:()=>accessPolicy,readEvidence:()=>proof,readClock:()=>({timeBasis:'fixture-clock',tick})});
      const assessment=make(a.connection),inside=await assessment.inspect(player);
      assert.equal(inside.paidInitialVerified,true);assert.equal(inside.renewalPaidVerified,false);
      assert.equal(inside.billingQuoteStatus,'quoted');assert.equal(inside.currentCardAccess,'unverified');
      assert.equal(inside.active,false);assert.equal(inside.clockVerified,false);assert.equal(inside.settlementAllowed,false);
      assert.deepEqual(inside.operations,[]);
      tick='20';assert.equal((await assessment.inspect(player)).declaredWindowStatus,'outside');
      assert.deepEqual(await assessment.inspect(foreign),{code:'unverified'});
      tick='10';const stale=make({query:async(...args)=>{
        const result=await a.connection.query(...args);selected={...alice};return result;
      }});
      assert.deepEqual(await stale.inspect(player),{code:'denied'});
      assert.equal(await readCash(a.connection,alice.owner,alice.characterId),'90');

    }finally{await n.close();}
  });
