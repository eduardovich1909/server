'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../packages/rp/inventory');
const ns='regal:inventory:';
function setup(allowGround,getGround){
  const handlers={},commands={},calls=[],sent=[];
  const point={x:7,y:8,z:9,dimension:0};
  const player={...point,position:{x:7,y:8,z:9},health:100,vehicle:null,call:(event,[raw])=>{
    if(event===ns+'state')sent.push(JSON.parse(raw));
  }};
  let time=1000,ctx={owner:'account:7',characterId:'12'};
  const service={
    list:async()=>[],snapshot:async()=>({version:'14',items:[],backpack:{equipped:false,items:[]}}),
    nearby:async (owner,id,origin)=>{calls.push(['nearby',owner,id,origin()]);return [{dropId:'22',item:'water',label:'Вода',quantity:1}];},
    transfer:async (owner,id,op,origin)=>{calls.push(['transfer',owner,id,op,origin()]);return {code:'picked'};}
  };
  install({events:{add:(k,f)=>handlers[k]=f,addCommand:(k,f)=>commands[k]=f}},{
    allowGround,getContext:()=>ctx,getInventory:async()=>service,getGround:getGround??(async()=>service),now:()=>time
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
  const p={health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},call(name,[raw]){if(name===ns+'state')sent=JSON.parse(raw);}};
  const ev={},commands={};
  install({events:{add:(k,f)=>ev[k]=f,addCommand:(k,f)=>commands[k]=f}},{
    allowGround:true,getContext:()=>({owner,characterId:ch.id}),getStore:async()=>store,now:()=>stamp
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
