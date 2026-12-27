'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../packages/rp/inventory');
const ns='regal:inventory:';
function setup(allowGround,getGround){
  const handlers={},commands={},calls=[],sent=[];
  const point={x:7,y:8,z:9,dimension:0};
  const player={id:1,...point,position:{x:7,y:8,z:9},health:100,vehicle:null,call:(event,[raw])=>{
    if(event===ns+'state')sent.push(JSON.parse(raw));
  }};
  let time=1000,ctx={owner:'account:7',characterId:'12'};
  const service={
    list:async()=>[],snapshot:async()=>({version:'14',items:[],backpack:{equipped:false,items:[]}}),
    nearby:async (owner,id,origin)=>{calls.push(['nearby',owner,id,origin()]);return [{dropId:'22',item:'water',label:'Вода',quantity:1}];},
    transfer:async (owner,id,op,origin)=>{calls.push(['transfer',owner,id,op,origin()]);return {code:'picked'};}
  };
  install({players:{at:id=>id===1?player:null,exists:v=>v===player||v===1},events:{add:(k,f)=>handlers[k]=f,addCommand:(k,f)=>commands[k]=f}},{
    allowGround,getContext:()=>ctx,getIdentity:()=>ctx,getInventory:async()=>service,getGround:getGround??(async()=>service),now:()=>time
  });
  return {point,player,commands,sent,calls,handlers,event:(action,...args)=>handlers[ns+action]?.(player,...args),
    context(value){ctx=value;},tick(){time+=1000;}};
}
test('ground events stay absent by default; inventory behaves normally without ground',async()=>{
  const f=setup(false,()=>{assert.fail('disabled module must not load');});
  for(const name of ['groundDrop','groundPick','close'])assert.equal(f.handlers[ns+name],undefined);
  f.event('requestOpen');await f.event('read','read1');
  assert.deepEqual(f.sent,[{requestId:'read1',status:'ready',items:[]}]);
});
test('ground operations use active inventory owner and native point, never client-supplied geometry',async()=>{
  const f=setup(true);
  assert.equal(typeof f.handlers[ns+'groundDrop'],'function');
  await f.event('groundPick','before','14',1,'22');assert.deepEqual(f.calls,[]);
  f.event('requestOpen');
  await f.event('groundPick','bad','14',1,'22',{x:0,y:0,z:0});assert.deepEqual(f.calls,[]);
  await f.event('read','view');
  assert.deepEqual(f.sent.at(-1),{requestId:'view',status:'ready',items:[],version:'14',
    ground:{status:'ready',items:[{dropId:'22',item:'water',label:'Вода',quantity:1}]}});
  await f.event('groundPick','good','14',1,'22');
  assert.deepEqual(f.calls.find(a=>a[0]==='transfer'),['transfer','account:7','12',{action:'pick',req:'good',version:'14',slot:1,dropId:'22'},f.point]);
  assert.equal(f.sent.at(-1).outcome,'picked');
  const count=f.calls.length;await f.event('groundDrop','spam','14',1);assert.equal(f.calls.length,count);
  f.event('close');f.tick();await f.event('groundDrop','after','14',1);assert.equal(f.calls.length,count);
});
test('movement or an unavailable ground service does not hide the existing inventory',async()=>{
  let loaderCalls=0;
  const f=setup(true,async()=>{loaderCalls++;throw Error('ground is temporarily unavailable');});
  f.event('requestOpen');f.player.vehicle={};await f.event('read','car1');
  assert.equal(loaderCalls,0);
  assert.deepEqual(f.sent.at(-1),{requestId:'car1',status:'ready',items:[],version:'14',ground:{status:'unavailable'}});
  f.player.vehicle=null;f.tick();await f.event('groundDrop','fail','14',1);
  assert.equal(loaderCalls,1);
  assert.equal(f.sent.at(-1).outcome,'unavailable');
  assert.equal(f.sent.at(-1).status,'ready');
});
test('closing or changing character during an awaited ground load suppresses late replies and writes',async()=>{
  let resolve;
  let entered;const loading=new Promise(r=>{entered=r;});
  const f=setup(true,()=>new Promise(r=>{resolve=r;entered();}));
  f.event('requestOpen');
  const pending=f.event('groundDrop','late','14',1);
  await loading;
  f.event('close');
  f.context({owner:'account:7',characterId:'13'});
  resolve({transfer:async()=>assert.fail('stale ground operation ran')});
  await pending;
  assert.deepEqual(f.sent,[]);
});

test('actual storage is configured lazily, and pickup through authorized inventory restores a stack',async t=>{
  const {PGlite}=require('@electric-sql/pglite');
  const {Store,migrate}=require('../packages/rp/characters/store');
  const {migrateInventory}=require('../packages/rp/inventory');
  const pg=new PGlite(); t.after(()=>pg.close());
  const c={query:(sql,p)=>pg.query(sql,p),tx:f=>pg.transaction(f)};
  await migrate(c);await migrateInventory(c);
  const store=new Store(c),owner='ground-session-test',ch=await store.create(owner,'seed','Ivan','North');
  await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2)",[ch.id]);
  let sent,stamp=1000;
  const p={id:1,health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},call(name,[raw]){if(name===ns+'state')sent=JSON.parse(raw);}};
  const ev={},commands={},identity=Object.freeze({owner,characterId:ch.id});
  install({players:{at:id=>id===1?p:null,exists:v=>v===p||v===1},events:{add:(k,f)=>ev[k]=f,addCommand:(k,f)=>commands[k]=f}},{
    allowGround:true,getContext:()=>identity,getIdentity:()=>identity,getStore:async()=>store,now:()=>stamp
  });
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length,0);
  ev[ns+'requestOpen'](p);
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length,0);
  await ev[ns+'read'](p,'view');assert.deepEqual(sent.ground,{status:'ready',items:[]});
  assert.equal((await c.query('SELECT version FROM regal_migrations WHERE version=45')).rows.length,1);
  await ev[ns+'groundDrop'](p,'drop',sent.version,1);
  assert.equal(sent.outcome,'dropped');assert.deepEqual(sent.items,[]);const [row]=sent.ground.items;
  assert.equal(row.quantity,2);
  stamp+=250;
  await ev[ns+'groundPick'](p,'pick',sent.version,2,row.dropId);
  assert.equal(sent.outcome,'picked');assert.deepEqual(sent.ground.items,[]);
  assert.deepEqual(sent.items.map(i=>[i.slot,i.quantity]),[[2,2]]);
});

test('trusted per-player gate and exact selected identity deny ground capability/late SQL without hiding personal inventory',async()=>{
  let allowed=false,identity={owner:'account:7',characterId:'12'},ctx={owner:'account:7',characterId:'12'},time=1000,loads=0,resolve,entered;
  const loadStarted=new Promise(r=>entered=r),sent=[],events={};
  const p={id:1,health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},call:(name,args)=>sent.push([name,...args])};
  install({players:{at:id=>id===1?p:null,exists:v=>v===p||v===1},events:{add:(k,f)=>events[k]=f}},{allowGround:true,allowMove:true,getContext:()=>ctx,getIdentity:()=>identity,
    canGround:(player,context)=>player===p&&context.owner===ctx.owner&&allowed,
    now:()=>time,getInventory:async()=>({snapshot:async()=>({version:'1',items:[{slot:1,item:'water',label:'Вода',quantity:1}]})}),
    getGround:async()=>{loads++;return {nearby:async()=>[],transfer:async(_owner,_id,_op,sample)=>{entered();await new Promise(r=>resolve=r);assert.equal(sample(),null);return {code:'unavailable'};}};}
  });
  events[ns+'requestOpen'](p);assert.deepEqual(sent.at(-1),[ns+'open']);
  await events[ns+'read'](p,'no-ground');assert.equal(JSON.parse(sent.at(-1)[1]).ground,undefined);assert.equal(loads,0);
  await events[ns+'groundDrop'](p,'forged','1',1);assert.equal(loads,0);
  allowed=true;time+=1000;events[ns+'requestOpen'](p);assert.deepEqual(sent.at(-1),[ns+'open',true]);
  await events[ns+'read'](p,'with-ground');assert.equal(JSON.parse(sent.at(-1)[1]).ground.status,'ready');
  const pending=events[ns+'groundDrop'](p,'late','1',1);await loadStarted;
  const responses=sent.length;identity={...ctx};resolve();await pending;
  assert.equal(sent.length,responses,'old selected generation must not receive late state');
  const before=loads;time+=1000;await events[ns+'groundDrop'](p,'revoked','1',1);assert.equal(loads,before);
});

test('revoked QA ground entitlement stays unavailable through same session and leaves other inventory actions usable',async()=>{
  let allowed=true,identity={owner:'account:7',characterId:'12'},time=1000,loads=0,resolve,entered;
  const waiting=new Promise(r=>entered=r),events={},sent=[];
  const p={id:1,health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},call:(name,args)=>sent.push([name,...args])};
  install({players:{at:id=>id===p.id?p:null,exists:q=>q===p},events:{add:(k,f)=>events[k]=f}},{allowGround:true,allowMove:true,getContext:()=>({...identity}),getIdentity:()=>identity,canGround:()=>allowed,
    now:()=>time,getInventory:async()=>({snapshot:async()=>({version:'1',items:[]}),move:async()=>({code:'moved'})}),
    getGround:async()=>{loads++;entered();return new Promise(r=>resolve=r);}
  });
  events[ns+'requestOpen'](p);const pending=events[ns+'groundDrop'](p,'late','1',1);await waiting;
  allowed=false;resolve({transfer:async()=>assert.fail('revoked ground operation ran'),nearby:async()=>assert.fail('revoked ground read ran')});await pending;
  const view=JSON.parse(sent.at(-1)[1]);assert.equal(view.status,'ready');assert.equal(view.ground.status,'unavailable');assert.notEqual(view.outcome,'dropped');
  allowed=true;time+=1000;await events[ns+'groundDrop'](p,'again','1',1);assert.equal(loads,1);
  await events[ns+'move'](p,'move','1',1,2);
  assert.equal(JSON.parse(sent.at(-1)[1]).outcome,'moved');assert.equal(JSON.parse(sent.at(-1)[1]).ground.status,'unavailable');
});

test('installed ordinary ground transaction rolls back on observed death/respawn or native replacement after INSERT',async t=>{
  const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());
  const {Store,migrate}=require('../packages/rp/characters/store'),{prepareGround}=require('../packages/rp/inventory/ground');
  let afterInsert=null;
  const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(tx=>f({query:async(sql,args)=>{
    const r=await tx.query(sql,args);
    if(afterInsert&&sql.includes('INSERT INTO regal_ground_items')){const run=afterInsert;afterInsert=null;await run();}
    return r;
  }}))};
  await migrate(c);await prepareGround(c);const store=new Store(c);
  for(const reason of ['death-spawn','replacement']){
    const owner='account:'+reason,id=(await store.create(owner,'fixture','Test',reason==='death-spawn'?'Death':'Replacement')).id;
    await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES ($1,1,'water',2)",[id]);
    const ev=new Map(),out=[],p={id:1,health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},call:(n,[raw])=>{if(n===ns+'state')out.push(JSON.parse(raw));}};
    const identity=Object.freeze({owner,characterId:id});let pooled=p,stamp=1000;
    const fire=(name,...args)=>Promise.all((ev.get(name)||[]).map(fn=>fn(p,...args)));
    const mp={players:{at:n=>n===1?pooled:null,exists:q=>q===pooled||q===1},events:{add:(n,f)=>{if(!ev.has(n))ev.set(n,[]);ev.get(n).push(f);}}};
    install(mp,{getIdentity:()=>identity,getContext:()=>({...identity}),getStore:async()=>store,allowMove:true,allowDrink:true,allowBackpack:true,allowGround:true,now:()=>stamp});
    await fire(ns+'requestOpen');await fire(ns+'read','initial');assert.equal(out.at(-1).ground.status,'ready');
    const version=out.at(-1).version,emitted=out.length;let triggered=false;
    afterInsert=async()=>{triggered=true;if(reason==='death-spawn'){
      p.health=0;await fire('playerDeath');p.health=100;await fire('playerSpawn');
    }else pooled={id:1,health:100};};
    await fire(ns+'groundDrop','review-race',version,1);
    assert.equal(triggered,true);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_items WHERE character_id=$1',[id])).rows[0].n,0,reason);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_ground_receipts WHERE character_id=$1',[id])).rows[0].n,0);
    assert.deepEqual((await c.query('SELECT slot,quantity FROM regal_inventory_slots WHERE character_id=$1',[id])).rows,[{slot:1,quantity:2}]);
    assert.equal((await c.query('SELECT version::text AS version FROM regal_inventory_heads WHERE character_id=$1',[id])).rows[0].version,version);
    assert.equal(out.length,emitted,'no response to revoked actor');
    pooled=p;stamp+=1000;await fire(ns+'groundDrop','retired',''+version,1);
    assert.equal(out.length,emitted,'old session cannot revive when actor returns');
    await fire(ns+'requestOpen');await fire(ns+'read','fresh');assert.equal(out.at(-1).ground.status,'ready');
    await fire(ns+'groundDrop','fresh-drop',out.at(-1).version,1);
    assert.equal(out.at(-1).outcome,'dropped');
  }
});

test('ground admission, native origin getters and exact outbound callable cannot revive an observed lifecycle or pool loss',async()=>{
  const owner='account:ground',characterId='12',identity=Object.freeze({owner,characterId});
  const point={x:1,y:2,z:3};
  for(const reason of ['admission-call','position-getter','response-call','quit']){
    const ev=new Map(),out=[],p={id:1,health:100,dimension:0,vehicle:null};
    let pooled=p,stamp=1000,mutate=null,transferCalls=0,callReads=0;
    const fire=(n,...args)=>Promise.all((ev.get(n)||[]).map(f=>f(p,...args)));
    const call=function(n,args){assert.equal(this,p);out.push([n,...args]);};
    Object.defineProperties(p,{position:{get(){if(reason==='position-getter'&&mutate){const f=mutate;mutate=null;f();}return point;}},
      call:{get(){callReads++;if(reason!=='position-getter'&&reason!=='quit'&&mutate){const f=mutate;mutate=null;f();}return call;}}});
    install({players:{at:id=>id===1?pooled:null,exists:v=>v===pooled||v===1},events:{add:(n,f)=>{if(!ev.has(n))ev.set(n,[]);ev.get(n).push(f);}}},{
      allowGround:true,getIdentity:()=>identity,getContext:()=>identity,now:()=>stamp,
      getInventory:async()=>({snapshot:async()=>({version:'1',items:[]})}),
      getGround:async()=>({nearby:async()=>[],transfer:async()=>{transferCalls++;return {code:'dropped'};}})
    });
    if(reason==='admission-call'){
      mutate=()=>{void fire('playerSpawn');};
      await fire(ns+'requestOpen');assert.deepEqual(out,[]);
      await fire(ns+'groundDrop','stale','1',1);assert.equal(transferCalls,0);
      stamp+=1000;await fire(ns+'requestOpen');assert.deepEqual(out.at(-1),[ns+'open',true]);
      continue;
    }
    await fire(ns+'requestOpen');assert.equal(callReads,1);assert.deepEqual(out[0],[ns+'open',true]);
    if(reason==='position-getter')mutate=()=>{pooled={id:1};};
    if(reason==='response-call')mutate=()=>{void fire('playerSpawn');};
    if(reason==='quit'){await fire('playerQuit');stamp+=1000;await fire(ns+'requestOpen');assert.equal(out.length,1);}
    await fire(ns+'groundDrop','intent','1',1);
    assert.equal(transferCalls,reason==='response-call'?1:0);assert.equal(out.length,1,'no state after lost native actor');
    if(reason==='response-call')assert.equal(callReads,2,'native callable resolved at most once per attempted response');
    pooled=p;stamp+=1000;await fire(ns+'groundDrop','old-window','1',1);
    assert.equal(transferCalls,reason==='response-call'?1:0);
  }
});
