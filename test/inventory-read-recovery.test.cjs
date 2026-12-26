'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const sourcePath=require.resolve('../client_packages/regal/inventory-client');
const source=fs.readFileSync(sourcePath,'utf8');
const loadDependency=require('node:module').createRequire(sourcePath);
const ns='regal:inventory:',ui='regal:inventoryUI:';
function fixture(){
 const events={},remote=[],views=[],timers=new Map();let clock=1000,seq=0,throwNext=false;
 class Clock extends Date{static now(){return clock;}}
 const mp={events:{add:(k,f)=>events[k]=f,callRemote:(...a)=>{remote.push(a);if(throwNext){throwNext=false;throw Error('offline');}}},gui:{cursor:{visible:false,show(){}}},browsers:{new(){const b={calls:[],destroyed:false,call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};views.push(b);return b;}}};
 const sandbox={module:{exports:{}},require:loadDependency,Date:Clock,setTimeout:(fn,delay)=>{const id=++seq;timers.set(id,{fn,at:clock+delay});return id;},clearTimeout:id=>timers.delete(id)};
 vm.runInNewContext(source,sandbox);sandbox.module.exports(mp,()=>{},()=>false,()=>clock);
 const fire=(n,...a)=>events[n]?.(...a),open=()=>{fire(ns+'open');fire(ui+'ready');};
 const state=(status='ready',items=[],version='1',id=remote.at(-1)[1])=>fire(ns+'state',JSON.stringify({requestId:id,status,items,version}));
 function advance(ms){clock+=ms;for(const [id,t] of timers)if(t.at<=clock){timers.delete(id);t.fn();}fire('render');}
 return {fire,open,state,advance,remote,views,now:()=>clock,failNext:()=>{throwNext=true;}};
}
const item={slot:1,item:'water',label:'Вода',quantity:1};
test('lost mutation response recovers by fresh inventory read only; late result cannot overwrite the new revision',()=>{
 const f=fixture();f.open();f.state('ready',[item]);f.fire(ui+'move','1',1,2);const old=f.remote.at(-1)[1];
 f.advance(8100);assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).status,'error');
 f.fire(ui+'move','1',1,3);assert.equal(f.remote.length,2);f.advance(1100);
 assert.deepEqual(f.remote.map(a=>a[0]),[ns+'read',ns+'move',ns+'read']);assert.notEqual(f.remote.at(-1)[1],old);
 f.state('ready',[{...item,slot:2}],'2');f.state('ready',[item],'1',old);
 assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]).items,[{...item,slot:2}]);
 f.fire(ui+'move','2',2,3);assert.equal(f.remote.at(-1)[0],ns+'move');f.fire(ui+'close');
});
test('read recovery is bounded even when the network throws or replies error and does not cross a character reset',()=>{
 const f=fixture();f.failNext();f.open();assert.equal(f.views[0].destroyed,false);assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).status,'error');
 f.advance(1100);assert.equal(f.remote.length,2);f.state('error');f.advance(2200);assert.equal(f.remote.length,3);f.state('error');f.advance(30000);assert.equal(f.remote.length,3);
 f.fire(ui+'retry');assert.equal(f.remote.length,4);f.state('error');f.fire('regal:characters:open');f.advance(30000);assert.equal(f.remote.length,4);
 f.open();assert.equal(f.remote.length,5);const v=f.views.at(-1);f.state('ready',[item],'1',f.remote[3][1]);assert.equal(v.calls.length,0);f.state('ready',[item]);assert.equal(v.calls.length,1);f.fire(ui+'close');
});

test('lost actual PGlite move acknowledgement recovers saved revision without a second write',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store'),backend=require('../packages/rp/inventory'),{migrateMovement,snapshot}=require('../packages/rp/inventory/move');
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await migrate(c);const store=new Store(c),id=(await store.create('fixture','inv-recovery','Анна','Север')).id;
 await backend.migrateInventory(c);await migrateMovement(c);await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'water',1)",[id]);
 const f=fixture(),hooks={};let hideReply=false,cursor=0;
 const identity=Object.freeze({owner:'fixture',characterId:id});
 const player={id:1,health:100,call:(name,args)=>{if(hideReply&&name===ns+'state'){hideReply=false;return;}f.fire(name,...args);}};
 backend.install({players:{at:n=>n===player.id?player:null,exists:p=>p===player},events:{add:(k,v)=>hooks[k]=v,addCommand(){}}},{getContext:()=>identity,getIdentity:()=>identity,getStore:async()=>store,allowMove:true,now:f.now});
 async function drain(){while(cursor<f.remote.length){const [event,...args]=f.remote[cursor++];await hooks[event](player,...args);}}
 hooks[ns+'requestOpen'](player);f.fire(ui+'ready');await drain();
 const first=JSON.parse(f.views[0].calls.at(-1)[1]);assert.equal(first.version,'1');
 hideReply=true;f.fire(ui+'move',first.version,1,2);await drain();
 assert.deepEqual(await snapshot(c,'fixture',id),{version:'2',items:[{...item,slot:2}]});
 f.advance(8100);f.advance(1100);await drain();
 const after=JSON.parse(f.views[0].calls.at(-1)[1]);assert.equal(after.version,'2');assert.deepEqual(after.items,[{...item,slot:2}]);assert.equal(after.outcome,undefined);
 assert.deepEqual(f.remote.map(a=>a[0]),[ns+'read',ns+'move',ns+'read']);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves')).rows[0].n,1);f.fire(ui+'close');
});
