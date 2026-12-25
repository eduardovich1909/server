'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Client}=require('pg');
const {testConfig}=require('../packages/rp/characters/domain');
const {connect}=require('../packages/rp/characters/database');
const {recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {applyCash,readCash}=require('../packages/rp/economy/cash');
const f=require('../packages/rp/vehicles/fuel');
const url=process.env.REGAL_DISPOSABLE_REFUEL_PG_URL,conf={bind:'127.0.0.1',announce:false};
const q=(p,operationKey,quantityMl=1000,pricePerLitre='20')=>({...p,operationKey,stationId:'fixture-station',quantityMl,pricePerLitre,expectedCost:String(BigInt(quantityMl)*BigInt(pricePerLitre)/1000n)});
test('real PostgreSQL refuel races: duplicate, capacity, shared key, concurrent burn and restart',{skip:!url},async()=>{
  const probe=new Client(testConfig(url,conf));await probe.connect();
  try{
    assert.equal((await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public'")).rows[0].n,0,'Expected a new disposable database');
  }finally{await probe.end();}
  const x=connect(url,conf),y=connect(url,conf);
  let mine,theirs,first,receipt;
  try{
    const [a,b]=await Promise.all([x.store(),y.store()]);
    await Promise.all([f.prepareRefuel(a.connection),f.prepareRefuel(b.connection)]);
    async function owned(c,owner,characterId,key){
      const car=(await recordAcquisition(c,{owner,characterId,acquisitionKey:key,model:'sultan'})).vehicle;
      const p={owner,characterId,vehicleId:car.id};
      await f.initialize(c,{...p,capacityMl:6000,initialMl:1000});
      await applyCash(c,{owner,characterId,operationKey:'fixture:credit:'+characterId,source:'fixture:credit',delta:'100'});
      return p;
    }
    const alice=await a.create('alice','refuel-a','Анна','Зорина'),bob=await b.create('bob','refuel-b','Борис','Денисов');
    mine=await owned(a.connection,'alice',alice.id,'fixture:a');theirs=await owned(b.connection,'bob',bob.id,'fixture:b');
    // Hold the character lock on an independent connection. Revoke the
    // driver's generation while the station payment is awaiting that lock.
    const {createRefuelQuotes}=require('../packages/rp/vehicles/refuel-quotes');
    const player={},identity=Object.freeze({owner:mine.owner,characterId:mine.characterId});
    let driver={identity,generation:{},vehicleId:mine.vehicleId,position:{x:1,y:2,z:3},dimension:0};
    let locked,unlock,started;
    const gotLock=new Promise(r=>locked=r),release=new Promise(r=>unlock=r),began=new Promise(r=>started=r);
    const holder=a.connection.tx(async t=>{
      await t.query('SELECT id FROM regal_characters WHERE id=$1 FOR UPDATE',[mine.characterId]);
      locked();await release;
    });
    await gotLock;
    const db={query:(...args)=>b.connection.query(...args),tx:fn=>b.connection.tx(t=>fn({query:(sql,params)=>{
      if(sql.includes('SELECT id FROM regal_characters'))started();
      return t.query(sql,params);
    }}))};
    const station=createRefuelQuotes({stations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4,pricePerLitre:'20'}],db,readDriver:()=>driver});
    let waiting;
    try{
      const offered=await station.issue(player,'fixture',1000);assert.equal(offered.code,'quoted');
      waiting=station.pay(player,offered.quoteId);
      await Promise.race([began,waiting.then(()=>assert.fail('Payment completed before lock attempt'))]);
      driver={...driver,generation:{}};
      unlock();await holder;
      assert.equal((await waiting).code,'denied');
      assert.equal(await f.readRefuelReceipt(a.connection,{...mine,operationKey:'refuel:station:'+offered.quoteId}),null);
      assert.equal(await readCash(a.connection,mine.owner,mine.characterId),'100');
    }finally{unlock();await holder;if(waiting)await waiting;}
    first=q(mine,'refuel:first');
    const duplicate=await Promise.all([f.refuel(a.connection,first),f.refuel(b.connection,first)]);
    assert.deepEqual(duplicate.map(r=>r.code).sort(),['applied','replayed']);
    receipt=duplicate[0].receipt;assert.deepEqual(duplicate[1].receipt,receipt);
    assert.equal(await readCash(a.connection,mine.owner,mine.characterId),'80');
    const cap=await Promise.all([f.refuel(a.connection,q(mine,'refuel:cap1',3000,'10')),f.refuel(b.connection,q(mine,'refuel:cap2',3000,'10'))]);
    assert.deepEqual(cap.map(r=>r.code).sort(),['applied','capacity']);
    assert.deepEqual(await f.readFuel(a.connection,mine),{capacityMl:6000,remainingMl:5000});
    assert.equal(await readCash(a.connection,mine.owner,mine.characterId),'50');
    const global=await Promise.all([f.refuel(a.connection,q(mine,'refuel:shared',500)),f.refuel(b.connection,q(theirs,'refuel:shared',500))]);
    assert.deepEqual(global.map(r=>r.code).sort(),['applied','conflict']);
    assert.deepEqual(global.find(r=>r.code==='conflict'),{code:'conflict'});
    const burn=await Promise.all([
      f.consume(a.connection,{...mine,operationKey:'fuel:race',requestedMl:500}),
      f.refuel(b.connection,q(mine,'refuel:race',500))
    ]);
    assert.deepEqual(burn.map(r=>r.code),['applied','applied']);
    assert.equal((await f.readFuel(a.connection,mine)).remainingMl+(await f.readFuel(b.connection,theirs)).remainingMl,6500);
  }finally{await Promise.all([x.close(),y.close()]);}
  const z=connect(url,conf);
  try{
    const a=await z.store();
    assert.deepEqual(await f.refuel(a.connection,first),{code:'replayed',receipt});
    assert.deepEqual(await f.readRefuelReceipt(a.connection,first),receipt);
    assert.deepEqual(await f.refuel(a.connection,q(theirs,'refuel:first')),{code:'conflict'});
    assert.deepEqual(await f.refuel(a.connection,{...first,owner:'bob'}),{code:'denied'});
    assert.equal(Number(await readCash(a.connection,mine.owner,mine.characterId))+Number(await readCash(a.connection,theirs.owner,theirs.characterId)),130);
    assert.equal((await a.connection.query("SELECT count(*)::int AS n FROM regal_cash_ledger WHERE source='vehicle:refuel'")).rows[0].n,4);
    assert.equal((await a.connection.query('SELECT count(*)::int AS n FROM regal_vehicle_refuels')).rows[0].n,4);
    assert.equal((await f.readFuel(a.connection,mine)).remainingMl+(await f.readFuel(a.connection,theirs)).remainingMl,6500);
  }finally{await z.close();}
});
