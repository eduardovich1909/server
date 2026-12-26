'use strict';
// Transport contract: native player/event bridge uses doubles. Payment-free
// cases stub SQL; the lost-payout-ACK case uses actual disposable PGlite.
const test=require('node:test');
const assert=require('node:assert/strict');
const {install:installServer}=require('../packages/rp/jobs/session');
const installClient=require('../client_packages/regal/courier-client');
const ns='regal:courier:';
const pickup={x:1,y:2,z:3,dimension:0};
const dropoff={x:101,y:2,z:3,dimension:0};
const route={id:'fixture',pickup,dropoff,reward:'250',minSeconds:30,maxSeconds:900};
function bridge({store,selected={owner:'fixture-owner',characterId:'1'}}={}){
  let time=10000,context=selected,queries=0,txs=0,job=null,dropNext=false;
  const server=new Map(),client=new Map(),sent=[],blips=[],operations=[];
  const native={position:{...pickup},dimension:0,getHealth:()=>200,isDead:()=>false,isTypingInTextChat:false};
  const actor={id:1,position:{...pickup},dimension:0,health:100,call:(name,args)=>{if(dropNext&&name===ns+'result'){dropNext=false;return;}client.get(name)?.(...args);}};
  const serverApi=installServer({events:{add:(name,fn)=>server.set(name,fn)},players:{at:id=>id===actor.id?actor:null,exists:p=>p===actor}},{
    route,now:()=>time,getIdentity:p=>p===actor?context:null,...(store?{getStore:async()=>store}:{prepare:async()=>{},
    getStore:async()=>({connection:{query:async(sql,params)=>{
      assert.match(sql,/ch.owner_id=\$1 AND ch.id=\$2/);
      assert.deepEqual(params,['fixture-owner','1']);queries++;
      return {rows:job?[job]:[]};
    },tx:async()=>{txs++;throw new Error('test must not write');}}})})
  });
  const mp={events:{add:(n,f)=>client.set(n,f),callRemote:(name,...args)=>{
    sent.push([name,...args]);operations.push(Promise.resolve(server.get(name)(actor,...args)));
  }},players:{local:native},gui:{cursor:{visible:false},chat:{}},game:{ui:{isPauseMenuActive:()=>false}},
  Vector3:function(x,y,z){Object.assign(this,{x,y,z});},
  blips:{new:()=>{const b={handle:1,dead:false,setRoute(){},destroy(){this.dead=true;}};blips.push(b);return b;}}};
  const sample=installClient(mp,()=>false,()=>false,()=>false,()=>time,false);
  return {sample,actor,native,sent,blips,serverApi,actorEvent:(n,...args)=>server.get(n)(actor,...args),
    clientEvent:(n,...args)=>client.get(n)?.(...args),flush:()=>Promise.all(operations.splice(0)),
    advance:n=>time+=n,context:v=>context=v,job:v=>job=v,dropReply:()=>dropNext=true,replaceLocal:()=>{mp.players.local={...mp.players.local,position:{...mp.players.local.position}};},counts:()=>({queries,txs})};
}
test('real courier adapters agree on gated handshake, request correlation and owner-scoped state',async()=>{
  for(const order of ['select-first','announce-first']){
    const b=bridge(),selected=()=>b.clientEvent('regal:characters:state','{"status":"selected","characterId":"1"}');
    if(order==='select-first'){selected();assert.equal(b.sample(),undefined);assert.equal(b.sent.length,0);b.serverApi.announce(b.actor);}
    else{b.serverApi.announce(b.actor);assert.equal(b.sample(),undefined);assert.equal(b.sent.length,0);selected();}
    b.sample();await b.flush();
    assert.deepEqual(b.sample(),{kind:'pickup',reward:'250',near:true,route:true});
    assert.equal(b.sent[0][0],ns+'sync');assert.equal(b.sent[0].length,2);
    assert.deepEqual(b.counts(),{queries:1,txs:0});
    b.clientEvent('regal:characters:open');
    assert.equal(b.sample(),undefined);assert.ok(b.blips.every(x=>x.dead));
  }
});
test('client E with stale coordinates cannot authorize a server mutation; timeout resyncs without reconnect',async()=>{
  const b=bridge();b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state','{"status":"selected","characterId":"1"}');
  b.sample();await b.flush();assert.equal(b.sample().near,true);
  b.advance(1200);b.actor.dimension=1;b.sample.interact();await b.flush();
  assert.equal(b.sent.at(-1)[0],ns+'start');assert.equal(b.sent.at(-1).length,2);
  assert.deepEqual(b.counts(),{queries:1,txs:0});
  b.advance(8001);assert.equal(b.sample(),undefined);assert.ok(b.blips.every(x=>x.dead));
  b.advance(2000);b.actor.dimension=0;
  b.job({jobId:'a'.repeat(32),routeId:'fixture',reward:'250',destination:dropoff});
  b.sample();await b.flush();
  assert.equal(b.sent.at(-1)[0],ns+'sync');
  assert.deepEqual(b.sample(),{kind:'delivery',reward:'250',near:false,route:true});
  assert.deepEqual(b.counts(),{queries:2,txs:0});
});

test('committed actual PGlite payout with lost ACK recovers exact original receipt via real courier client without a second finish',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),{prepareCourier}=require('../packages/rp/jobs/courier'),{readCash}=require('../packages/rp/economy/cash');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
 await prepareCourier(c);const store=new Store(c),owner='fixture-wire',a=await store.create(owner,'wire','Анна','Север');
 const b=bridge({store,selected:Object.freeze({owner,characterId:a.id})});
 b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state',JSON.stringify({status:'selected',characterId:a.id}));
 b.sample();await b.flush();assert.equal(b.sample().kind,'pickup');
 b.advance(1200);b.sample.interact();await b.flush();assert.equal(b.sample().kind,'delivery');
 const active=(await c.query("SELECT job_id FROM regal_courier_jobs WHERE state='active'")).rows[0];
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[active.job_id]);
 b.native.position={...dropoff};b.actor.position={...dropoff};b.advance(1200);b.dropReply();b.sample.interact();await b.flush();
 assert.equal(await readCash(c,owner,a.id),'250');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
 b.advance(8001);assert.equal(b.sample(),undefined);b.advance(2000);b.sample();await b.flush();
 assert.deepEqual(b.sent.at(-1).slice(0,1),[ns+'recover']);assert.equal(b.sent.at(-1)[2],active.job_id);
 assert.deepEqual(b.sample(),{kind:'paid',reward:'250',near:false,route:false});
 assert.equal(b.sent.filter(x=>x[0]===ns+'finish').length,1);
 assert.equal(await readCash(c,owner,a.id),'250');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
 b.advance(4000);assert.equal(b.sample().kind,'pickup');
});

test('lost committed payout cannot rebind receipt recovery to a replacement local actor',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),{prepareCourier}=require('../packages/rp/jobs/courier'),{readCash}=require('../packages/rp/economy/cash');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
 await prepareCourier(c);const store=new Store(c);
 for(const [n,mode] of ['before-timeout','between-retries'].entries())await t.test(mode,async()=>{
  const owner='recovery-'+mode,a=await store.create(owner,mode,n?'Ирина':'Анна','Север');
  const b=bridge({store,selected:Object.freeze({owner,characterId:a.id})});
  b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state',JSON.stringify({status:'selected',characterId:a.id}));
  b.sample();await b.flush();b.advance(1200);b.sample.interact();await b.flush();
  const active=(await c.query("SELECT job_id FROM regal_courier_jobs WHERE character_id=$1 AND state='active'",[a.id])).rows[0];
  await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[active.job_id]);
  b.native.position={...dropoff};b.actor.position={...dropoff};b.advance(1200);b.dropReply();b.sample.interact();await b.flush();
  assert.equal(await readCash(c,owner,a.id),'250');
  if(mode==='before-timeout'){
   b.replaceLocal();b.advance(8001);b.sample();b.advance(2000);b.sample();await b.flush();
  }else{
   b.advance(8001);b.sample();b.advance(2000);b.dropReply();b.sample();await b.flush();
   assert.equal(b.sent.at(-1)[0],ns+'recover');
   b.advance(8001);b.sample();b.replaceLocal();b.advance(4000);b.sample();await b.flush();
  }
  assert.notEqual(b.sample()?.kind,'paid');
  assert.equal(b.sent.filter(x=>x[0]===ns+'recover').length,mode==='before-timeout'?0:1);
  b.advance(30000);b.sample();await b.flush();
  assert.equal(b.sample().kind,'pickup');
  assert.equal(b.sent.filter(x=>x[0]===ns+'finish').length,1);
  assert.equal(await readCash(c,owner,a.id),'250');
  assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE character_id=$1',[a.id])).rows[0].n,1);
 });
});

test('idle active delivery refreshes expired saved order from actual DB without any finish or payout',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),{prepareCourier}=require('../packages/rp/jobs/courier'),{readCash}=require('../packages/rp/economy/cash');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
 await prepareCourier(c);const store=new Store(c),owner='fixture-idle-expiry',a=await store.create(owner,'idle','Анна','Север');
 const b=bridge({store,selected:Object.freeze({owner,characterId:a.id})});
 b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state',JSON.stringify({status:'selected',characterId:a.id}));
 b.sample();await b.flush();b.advance(1200);b.sample.interact();await b.flush();
 assert.equal(b.sample().kind,'delivery');
 const oldBlip=b.blips.at(-1);
 b.advance(30000);b.sample();await b.flush();
 assert.equal(b.sent.at(-1)[0],ns+'sync');assert.equal(b.sample().kind,'delivery');assert.equal(b.blips.at(-1),oldBlip);
 const order=(await c.query('SELECT job_id FROM regal_courier_jobs WHERE character_id=$1',[a.id])).rows[0];
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '901 seconds' WHERE job_id=$1",[order.job_id]);
 const count=b.sent.length;
 b.advance(29999);b.sample();assert.equal(b.sent.length,count);
 b.advance(1);b.sample();await b.flush();
 assert.equal(b.sent.at(-1)[0],ns+'sync');
 assert.deepEqual(b.sample(),{kind:'pickup',reward:'250',near:true,route:true});
 assert.equal(oldBlip.dead,true);
 assert.equal(b.sent.filter(x=>x[0]===ns+'start').length,1);
 assert.equal(b.sent.filter(x=>x[0]===ns+'finish'||x[0]===ns+'recover').length,0);
 assert.equal(await readCash(c,owner,a.id),'0');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,0);
 assert.equal((await c.query('SELECT state FROM regal_courier_jobs WHERE job_id=$1',[order.job_id])).rows[0].state,'active');
});

test('replacement local actor before E without render must independently sync before finishing saved order',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store'),{prepareCourier}=require('../packages/rp/jobs/courier'),{readCash}=require('../packages/rp/economy/cash');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:fn=>pg.transaction(fn)};
 await prepareCourier(c);const store=new Store(c),owner='fixture-admission',a=await store.create(owner,'admission','Анна','Север');
 const b=bridge({store,selected:Object.freeze({owner,characterId:a.id})});
 b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state',JSON.stringify({status:'selected',characterId:a.id}));
 b.sample();await b.flush();b.advance(1200);b.sample.interact();await b.flush();b.sample();
 await c.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE character_id=$1",[a.id]);
 b.native.position={...dropoff};b.actor.position={...dropoff};b.advance(1200);b.replaceLocal();b.sample.interact();await b.flush();
 assert.equal(await readCash(c,owner,a.id),'0');
 assert.equal(b.sent.filter(x=>x[0]===ns+'finish').length,0);
 assert.ok(b.blips.every(x=>x.dead));
 b.advance(2000);b.sample();await b.flush();assert.equal(b.sent.at(-1)[0],ns+'sync');
 assert.equal(b.sample().kind,'delivery');b.advance(1200);b.sample.interact();await b.flush();
 assert.equal(b.sample().kind,'paid');assert.equal(await readCash(c,owner,a.id),'250');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,1);
});
