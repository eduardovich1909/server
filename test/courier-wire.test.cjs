'use strict';
// Transport contract test. The event bridge and native player/SQL fixtures are
// doubles; neither this test nor its payment-free path is a GTA/PostgreSQL test.
const test=require('node:test');
const assert=require('node:assert/strict');
const {install:installServer}=require('../packages/rp/jobs/session');
const installClient=require('../client_packages/regal/courier-client');
const ns='regal:courier:';
const pickup={x:1,y:2,z:3,dimension:0};
const dropoff={x:101,y:2,z:3,dimension:0};
const route={id:'fixture',pickup,dropoff,reward:'250',minSeconds:30,maxSeconds:900};
function bridge(){
  let time=10000,context={owner:'fixture-owner',characterId:'1'},queries=0,txs=0,job=null;
  const server=new Map(),client=new Map(),sent=[],blips=[],operations=[];
  const native={position:{...pickup},dimension:0,getHealth:()=>200,isDead:()=>false,isTypingInTextChat:false};
  const actor={id:1,position:{...pickup},dimension:0,health:100,call:(name,args)=>client.get(name)?.(...args)};
  const serverApi=installServer({events:{add:(name,fn)=>server.set(name,fn)},players:{at:id=>id===actor.id?actor:null,exists:p=>p===actor}},{
    route,now:()=>time,getIdentity:p=>p===actor?context:null,prepare:async()=>{},
    getStore:async()=>({connection:{query:async(sql,params)=>{
      assert.match(sql,/ch.owner_id=\$1 AND ch.id=\$2/);
      assert.deepEqual(params,['fixture-owner','1']);queries++;
      return {rows:job?[job]:[]};
    },tx:async()=>{txs++;throw new Error('test must not write');}}})
  });
  const mp={events:{add:(n,f)=>client.set(n,f),callRemote:(name,...args)=>{
    sent.push([name,...args]);operations.push(Promise.resolve(server.get(name)(actor,...args)));
  }},players:{local:native},gui:{cursor:{visible:false},chat:{}},game:{ui:{isPauseMenuActive:()=>false}},
  Vector3:function(x,y,z){Object.assign(this,{x,y,z});},
  blips:{new:()=>{const b={handle:1,dead:false,setRoute(){},destroy(){this.dead=true;}};blips.push(b);return b;}}};
  const sample=installClient(mp,()=>false,()=>false,()=>false,()=>time,false);
  return {sample,actor,native,sent,blips,serverApi,actorEvent:(n,...args)=>server.get(n)(actor,...args),
    clientEvent:(n,...args)=>client.get(n)?.(...args),flush:()=>Promise.all(operations.splice(0)),
    advance:n=>time+=n,context:v=>context=v,job:v=>job=v,counts:()=>({queries,txs})};
}
test('real courier adapters agree on gated handshake, request correlation and owner-scoped state',async()=>{
  for(const order of ['select-first','announce-first']){
    const b=bridge(),selected=()=>b.clientEvent('regal:characters:state','{"status":"selected"}');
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
  const b=bridge();b.serverApi.announce(b.actor);b.clientEvent('regal:characters:state','{"status":"selected"}');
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
