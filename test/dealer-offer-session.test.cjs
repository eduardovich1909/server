'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{Store}=require('../packages/rp/characters/store');
const {preparePurchase}=require('../packages/rp/vehicles/purchase');
const {readCash,applyCash}=require('../packages/rp/economy/cash');
const {listOwned}=require('../packages/rp/vehicles/ownership');
const point=(x=0)=>({x,y:2,z:3,dimension:0});
const locations=[{id:'premium',point:point(),models:['blista','futo']},{id:'albany',point:point(40),models:['sultan']}];
const load=()=>require('../packages/rp/vehicles/dealer-session');
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};await preparePurchase(c);const store=new Store(c);
 const a=(await store.create('alice','a','Анна','Север')).id,b=(await store.create('bob','b','Игорь','Савинов')).id;
 for(const [owner,id] of [['alice',a],['bob',b]])await applyCash(c,{owner,characterId:id,operationKey:'credit:'+owner,source:'fixture:credit',delta:'1000'});
 await c.query("INSERT INTO regal_vehicle_offers(model_key,price) VALUES('blista',100),('sultan',200)");
 const player={health:100,dimension:0,position:point()},other={health:100,dimension:0,position:point()},duplicate={health:100,dimension:0,position:point()};let now=1000,ctx={owner:'alice',characterId:a};
 const getContext=p=>p===player?ctx:p===other?{owner:'bob',characterId:b}:p===duplicate?{owner:'alice',characterId:a}:null;
 const make=(connection=c)=>load().createDealerSession({locations,getStore:async()=>({connection}),getContext,now:()=>now});
 return {c,a,b,player,other,duplicate,make,advance:ms=>{now+=ms;},setContext:v=>{ctx=v;}};
}
test('closed dealer topology requires explicit native points and bounded unique model sets',()=>{
 const {normalizeLocations}=load();const normalized=normalizeLocations(locations);assert.equal(normalized.length,2);assert.ok(Object.isFrozen(normalized[0].point));
 for(const l of [null,[],[{id:'premium',point:point(),models:[]}],[{...locations[0],point:{...point(),dimension:1}}],[{...locations[0],point:{...point(),z:Infinity}}],[{...locations[0],models:['blista','blista']}],[{...locations[0],models:Array(1)}],[{...locations[0],models:['bad model']}],[locations[0],{...locations[1],point:point(7)}],[locations[0],{...locations[1],id:'premium'}]])assert.equal(normalizeLocations(l),null);
});
test('dealer displays only actual priced models at the selected native point and issues no default offers',async t=>{
 const f=await fixture(t),s=f.make();assert.equal((await s.open(f.player,'albany')).code,'position');assert.equal((await s.open(f.player,'unknown')).code,'invalid');
 const v=await s.open(f.player,'premium');assert.equal(v.code,'offers');assert.equal(v.dealerId,'premium');assert.match(v.sessionId,/^[0-9a-f]{32}$/);assert.deepEqual(v.offers.map(({quoteId,...offer})=>offer),[{model:'blista',label:'Blista',price:'100'}]);assert.match(v.offers[0].quoteId,/^[0-9a-f]{32}$/);assert.equal(v.balance,'1000');
 f.advance(1200);f.player.position=point(40);const second=await s.open(f.player,'albany');assert.deepEqual(second.offers.map(o=>o.model),['sultan']);
 await f.c.query('DELETE FROM regal_vehicle_offers');f.advance(1200);assert.deepEqual((await s.open(f.player,'albany')).offers,[]);assert.equal(await readCash(f.c,'alice',f.a),'1000');
});
test('one frozen quote binds owner/character/location/model/price and an exact repeat never purchases twice',async t=>{
 const f=await fixture(t),s=f.make(),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId;
 assert.equal((await s.buy(f.other,v.sessionId,q)).code,'denied');assert.equal((await s.buy(f.player,v.sessionId,'a'.repeat(32))).code,'denied');
 assert.equal((await s.buy(f.player,v.sessionId,q,'1')).code,'invalid');
 const done=await s.buy(f.player,v.sessionId,q);assert.equal(done.code,'purchased');assert.equal(done.receipt.price,'100');assert.equal(done.receipt.balanceAfter,'900');
 await f.c.query("UPDATE regal_vehicle_offers SET price=130 WHERE model_key='blista'");
 assert.deepEqual(await s.buy(f.player,v.sessionId,q),{code:'replayed',receipt:done.receipt});assert.equal(await readCash(f.c,'alice',f.a),'900');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,1);assert.equal(await readCash(f.c,'bob',f.b),'1000');
 s.close(f.player);f.player.position=point(500);assert.deepEqual(await s.settle(f.player,q),{code:'settled',receipt:done.receipt});assert.equal((await s.settle(f.other,q)).code,'unknown');
});
test('stale prices, expiry, changed identity and departure fail closed without debit',async t=>{
 const f=await fixture(t),s=f.make();let v=await s.open(f.player,'premium');await f.c.query("UPDATE regal_vehicle_offers SET price=130 WHERE model_key='blista'");
 assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'priceChanged');
 f.advance(1200);v=await s.open(f.player,'premium');f.advance(31000);assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'denied');
 v=await s.open(f.player,'premium');f.player.position=point(50);assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'denied');
 f.advance(1200);f.player.position=point();v=await s.open(f.player,'premium');f.setContext({owner:'alice',characterId:f.b});assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'denied');
 assert.equal(await readCash(f.c,'alice',f.a),'1000');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,0);
});
test('unknown committed acknowledgement is reconciled by SELECT only, not a second transaction',async t=>{
 const f=await fixture(t);let lose=false,txs=0;
 const wrapped={query:(...a)=>f.c.query(...a),tx:async fn=>{txs++;const result=await f.c.tx(fn);if(lose){lose=false;throw Error('ack lost after commit');}return result;}};
 const s=f.make(wrapped),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId;lose=true;
 assert.equal((await s.buy(f.player,v.sessionId,q)).code,'unknown');assert.equal(await readCash(f.c,'alice',f.a),'900');const before=txs;
 const replay=await s.buy(f.player,v.sessionId,q);assert.equal(replay.code,'replayed');assert.equal(replay.receipt.price,'100');assert.equal(txs,before);
 assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,1);assert.equal((await f.c.query('SELECT count(*)::int AS n FROM regal_vehicle_purchases')).rows[0].n,1);
});

test('one in-flight quote excludes another offer and another native entity of the same selected character',async t=>{
 const f=await fixture(t);await f.c.query("INSERT INTO regal_vehicle_offers VALUES('futo',125)");let pause=false,release,entered;
 const gate=new Promise(r=>{release=r;}),began=new Promise(r=>{entered=r;});
 const wrapped={query:(...args)=>f.c.query(...args),tx:async fn=>{if(pause){entered();await gate;}return f.c.tx(fn);}};
 const s=f.make(wrapped),v=await s.open(f.player,'premium');pause=true;
 const task=s.buy(f.player,v.sessionId,v.offers[0].quoteId);await began;
 try{assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'busy');assert.equal((await s.buy(f.player,v.sessionId,v.offers[1].quoteId)).code,'denied');assert.equal((await s.open(f.duplicate,'premium')).code,'busy');}finally{release();}
 assert.equal((await task).code,'purchased');assert.equal(await readCash(f.c,'alice',f.a),'900');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,1);
});
test('closing the native offer while writing the receipt rolls back the guarded purchase',async t=>{
 const f=await fixture(t);let s,close=false;
 const wrapped={query:(...args)=>f.c.query(...args),tx:fn=>f.c.tx(transaction=>fn({query:async(sql,args)=>{const r=await transaction.query(sql,args);if(close&&sql.startsWith('INSERT INTO regal_vehicle_purchases'))s.close(f.player);return r;}}))};
 s=f.make(wrapped);const v=await s.open(f.player,'premium');close=true;
 assert.equal((await s.buy(f.player,v.sessionId,v.offers[0].quoteId)).code,'unknown');assert.equal(await readCash(f.c,'alice',f.a),'1000');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,0);assert.equal((await s.settle(f.player,v.offers[0].quoteId)).code,'unknown');
});
test('settlement on a fresh process is owner-scoped SELECT only and never prepares schema',async t=>{
 const f=await fixture(t),s=f.make(),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId,paid=await s.buy(f.player,v.sessionId,q);
 const readonly={query:(sql,...args)=>{assert.match(sql,/^SELECT /);return f.c.query(sql,...args);},tx:()=>{throw Error('must not begin a transaction');}};
 const fresh=f.make(readonly);assert.deepEqual(await fresh.settle(f.player,q),{code:'settled',receipt:paid.receipt});assert.equal((await fresh.settle(f.other,q)).code,'unknown');
 f.setContext({owner:'alice',characterId:f.b});assert.equal((await fresh.settle(f.player,q)).code,'unknown');
});
test('unknown outcome with no receipt never silently issues a second purchase or new offer',async t=>{
 const f=await fixture(t);let fail=false,writes=0;
 const wrapped={query:(...args)=>f.c.query(...args),tx:async fn=>{if(fail){writes++;throw Error('no acknowledgement');}return f.c.tx(fn);}};
 const s=f.make(wrapped),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId;fail=true;
 assert.equal((await s.buy(f.player,v.sessionId,q)).code,'unknown');assert.equal((await s.buy(f.player,v.sessionId,q)).code,'unknown');f.advance(1200);assert.equal((await s.open(f.player,'premium')).code,'unknown');assert.equal(writes,1);assert.equal(await readCash(f.c,'alice',f.a),'1000');
});
test('lost client token recovers the unacknowledged committed receipt on a fresh process, SELECT-only',async t=>{
 const f=await fixture(t),s=f.make(),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId,paid=await s.buy(f.player,v.sessionId,q);assert.equal(paid.code,'purchased');
 const readonly={query:(sql,...args)=>{assert.match(sql,/^SELECT /);return f.c.query(sql,...args);},tx:()=>{throw Error('recovery cannot write');}};
 const fresh=f.make(readonly);f.player.position=point(500);assert.deepEqual(await fresh.recover(f.player),{code:'pendingReceipt',quoteId:q,receipt:paid.receipt});assert.deepEqual(await fresh.recover(f.other),{code:'none'});
 assert.equal((await fresh.recover(f.player,'extra')).code,'invalid');f.setContext({owner:'alice',characterId:f.b});assert.equal((await fresh.recover(f.player)).code,'denied');
 assert.equal(await readCash(f.c,'alice',f.a),'900');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,1);
});
test('unacknowledged receipt gates new dealer debits across sessions; exact explicit acknowledgement is idempotent',async t=>{
 const f=await fixture(t),s=f.make(),other=f.make();const v=await s.open(f.player,'premium'),w=await other.open(f.duplicate,'premium');const q=v.offers[0].quoteId;
 const paid=await s.buy(f.player,v.sessionId,q);assert.equal(paid.code,'purchased');assert.equal((await other.buy(f.duplicate,w.sessionId,w.offers[0].quoteId)).code,'recoveryRequired');assert.equal(await readCash(f.c,'alice',f.a),'900');
 f.advance(1200);const fresh=f.make();assert.equal((await fresh.open(f.player,'premium')).code,'recoveryRequired');assert.equal((await fresh.ack(f.other,q)).code,'denied');assert.equal((await fresh.ack(f.player,'c'.repeat(32))).code,'denied');assert.equal((await fresh.recover(f.player)).quoteId,q);
 assert.deepEqual(await fresh.ack(f.player,q),{code:'acknowledged'});assert.deepEqual(await fresh.ack(f.player,q),{code:'acknowledged'});assert.deepEqual(await fresh.recover(f.player),{code:'none'});assert.deepEqual(await fresh.settle(f.player,q),{code:'settled',receipt:paid.receipt});
 f.advance(1200);const n=await fresh.open(f.player,'premium');assert.equal(n.code,'offers');assert.equal((await fresh.buy(f.player,n.sessionId,n.offers[0].quoteId)).code,'purchased');assert.equal(await readCash(f.c,'alice',f.a),'800');assert.equal((await listOwned(f.c,'alice',f.a)).vehicles.length,2);
});
test('acknowledgement rolls back on changed selected identity and never changes historical receipt or cash',async t=>{
 const f=await fixture(t),s=f.make(),v=await s.open(f.player,'premium'),q=v.offers[0].quoteId,paid=await s.buy(f.player,v.sessionId,q);
 const wrapped={query:f.c.query,tx:fn=>f.c.tx(transaction=>fn({query:async(sql,args)=>{const r=await transaction.query(sql,args);if(sql.startsWith('UPDATE regal_vehicle_purchases SET dealer_acknowledged_at'))f.setContext({owner:'bob',characterId:f.b});return r;}}))};
 const fresh=f.make(wrapped);assert.equal((await fresh.ack(f.player,q)).code,'unknown');f.setContext({owner:'alice',characterId:f.a});assert.deepEqual(await fresh.recover(f.player),{code:'pendingReceipt',quoteId:q,receipt:paid.receipt});assert.equal(await readCash(f.c,'alice',f.a),'900');
});
