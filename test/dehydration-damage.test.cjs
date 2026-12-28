'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
let damage;try{damage=require('../packages/rp/inventory/dehydration-session');}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.includes('dehydration-session'))throw e;}
const water=require('../packages/rp/inventory/water'),{Store,migrate}=require('../packages/rp/characters/store');
const config={bind:'127.0.0.1',port:22205,announce:false};
const env={REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_THIRST_ENABLED:'1',REGAL_THIRST_DAMAGE_ENABLED:'1',REGAL_THIRST_DAMAGE_NATIVE_ACCEPTED:'1',REGAL_THIRST_DAMAGE_TEST_OWNER:'account:1',REGAL_THIRST_DAMAGE_TEST_CHARACTER:'1'};
function fixture(){
 assert.equal(typeof damage?.createTracker,'function','missing closed dehydration consequence');
 let now=1000,scope=true,hydration={thirst:0,revision:'1'},health=100,calls=0,writes=[],hook=null;
 const p={get health(){return health;},set health(v){writes.push(v);health=v;}};
 const tracker=damage.createTracker({player:p,readHydration:()=>hydration,isCurrent:()=>scope,now:()=>now,
  withEmptyThirst:async(revision,current,apply)=>{calls++;assert.equal(revision,hydration.revision);if(hook)return hook(current,apply);if(current())apply();return hydration;},
  observeHydration:s=>{if(s)hydration=s;}});
 return {p,tracker,advance:n=>now+=n,scope:v=>scope=v,hydration:v=>hydration=v,health:v=>health=v,hook:v=>hook=v,calls:()=>calls,writes};
}
test('only explicit pinned disposable actor at isolated ordinary 22205 qualifies; no QA or competing modes',()=>{
 assert.equal(typeof damage?.options,'function','missing closed dehydration profile');
 const p=damage.options(env,config);assert.ok(p);assert.equal(p.allows('account:1','1'),true);assert.equal(p.allows('account:2','1'),false);
 for(const patch of [{REGAL_THIRST_DAMAGE_ENABLED:'0'},{REGAL_THIRST_DAMAGE_NATIVE_ACCEPTED:'0'},{REGAL_THIRST_ENABLED:'0'},{REGAL_INVENTORY_ENABLED:'0'},{REGAL_THIRST_DAMAGE_TEST_OWNER:'fixture'},{REGAL_THIRST_DAMAGE_TEST_CHARACTER:'1\n'},{REGAL_QA_DATABASE_URL:'other'},{REGAL_PRIVATE_SHARED_MODAL_ENABLED:'1'},{REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'1'},{REGAL_PHONE_PREVIEW_ENABLED:'1'}])assert.equal(damage.options({...env,...patch},config),null,JSON.stringify(patch));
 assert.equal(damage.options(env,{...config,port:22005}),null);assert.equal(damage.options(env,{...config,announce:true}),null);
});
test('confirmed zero for one continuous living minute loses exactly five HP, no early/catch-up damage, resets on death/spawn',async()=>{
 const f=fixture();await f.tracker.pulse();f.advance(59999);await f.tracker.pulse();assert.equal(f.calls(),0);
 f.advance(1);await f.tracker.pulse();assert.deepEqual(f.writes,[95]);await f.tracker.pulse();assert.equal(f.calls(),1);
 f.advance(600000);await f.tracker.pulse();assert.deepEqual(f.writes,[95,90]);f.health(0);f.tracker.interrupt();f.advance(120000);await f.tracker.pulse();assert.equal(f.calls(),2);
 f.health(100);f.tracker.interrupt();await f.tracker.pulse();f.advance(59999);await f.tracker.pulse();assert.equal(f.calls(),2);
 f.advance(1);await f.tracker.pulse();assert.deepEqual(f.writes,[95,90,95]);f.tracker.close();f.advance(60000);await f.tracker.pulse();assert.equal(f.calls(),3);
});
test('read revision change or positive state while waiting revokes exact pending native damage, unknown ack never retries same minute',async()=>{
 const f=fixture();await f.tracker.pulse();f.advance(60000);
 let release;f.hook(async(current,apply)=>{await new Promise(r=>release=r);if(current())apply();return {thirst:25,revision:'2'};});
 const pending=f.tracker.pulse();f.hydration({thirst:25,revision:'2'});release();await pending;assert.deepEqual(f.writes,[]);
 f.hydration({thirst:0,revision:'3'});f.hook(async(current,apply)=>{if(current())apply();throw Error('ack lost');});
 await f.tracker.pulse();f.advance(60000);await f.tracker.pulse();assert.deepEqual(f.writes,[95]);f.advance(1000);await f.tracker.pulse();assert.equal(f.calls(),2);
 f.advance(59000);await f.tracker.pulse();assert.deepEqual(f.writes,[95,90]);
});
test('scope loss, out of range health, native getter change and monotonic rollback never write',async()=>{
 const f=fixture();await f.tracker.pulse();f.advance(60000);
 let release;f.hook(async(current,apply)=>{await new Promise(r=>release=r);if(current())apply();return null;});
 const work=f.tracker.pulse();f.tracker.interrupt();release();await work;assert.deepEqual(f.writes,[]);
 f.health(101);await f.tracker.pulse();f.advance(120000);await f.tracker.pulse();assert.deepEqual(f.writes,[]);
 f.health(100);await f.tracker.pulse();f.advance(-1);await f.tracker.pulse();f.advance(120000);await f.tracker.pulse();assert.deepEqual(f.writes,[]);
});
test('durable zero revision is rechecked under the same character lock and never writes when water has already restored thirst',async t=>{
 const db=new PGlite();t.after(()=>db.close());let locked=false;
 const c={query:(...args)=>db.query(...args),tx:(fn,guard)=>db.transaction(async tx=>{locked=true;try{const out=await fn(tx);if(guard)guard();return out;}finally{locked=false;}})};
 await migrate(c);await water.migrateWater(c);const id=(await new Store(c).create('account:1','fixture','Анна','Север')).id;
 await c.query('INSERT INTO regal_character_hydration(character_id,thirst,revision) VALUES($1,0,1)',[id]);
 let hits=0;assert.equal(typeof water.withEmptyThirst,'function','missing read-only locked hydration proof');
 const apply=()=>{assert.equal(locked,true);hits++;return true;};
 assert.deepEqual(await water.withEmptyThirst(c,'account:1',id,'1',()=>true,apply),{thirst:0,revision:'1'});assert.equal(hits,1);
 await c.query('UPDATE regal_character_hydration SET thirst=25,revision=2 WHERE character_id=$1',[id]);
 assert.deepEqual(await water.withEmptyThirst(c,'account:1',id,'1',()=>true,apply),{thirst:25,revision:'2'});assert.equal(hits,1);
 assert.equal(await water.withEmptyThirst(c,'account:2',id,'1',()=>true,apply),null);
 assert.equal(await water.withEmptyThirst(c,'account:1',id,'2',()=>false,apply),null);assert.equal(hits,1);
 await c.query('UPDATE regal_character_hydration SET thirst=0,revision=3 WHERE character_id=$1',[id]);
 let live=true;const original=c.tx;
 c.tx=(fn,guard)=>original(tx=>fn({query:async(sql,...args)=>{const r=await tx.query(sql,...args);if(sql.startsWith('SELECT COALESCE(h.thirst,100)'))live=false;return r;}}),guard);
 assert.equal(await water.withEmptyThirst(c,'account:1',id,'3',()=>live,apply),null);assert.equal(hits,1);

});
test('the final native health getter may revoke selection; an old player wrapper must not receive damage',async()=>{
 let time=1000,scope=true,phase=false,reads=0,writes=0;
 const p={get health(){if(phase&&++reads===9)scope=false;return 100;},set health(v){writes++;}};
 const tracker=damage.createTracker({player:p,readHydration:()=>({thirst:0,revision:'1'}),isCurrent:()=>scope,now:()=>time,
  withEmptyThirst:async(_r,_current,apply)=>{phase=true;apply();phase=false;return {thirst:0,revision:'1'};}});
 await tracker.pulse();time+=60000;await tracker.pulse();assert.equal(scope,false);assert.equal(writes,0,'selection loss observed before setter must deny');
});
test('actual ordinary boot gives only the pinned disposable character native dehydration damage through existing HUD timer; default remains unchanged',async t=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');const root=path.join(__dirname,'../packages/rp');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...args)=>pg.query(...args),tx:(fn,guard)=>pg.transaction(async tx=>{const out=await fn(tx);if(guard)guard();return out;})};
 await migrate(c);await water.migrateWater(c);const store=new Store(c),owner='account:1',id=(await store.create(owner,'fixture-native','Анна','Север')).id;
 await c.query('INSERT INTO regal_character_hydration(character_id,thirst,revision) VALUES($1,0,1)',[id]);
 function boot(e,conf=config){
  let time=1000,health=100,identity=null,spawn,damageCount=0;const events=new Map(),frames=[],writes=[],timers=[],pending=[];
  const p={id:1,armour:0,dimension:0,vehicle:null,position:{x:0,y:0,z:30},get health(){return health;},set health(v){writes.push(v);health=v;},spawn(pos){this.position=pos;},call(n,args){frames.push([n,...args]);},outputChatBox(){}};
  const mp={players:{length:1,at:n=>n===1?p:null,exists:x=>x===p||x===1},events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},addCommand(){}},joaat:()=>101,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},Date:{now:()=>time},console:{warn(){},error(){}},setInterval(fn,delay){timers.push({fn,delay});return timers.length;},clearInterval(){},require(k){
   if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
   if(k==='./characters/session')return {install:(_m,_s,fn)=>{spawn=fn;return {ready(){},selectedContext:q=>q===p&&identity?{...identity}:null,selectedIdentity:q=>q===p?identity:null};}};
   if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({owner:()=>identity?.owner,ready(){}})};
   if(k==='./characters/database')return {connect:()=>({store:async()=>store})};
   if(k==='./inventory/dehydration-session'){const real=require(path.join(root,k));return {...real,createTracker:o=>real.createTracker({...o,now:()=>time})};}
   if(k==='./inventory'){const real=require(path.join(root,k));return {...real,install(...args){const i=real.install(...args);return {...i,
    readThirst(...a){const promise=i.readThirst(...a);pending.push(promise);return promise;},
    withEmptyThirst(...a){damageCount++;const promise=i.withEmptyThirst(...a);pending.push(promise);return promise;}
   };}};}
   return require(path.join(root,k));
  }});
  return {events,frames,writes,p,calls:()=>damageCount,async select(selectedOwner=owner,selectedId=id){spawn(p,{id:selectedId,firstName:'Анна',lastName:'Север'},{owner:selectedOwner});identity=Object.freeze({owner:selectedOwner,characterId:selectedId});await Promise.resolve();},
   async tick(delta=0){time+=delta;for(const x of timers.filter(x=>x.delay===500))x.fn();while(pending.length)await Promise.all(pending.splice(0));await Promise.resolve();},
   fire(n){for(const f of events.get(n)||[])f(p);}};
 }
 const f=boot(env);await f.select();await f.tick();await f.tick(500);assert.ok(f.frames.some(x=>x[0]==='regal:hud:identity'&&JSON.parse(x[1]).thirst===0));
 await f.tick(59999);assert.equal(f.calls(),0);await f.tick(1);assert.deepEqual(f.writes,[95]);assert.equal(f.calls(),1);await f.tick(500);
 assert.ok(f.frames.some(x=>x[0]==='regal:hud:identity'&&JSON.parse(x[1]).health===95));assert.equal([...f.events.keys()].some(n=>n.includes('dehydration')||n.includes('thirstDamage')),false);
 f.fire('playerDeath');f.fire('playerSpawn');await f.tick(120000);assert.equal(f.calls(),1);await f.tick(60000);assert.deepEqual(f.writes,[95,90]);f.fire('playerQuit');
 for(const [e,conf] of [[{...env,REGAL_THIRST_DAMAGE_ENABLED:'0'},config],[{...env,REGAL_THIRST_DAMAGE_NATIVE_ACCEPTED:'0'},config],[{...env,REGAL_THIRST_DAMAGE_TEST_CHARACTER:'2'},config],[env,{...config,port:22005}]]){
  const disabled=boot(e,conf);await disabled.select();await disabled.tick();await disabled.tick(500);await disabled.tick(60000);assert.equal(disabled.calls(),0);assert.deepEqual(disabled.writes,[]);disabled.fire('playerQuit');
 }
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_THIRST_DAMAGE_ENABLED,false);
});

test('native zero is the lower bound and no damage occurs when already dead',async()=>{
 const f=fixture();f.health(3);await f.tracker.pulse();f.advance(60000);await f.tracker.pulse();assert.deepEqual(f.writes,[0]);
 f.advance(120000);await f.tracker.pulse();assert.deepEqual(f.writes,[0]);assert.equal(f.calls(),1);
});
