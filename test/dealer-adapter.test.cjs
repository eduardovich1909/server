'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
const {preparePurchase}=require('../packages/rp/vehicles/purchase');
const {readCash,applyCash}=require('../packages/rp/economy/cash');
const point=(x=0)=>({x,y:2,z:3,dimension:0});
const locations=[{id:'premium',point:point(),models:['blista']}];
const config={bind:'127.0.0.1',announce:false,port:22005};
const env={REGAL_DEALER_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal_test',REGAL_DEALER_LOCATIONS:JSON.stringify(locations)};
const load=()=>require('../packages/rp/vehicles/dealer-adapter');
const ns='regal:dealer:';
test('closed dealer adapter requires separate DB, auth and explicit separated points; no incomplete profile',()=>{
 const {options,install}=load();assert.deepEqual(options(env,config),locations);
 assert.equal(options({...env,REGAL_COURIER_ENABLED:'1'},config).length,1);
 const garage={kiosk:point(40),slot:point(60),dimension:0,heading:90};
 assert.ok(options({...env,REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify(garage)},config));
 assert.equal(options({...env,REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify({...garage,slot:point(9)})},config),null);
 const route={id:'trial',pickup:point(7),dropoff:point(50),reward:'50',minSeconds:10,maxSeconds:100};
 assert.equal(options({...env,REGAL_COURIER_ENABLED:'1',REGAL_COURIER_ROUTE:JSON.stringify(route)},config),null);
 for(const e of [{REGAL_DEALER_ENABLED:'0'},{REGAL_AUTH_ENABLED:'0'},{REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal'},{REGAL_QA_DATABASE_URL:'anything'},{REGAL_QA_DIAGNOSTICS_ENABLED:'1'},{REGAL_DEALER_LOCATIONS:undefined},{REGAL_DEALER_LOCATIONS:'[]'},{REGAL_DEALER_LOCATIONS:JSON.stringify([{...locations[0],point:{...require('../packages/rp/characters/spawns').position('airport'),dimension:0}}])},{REGAL_GARAGE_ENABLED:'1'},{REGAL_DELIVERY_OFFICE_ENABLED:'1'},{REGAL_CONSTRUCTION_ENABLED:'1'},{REGAL_DRIVING_SCHOOL_ENABLED:'1'}])assert.equal(options({...env,...e},config),null,JSON.stringify(e));
 assert.equal(options(env,{...config,announce:true}),null);
 assert.equal(options(env,{...config,bind:'0.0.0.0'}),null);
 assert.equal(install({events:{add(){throw Error('disabled must not register');}}},{env:{...env,REGAL_DEALER_ENABLED:'0'},config}),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DEALER_ENABLED,false);
});
async function fixture(t,patch={}){
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};await preparePurchase(c);const store=new Store(c);
 const a=(await store.create('alice','a','Анна','Север')).id,b=(await store.create('bob','b','Игорь','Савинов')).id;
 await applyCash(c,{owner:'alice',characterId:a,operationKey:'credit:alice',source:'fixture:credit',delta:'1000'});
 await c.query("INSERT INTO regal_vehicle_offers VALUES('blista',100)");
 const handlers=new Map(),mp={events:{add:(name,fn)=>{assert.ok(!handlers.has(name));handlers.set(name,fn);}}};let now=1000,ctx={owner:'alice',characterId:a},conn=c,access=0;
 function player(){return {health:100,dimension:0,position:point(),calls:[],call(name,args){this.calls.push([name,...args]);}};}
 const p=player(),q=player(),duplicate=player();const getContext=k=>k===p?ctx:k===q?{owner:'bob',characterId:b}:k===duplicate?{owner:'alice',characterId:a}:null;
 const adapter=load().install(mp,{env:{...env,...patch},config,getStore:async()=>{access++;return {connection:conn};},getContext,now:()=>now});
 const emit=(action,p,...args)=>handlers.get(action.startsWith('player')?action:ns+action)?.(p,...args);
 const last=p=>{const [event,key,body]=p.calls.at(-1);assert.equal(event,ns+'result');return {key,...JSON.parse(body)};};
 return {c,a,b,p,q,duplicate,emit,last,adapter,advance:ms=>{now+=ms;},setContext:v=>{ctx=v;},setConnection:v=>{conn=v;},access:()=>access};
}
test('events validate request shape, selected character, one bounded operation and exact receipt',async t=>{
 const f=await fixture(t);await f.emit('open',{},'r1','premium');await f.emit('open',f.p,'r1','premium',1);await f.emit('open',f.p,'bad key','premium');assert.equal(f.access(),0);
 await f.emit('open',f.p,'r1','premium');const v=f.last(f.p);assert.equal(v.key,'r1');assert.equal(v.code,'offers');
 await f.emit('buy',f.p,'b1',v.sessionId,v.offers[0].quoteId);assert.equal(f.p.calls.length,1); // shared cooldown
 f.advance(1000);await f.emit('buy',f.p,'b1',v.sessionId,v.offers[0].quoteId);assert.equal(f.last(f.p).code,'purchased');assert.equal(await readCash(f.c,'alice',f.a),'900');
 f.advance(1000);await f.emit('settle',f.q,'s1',v.offers[0].quoteId);assert.equal(f.last(f.q).code,'unknown');
 f.emit('close',f.p,'r1');f.p.position=point(500);await f.emit('settle',f.p,'s2',v.offers[0].quoteId);assert.equal(f.last(f.p).code,'settled');
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
test('close invalidates a paused open; stale close cannot invalidate a newer session',async t=>{
 const f=await fixture(t);let release,entered;const gate=new Promise(r=>{release=r;}),began=new Promise(r=>{entered=r;});let pause=true;
 f.setConnection({query:async(sql,...args)=>{if(pause&&sql.startsWith('SELECT')){pause=false;entered();await gate;}return f.c.query(sql,...args);},tx:f.c.tx});
 const pending=f.emit('open',f.p,'r1','premium');await began;
 f.emit('close',f.p,'r1');f.advance(1000);await f.emit('open',f.duplicate,'r2','premium');assert.equal(f.duplicate.calls.length,0);release();await pending;assert.equal(f.p.calls.length,0);
 await f.emit('open',f.p,'r2','premium');const v=f.last(f.p);f.emit('close',f.p,'r1');f.advance(1000);await f.emit('buy',f.p,'b2',v.sessionId,v.offers[0].quoteId);assert.equal(f.last(f.p).code,'purchased');
});
test('quit or changed selected identity suppresses late response and cancels guarded write',async t=>{
 const f=await fixture(t);let stop=false;
 f.setConnection({query:f.c.query,tx:fn=>f.c.tx(transaction=>fn({query:async(sql,args)=>{const r=await transaction.query(sql,args);if(stop&&sql.startsWith('INSERT INTO regal_vehicle_purchases'))f.emit('playerQuit',f.p);return r;}}))});
 await f.emit('open',f.p,'r1','premium');const v=f.last(f.p);f.advance(1000);stop=true;await f.emit('buy',f.p,'b1',v.sessionId,v.offers[0].quoteId);
 assert.equal(f.p.calls.length,1);assert.equal(await readCash(f.c,'alice',f.a),'1000');f.advance(1000);await f.emit('open',f.p,'r2','premium');assert.equal(f.p.calls.length,1);
});

test('lost purchase response cannot create another offer before explicit close; exact settlement read survives reconnect',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const v=f.last(f.p),quote=v.offers[0].quoteId;f.advance(1000);
 const call=f.p.call;f.p.call=()=>{throw Error('response lost');};await f.emit('buy',f.p,'b1',v.sessionId,quote);f.p.call=call;
 assert.equal(await readCash(f.c,'alice',f.a),'900');f.advance(1000);await f.emit('open',f.p,'r2','premium');assert.equal(f.p.calls.length,1);
 f.emit('playerQuit',f.p);f.duplicate.position=point(500);await f.emit('settle',f.duplicate,'s1',quote);assert.equal(f.last(f.duplicate).code,'settled');
 assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
test('selected identity changes mid-read; no old snapshot or old quote becomes available',async t=>{
 const f=await fixture(t);let release,entered;const gate=new Promise(r=>{release=r;}),began=new Promise(r=>{entered=r;});let pause=true;
 f.setConnection({query:async(sql,...args)=>{if(pause&&sql.startsWith('SELECT')){pause=false;entered();await gate;}return f.c.query(sql,...args);},tx:f.c.tx});
 const pending=f.emit('open',f.p,'r1','premium');await began;f.setContext({owner:'bob',characterId:f.b});release();await pending;assert.equal(f.p.calls.length,0);
 await f.emit('open',f.p,'r2','premium');assert.equal(f.last(f.p).code,'offers');assert.equal(f.last(f.p).balance,'0');
});
test('closed actual server and native client bridges reconcile committed purchase after lost native response',async t=>{
 const f=await fixture(t),handlers=new Map(),calls=[],tasks=[];let time=1000,focus=false,lose=false;
 const mp={players:{local:{...f.p,getHealth(){return this.health;},isDead(){return this.health<=0;},isTypingInTextChat:false}},events:{add:(n,fn)=>handlers.set(n,fn),callRemote:(event,...args)=>{calls.push([event,...args]);tasks.push(Promise.resolve(f.emit(event.slice(ns.length),f.p,...args)));}},gui:{cursor:{get visible(){return focus;}}},game:{ui:{isPauseMenuActive:()=>false}}};
 const native=require('../client_packages/regal/dealer-client')(mp,{now:()=>time,isMenuOpen:()=>focus,ownsFocus:()=>focus});
 f.p.call=(event,args)=>{if(lose&&event===ns+'result'){lose=false;return;}handlers.get(event)?.(...args);};
 const flush=async()=>{while(tasks.length)await Promise.all(tasks.splice(0));};
 const advance=ms=>{time+=ms;f.advance(ms);native.sample();};
 handlers.get('regal:characters:state')(JSON.stringify({status:'selected',characterId:f.a}));f.adapter.announce(f.p);assert.equal(native.interact('premium'),true);await flush();assert.equal(native.sample().kind,'offers');focus=true;advance(1150);lose=true;assert.equal(native.choose('blista'),true);await flush();assert.equal(await readCash(f.c,'alice',f.a),'900');
 advance(8100);await flush();assert.equal(native.sample().kind,'purchased');assert.equal(native.sample().receipt.balanceAfter,'900');assert.equal(calls.filter(r=>r[0]===ns+'buy').length,1);assert.equal(calls.filter(r=>r[0]===ns+'settle').length,1);assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
test('closed events discover previous receipt without token and explicitly acknowledge only selected owner',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const v=f.last(f.p),q=v.offers[0].quoteId;f.advance(1000);await f.emit('buy',f.p,'b1',v.sessionId,q);assert.equal(f.last(f.p).code,'purchased');f.emit('playerQuit',f.p);f.duplicate.position=point(500);
 const count=f.access();await f.emit('recover',f.duplicate,'r2',q);await f.emit('ack',f.duplicate,'a1','bad');assert.equal(f.access(),count);
 await f.emit('recover',f.q,'r3');assert.equal(f.last(f.q).code,'none');f.advance(1000);await f.emit('ack',f.q,'a2',q);assert.equal(f.last(f.q).code,'denied');
 await f.emit('recover',f.duplicate,'r4');const found=f.last(f.duplicate);assert.equal(found.code,'pendingReceipt');assert.equal(found.quoteId,q);assert.equal(found.receipt.balanceAfter,'900');f.advance(1000);await f.emit('ack',f.duplicate,'a3',q);assert.equal(f.last(f.duplicate).code,'acknowledged');f.advance(1000);await f.emit('recover',f.duplicate,'r5');assert.equal(f.last(f.duplicate).code,'none');assert.equal(await readCash(f.c,'alice',f.a),'900');
});
test('fresh native process discovers committed purchase, lost ack is read-only and new offer waits for explicit action',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const offer=f.last(f.p),quote=offer.offers[0].quoteId;f.advance(1150);f.p.call=()=>{throw Error('lost purchase response');};
 await f.emit('buy',f.p,'b1',offer.sessionId,quote);assert.equal(await readCash(f.c,'alice',f.a),'900');f.emit('playerQuit',f.p);f.advance(1150);
 const handlers=new Map(),calls=[],tasks=[];let time=100000,focus=false,lose=false;
 const mp={players:{local:{...f.duplicate,getHealth(){return this.health;},isDead(){return this.health<=0;},isTypingInTextChat:false}},events:{add:(n,fn)=>handlers.set(n,fn),callRemote:(event,...args)=>{calls.push([event,...args]);tasks.push(Promise.resolve(f.emit(event.slice(ns.length),f.duplicate,...args)));}},gui:{cursor:{get visible(){return focus;}}},game:{ui:{isPauseMenuActive:()=>false}}};
 const native=require('../client_packages/regal/dealer-client')(mp,{now:()=>time,isMenuOpen:()=>focus,ownsFocus:()=>focus});
 f.duplicate.call=(event,args)=>{if(lose&&event===ns+'result'){lose=false;return;}handlers.get(event)?.(...args);};
 const flush=async()=>{while(tasks.length)await Promise.all(tasks.splice(0));};
 const advance=ms=>{time+=ms;f.advance(ms);native.sample();};
 handlers.get('regal:characters:state')(JSON.stringify({status:'selected',characterId:f.a}));f.adapter.announce(f.duplicate);
 assert.equal(native.interact('premium'),true);await flush();assert.equal(native.sample().kind,'recovering');advance(1150);await flush();assert.equal(native.sample().kind,'purchased');assert.equal(native.sample().receipt.balanceAfter,'900');
 assert.equal(native.sample().receipt.quoteId,undefined);assert.equal(native.interact(),false);assert.equal(native.acknowledge(),false);focus=true;advance(1150);
 lose=true;assert.equal(native.acknowledge(),true);await flush();assert.equal(native.sample().kind,'acknowledging');
 native.close();focus=false;advance(8100);await flush();assert.equal(native.sample().kind,'idle');
 assert.equal(calls.filter(r=>r[0]===ns+'buy').length,0);assert.equal(calls.filter(r=>r[0]===ns+'ack').length,1);assert.equal(calls.filter(r=>r[0]===ns+'recover').length,2);assert.equal(calls.filter(r=>r[0]===ns+'open').length,1);
 advance(1150);assert.equal(native.interact('premium'),true);await flush();assert.equal(native.sample().kind,'offers');assert.equal(native.sample().balance,'900');
 assert.equal(await readCash(f.c,'alice',f.a),'900');assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
test('closed showroom owner and CEF presenter recover lost committed buy and ack via actual adapter/PGlite',async t=>{
 const f=await fixture(t),handlers=new Map(),calls=[],tasks=[],menus=new Set(),browsers=[];let time=100000,lose=false,seq=0;
 const UI='regal:dealerUI:',fire=(n,...args)=>{for(const fn of handlers.get(n)||[])fn(...args);};
 const cursor={visible:false,show(a,b){this.visible=a&&b;}};
 const mp={players:{local:{...f.p,getHealth(){return this.health;},isDead(){return this.health<=0;},isTypingInTextChat:false}},events:{add:(n,fn)=>handlers.set(n,[...(handlers.get(n)||[]),fn]),callRemote:(event,...args)=>{calls.push([event,...args]);tasks.push(Promise.resolve(f.emit(event.slice(ns.length),f.p,...args)));}},gui:{cursor},game:{ui:{isPauseMenuActive:()=>false}},browsers:{new(){
  let gen;const view=require('../client_packages/regal/dealer/view').createDealerView({now:()=>time,emit:(name,...args)=>fire(UI+name,gen,...args)});
  const b={view,destroy(){this.destroyed=true;},call(name,g,raw){if(name===UI+'bind'){gen=g;fire(UI+'ready',g);}else if(name===UI+'state')view.update(raw);else if(name===UI+'rejected')view.rejected(raw);}};browsers.push(b);return b;
 }}};
 const native=require('../client_packages/regal/dealer-ui-client')(mp,{now:()=>time,focusMenu:(n,o)=>o?menus.add(n):menus.delete(n),isMenuOpen:()=>menus.size>0,ownsFocus:()=>menus.size===1&&menus.has('dealer'),nextGeneration:()=>String(++seq).padStart(32,'0')});
 f.p.call=(event,args)=>{if(lose&&event===ns+'result'){lose=false;return;}fire(event,...args);};
 const flush=async()=>{while(tasks.length)await Promise.all(tasks.splice(0));};
 const advance=ms=>{time+=ms;f.advance(ms);native.sample();};
 fire('regal:characters:state',JSON.stringify({status:'selected',characterId:f.a}));f.adapter.announce(f.p);assert.equal(native.interact('premium'),true);let browser=browsers[0];fire('browserDomReady',browser);await flush();advance(1150);assert.equal(browser.view.sample().kind,'offer');lose=true;browser.view.begin();browser.view.confirm();await flush();assert.equal(await readCash(f.c,'alice',f.a),'900');
 browser.view.close();await flush();advance(8100);await flush();advance(1150);assert.equal(browsers.length,1);assert.equal(native.interact('premium'),true);browser=browsers[1];fire('browserDomReady',browser);assert.equal(browser.view.sample().kind,'purchased');assert.equal(browser.view.sample().receipt.balanceAfter,'900');
 lose=true;browser.view.acknowledge();await flush();browser.view.close();advance(8100);await flush();advance(1150);assert.equal(native.sample().kind,'idle');assert.equal(browsers.length,2);
 for(const [action,n] of [['buy',1],['settle',1],['ack',1],['recover',1],['open',1]])assert.equal(calls.filter(r=>r[0]===ns+action).length,n);
 assert.equal(await readCash(f.c,'alice',f.a),'900');assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});
test('optional configured scene is disclosed only with a nonempty authenticated offer, not points or recovery',async t=>{
 const scene={id:'premium',preview:{...point(10),heading:90},camera:{x:10,y:10,z:6,dimension:0,fov:40},target:{...point(10),z:4}};
 const f=await fixture(t,{REGAL_DEALER_SCENES:JSON.stringify([scene])});
 f.adapter.announce(f.p);assert.deepEqual(JSON.parse(f.p.calls.at(-1)[1]),[{id:'premium',point:point()}]);
 await f.emit('open',{},'x','premium');assert.equal(f.access(),0);
 await f.emit('open',f.p,'r1','premium');const offer=f.last(f.p);assert.deepEqual(offer.scene,scene);assert.equal(offer.offers.length,1);
 f.emit('close',f.p,'r1');f.advance(1150);await f.emit('recover',f.p,'r2');assert.equal(f.last(f.p).scene,undefined);
 await f.c.query('DELETE FROM regal_vehicle_offers');f.advance(1150);await f.emit('open',f.p,'r3','premium');assert.equal(f.last(f.p).offers.length,0);assert.equal(f.last(f.p).scene,undefined);
});

// A real native lifecycle event may be observed while the JS callback is
// awaiting PostgreSQL, then the same player is alive/at the same position again.
test('death and respawn retire the exact showroom offer even at the same point',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const old=f.last(f.p);f.advance(1000);
 f.emit('playerDeath',f.p);f.emit('playerSpawn',f.p);
 await f.emit('buy',f.p,'b1',old.sessionId,old.offers[0].quoteId);
 assert.equal(await readCash(f.c,'alice',f.a),'1000');assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,0);
 f.advance(1000);await f.emit('open',f.p,'r2','premium');const fresh=f.last(f.p);assert.equal(fresh.code,'offers');assert.notEqual(fresh.sessionId,old.sessionId);
 f.advance(1000);await f.emit('buy',f.p,'b2',fresh.sessionId,fresh.offers[0].quoteId);assert.equal(f.last(f.p).code,'purchased');assert.equal(await readCash(f.c,'alice',f.a),'900');
});
test('native entry/exit revokes a purchase during debit even if exact native position returns',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const old=f.last(f.p);f.advance(1000);
 let observed=false;
 // The session initializes a cached DB connection during open; use its actual
 // transaction object by replacing the wrapper's tx after opening.
 const original=f.c.tx;f.c.tx=fn=>original(tx=>fn({query:async(sql,...args)=>{const r=await tx.query(sql,...args);if(!observed&&sql.startsWith('INSERT INTO regal_cash_ledger')){observed=true;f.emit('playerEnterVehicle',f.p);f.emit('playerExitVehicle',f.p);}return r;}}));
 await f.emit('buy',f.p,'b1',old.sessionId,old.offers[0].quoteId);assert.equal(observed,true);f.c.tx=original;
 assert.equal(await readCash(f.c,'alice',f.a),'1000');assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,0);
 f.advance(1000);await f.emit('open',f.p,'r2','premium');assert.equal(f.last(f.p).code,'offers');
});
test('death and native seat transition block a new open until completed, even with live-looking getters',async t=>{
 const f=await fixture(t);f.emit('playerDeath',f.p);await f.emit('open',f.p,'r1','premium');assert.equal(f.access(),0);
 f.emit('playerSpawn',f.p);f.emit('playerStartEnterVehicle',f.p);f.advance(1000);await f.emit('open',f.p,'r2','premium');assert.equal(f.access(),0);
 f.emit('playerEnterVehicle',f.p);f.emit('playerExitVehicle',f.p);f.advance(1000);await f.emit('open',f.p,'r3','premium');assert.equal(f.last(f.p).code,'offers');
});
test('native death during receipt acknowledgement does not consume the unacknowledged receipt',async t=>{
 const f=await fixture(t);await f.emit('open',f.p,'r1','premium');const old=f.last(f.p),quote=old.offers[0].quoteId;f.advance(1000);await f.emit('buy',f.p,'b1',old.sessionId,quote);f.advance(1000);
 const original=f.c.tx;let observed=false;f.c.tx=fn=>original(tx=>fn({query:async(sql,...args)=>{const r=await tx.query(sql,...args);if(!observed&&sql.startsWith('UPDATE regal_vehicle_purchases SET dealer_acknowledged_at')){observed=true;f.emit('playerDeath',f.p);f.emit('playerSpawn',f.p);}return r;}}));
 await f.emit('ack',f.p,'a1',quote);f.c.tx=original;assert.equal(observed,true);
 assert.equal((await f.c.query('SELECT dealer_acknowledged_at AS ack FROM regal_vehicle_purchases')).rows[0].ack,null);
 f.advance(1000);await f.emit('recover',f.p,'r2');assert.equal(f.last(f.p).code,'pendingReceipt');f.advance(1000);await f.emit('ack',f.p,'a2',quote);assert.equal(f.last(f.p).code,'acknowledged');assert.equal(await readCash(f.c,'alice',f.a),'900');
});

// Exercise the actual database.js transaction adapter over disposable PGlite.
// A pg driver double revokes the native context when the adapter retrieves
// its COMMIT callable, after the last SQL promise and the business callback
// have returned, but before submitting COMMIT. No GTA or live DB is involved.
async function commitBoundaryConnection(f){
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const root=path.join(__dirname,'../packages/rp/characters'),mod={exports:{}};
 const queries=[],released=[];let hook=null,armed=false,crossings=0;
 const client={get query(){
  if(armed){armed=false;const revoke=hook.revoke;hook=null;crossings++;revoke();}
  return async(sql,...args)=>{
   queries.push(sql);const out=await f.c.query(sql,...args);
   if(hook&&sql.startsWith(hook.sql))armed=true;
   return out;
  };
 },release:discard=>released.push(discard)};
 class Pool{on(){}async connect(){return client;}query(...args){return f.c.query(...args);}}
 vm.runInNewContext(fs.readFileSync(path.join(root,'database.js'),'utf8'),{module:mod,exports:mod.exports,require:k=>k==='pg'?{Pool}:k==='./store'?{Store,migrate:async()=>{}}:k==='./domain'?require(path.join(root,'domain')):require(k),console:{error(){}}});
 const adapter=mod.exports.connect(env.REGAL_TEST_DATABASE_URL,config);
 f.setConnection((await adapter.store()).connection);
 return {queries,released,arm(sql,revoke){assert.equal(hook,null);hook={sql,revoke};},crossings:()=>crossings};
}
async function purchaseRows(f,quote){
 const key='purchase:dealer:'+quote;
 const count=async(sql)=>(await f.c.query(sql,[key])).rows[0].n;
 return {receipts:await count('SELECT count(*)::int AS n FROM regal_vehicle_purchases WHERE order_key=$1'),owned:await count('SELECT count(*)::int AS n FROM regal_owned_vehicles WHERE acquisition_key=$1'),ledger:await count('SELECT count(*)::int AS n FROM regal_cash_ledger WHERE operation_key=$1')};
}
test('native death/respawn after purchase callback but before actual COMMIT rolls back all three rows and cash',async t=>{
 const f=await fixture(t),db=await commitBoundaryConnection(f);
 await f.emit('open',f.p,'r1','premium');const old=f.last(f.p),quote=old.offers[0].quoteId;f.advance(1000);
 db.arm('INSERT INTO regal_vehicle_purchases',()=>{f.emit('playerDeath',f.p);f.emit('playerSpawn',f.p);});
 await f.emit('buy',f.p,'b1',old.sessionId,quote);
 assert.equal(db.crossings(),1);assert.equal(await readCash(f.c,'alice',f.a),'1000');assert.deepEqual(await purchaseRows(f,quote),{receipts:0,owned:0,ledger:0});
 assert.equal(db.queries.at(-1),'ROLLBACK');assert.equal(db.released.at(-1),false);assert.equal(f.last(f.p).key,'r1');
 f.advance(1000);await f.emit('open',f.p,'r2','premium');const fresh=f.last(f.p);assert.equal(fresh.code,'offers');assert.notEqual(fresh.sessionId,old.sessionId);
 f.advance(1000);await f.emit('buy',f.p,'b2',fresh.sessionId,fresh.offers[0].quoteId);assert.equal(f.last(f.p).code,'purchased');assert.equal(await readCash(f.c,'alice',f.a),'900');
 assert.deepEqual(await purchaseRows(f,fresh.offers[0].quoteId),{receipts:1,owned:1,ledger:1});assert.equal(db.queries.at(-1),'COMMIT');
});
test('selected owner changes after ACK callback but before actual COMMIT, preserving recoverable paid receipt',async t=>{
 const f=await fixture(t),db=await commitBoundaryConnection(f);
 await f.emit('open',f.p,'r1','premium');const offer=f.last(f.p),quote=offer.offers[0].quoteId;f.advance(1000);await f.emit('buy',f.p,'b1',offer.sessionId,quote);assert.equal(f.last(f.p).code,'purchased');
 f.advance(1000);db.arm('UPDATE regal_vehicle_purchases SET dealer_acknowledged_at',()=>f.setContext({owner:'bob',characterId:f.b}));
 await f.emit('ack',f.p,'a1',quote);assert.equal(db.crossings(),1);
 assert.equal((await f.c.query('SELECT dealer_acknowledged_at AS ack FROM regal_vehicle_purchases')).rows[0].ack,null);
 assert.equal(db.queries.at(-1),'ROLLBACK');assert.equal(db.released.at(-1),false);assert.equal(f.last(f.p).key,'b1');
 f.setContext({owner:'alice',characterId:f.a});f.advance(1000);await f.emit('recover',f.p,'r2');assert.equal(f.last(f.p).code,'pendingReceipt');
 f.advance(1000);await f.emit('ack',f.p,'a2',quote);assert.equal(f.last(f.p).code,'acknowledged');assert.equal(db.queries.at(-1),'COMMIT');assert.equal(await readCash(f.c,'alice',f.a),'900');assert.deepEqual(await purchaseRows(f,quote),{receipts:1,owned:1,ledger:1});
});
