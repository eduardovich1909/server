'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {prepareCourier}=require('../packages/rp/jobs/courier');
const {prepareShifts,startShift}=require('../packages/rp/jobs/shifts');
const {snapshot}=require('../packages/rp/inventory/move');
const {readCash}=require('../packages/rp/economy/cash');
const {professionXp,prepareParcels}=require('../packages/rp/jobs/parcels');
const {options,install}=require('../packages/rp/jobs/warehouse');
const office={x:1,y:2,z:3,dimension:0,heading:90},pickup={x:21,y:2,z:3,dimension:0},dropoff={x:121,y:2,z:3,dimension:0};
const route={id:'documents_local',type:'documents',address:'Адрес проверенного стенда',pickup,dropoff,reward:'150',xp:5,minSeconds:30,maxSeconds:900};
const config={bind:'127.0.0.1',announce:false};
const env={REGAL_DELIVERY_OFFICE_ENABLED:'1',REGAL_DELIVERY_ORDERS_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_DELIVERY_OFFICE_POINT:JSON.stringify(office),REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([route])};
test('warehouse profile requires validated private office and inventory plus explicit short walking routes',()=>{
 const o=options(env,config,office);assert.equal(o.routes.length,1);assert.deepEqual(o.pickup,pickup);
 for(const [e,c,officePoint] of [[{...env,REGAL_DELIVERY_ORDERS_ENABLED:'0'},config,office],[{...env,REGAL_INVENTORY_ENABLED:'0'},config,office],[{...env,REGAL_COURIER_ENABLED:'1'},config,office],[{...env,REGAL_DELIVERY_OFFICE_ENABLED:'0'},config,office],[env,{...config,announce:true},office],[env,config,null],[{...env,REGAL_QA_DATABASE_URL:'bad'},config,office],[{...env,REGAL_DELIVERY_WAREHOUSE_ROUTES:'[]'},config,office],[{...env,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([{...route,type:'batch'}])},config,office],[{...env,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([{...route,dropoff:{...dropoff,x:1500}}])},config,office],[{...env,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([route,{...route,id:'copy'}])},config,office],[{...env,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([{...route,pickup:office}])},config,office]])assert.equal(options(e,c,officePoint),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_ORDERS_ENABLED,false);
});
async function fixture(t,settings=options(env,config,office),getService=()=>null,native={}){
 const db=new PGlite();t.after(()=>db.close());
 const connection={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareCourier(connection);await prepareShifts(connection);const store=new Store(connection);
 const id=(await store.create('alice','create-a','Анна','Север')).id;
 const events=new Map(),out=[],animations=[];let now=0,ctx=null,stores=0,step=null;
 const p={health:100,dimension:0,position:pickup,playAnimation:(...a)=>animations.push(['start',...a]),stopAnimation:()=>animations.push(['stop']),call:(name,args)=>out.push({name,key:args[0],value:args[1]?JSON.parse(args[1]):null})};
 const activate=warehouse=>install({...native,events:{add:(n,f)=>events.set(n,f)}},{warehouse,getService,getStore:async()=>{stores++;return {connection};},getContext:a=>a===p?ctx:null,now:()=>now,pause:async ms=>{now+=ms;if(step)await step(ms);}});
 const api=activate(settings);
 const invoke=async(action,...args)=>{now+=1100;await events.get('regal:delivery:'+action)(p,...args);};
 const setContext=value=>{ctx=value;};
 const logIn=()=>setContext({owner:'alice',characterId:id});
 const begin=()=>startShift(connection,{owner:'alice',characterId:id,shiftId:'a'.repeat(32),transport:'walk'});
 return {id,p,out,api,activate,invoke,logIn,setContext,begin,connection,animations,events,onStep:fn=>{step=fn;},stores:()=>stores};
}
test('real warehouse flow: no shift no order, server offer, protected parcel, reconnect, single paid receipt',async t=>{
 const f=await fixture(t);assert.equal(f.events.has('regal:delivery:batchStart'),false);assert.equal(f.events.has('regal:delivery:batchFinish'),true);f.api.announce(f.p);await f.invoke('sync','anon');assert.equal(f.out.length,0);assert.equal(f.stores(),0);
 f.logIn();f.api.announce(f.p);assert.equal(f.out.at(-1).name,'regal:delivery:available');
 await f.invoke('sync','before');assert.equal(f.out.at(-1).value.code,'offShift');
 await f.invoke('start','fake','documents_local');assert.equal(f.out.at(-1).value.code,'offShift');
 await f.begin();await f.invoke('sync','ready');assert.deepEqual(f.out.at(-1).value,{code:'ready',pickup});
 f.p.position={x:300,y:2,z:3};await f.invoke('open','far');assert.equal(f.out.at(-1).key,'ready');
 f.p.position=pickup;await f.invoke('open','offer');const offers=f.out.at(-1).value;assert.equal(offers.code,'offers');assert.deepEqual(offers.offers,[{routeId:route.id,type:'documents',address:route.address,reward:'150',xp:5}]);
 await f.invoke('start','fake-amount',route.id,'999999');assert.equal(f.out.at(-1).key,'offer');
 await f.invoke('start','unknown','stranger');assert.equal(f.out.at(-1).value.code,'invalid');
 await f.invoke('start','start',route.id);const job=f.out.at(-1).value.job;assert.equal(job.reward,'150');assert.equal(job.xp,5);assert.deepEqual(job.destination,dropoff);assert.equal(job.address,route.address);assert.equal((await snapshot(f.connection,'alice',f.id)).items[0].parcelJobId,job.jobId);
 f.setContext(null);await f.invoke('sync','offline');assert.equal(f.out.at(-1).key,'start');f.logIn();await f.invoke('sync','resume');assert.equal(f.out.at(-1).value.code,'active');const resumed=f.out.at(-1).value.job;assert.equal(resumed.jobId,job.jobId);assert.ok(Number.isInteger(resumed.remainingSeconds)&&resumed.remainingSeconds>0&&resumed.remainingSeconds<=job.remainingSeconds);
 await f.invoke('finish','wrong-place',job.jobId);assert.equal(f.out.at(-1).value.code,'position');
 f.p.position=dropoff;await f.invoke('finish','early',job.jobId);assert.equal(f.out.at(-1).value.code,'tooSoon');
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 await f.invoke('sync','remaining');const late=f.out.at(-1).value.job;
 assert.ok(late.remainingSeconds<resumed.remainingSeconds&&late.remainingSeconds<=route.maxSeconds-40&&late.remainingSeconds>0);
 await f.invoke('finish','paid',job.jobId);
 assert.equal(f.animations.length,2);assert.equal(f.animations[0][0],'start');assert.equal(f.animations[1][0],'stop');assert.equal(f.out.at(-2).name,'regal:delivery:handoff');assert.equal(f.out.at(-2).value.jobId,job.jobId);
 const done=f.out.at(-1).value;assert.equal(done.code,'paid');assert.equal(done.receipt.reward,'150');assert.equal(done.receipt.xp,5);assert.deepEqual(done.pickup,pickup);
 await f.invoke('finish','again',job.jobId);assert.equal(f.out.at(-1).value.code,'replayed');assert.deepEqual(f.out.at(-1).value.receipt,done.receipt);assert.equal(f.animations.length,2);assert.equal(await readCash(f.connection,'alice',f.id),'150');assert.equal(await professionXp(f.connection,'alice',f.id),'5');
 assert.equal((await snapshot(f.connection,'alice',f.id)).items.length,0);
});
test('warehouse rechecks native character and distance after asynchronous storage initialization',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const connection={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareCourier(connection);const store=new Store(connection);
 const id=(await store.create('alice','create-a','Анна','Север')).id;
 await prepareParcels(connection);await startShift(connection,{owner:'alice',characterId:id,shiftId:'a'.repeat(32),transport:'walk'});
 const events=new Map(),out=[];let ctx={owner:'alice',characterId:id},release,stores=0;
 const p={health:100,dimension:0,position:pickup,call:(...a)=>out.push(a)};
 const wait=new Promise(resolve=>{release=resolve;});
 const api=install({events:{add:(n,f)=>events.set(n,f)}},{warehouse:options(env,config,office),getStore:async()=>{stores++;await wait;return {connection};},getContext:a=>a===p?ctx:null});
 api.announce(p);out.length=0;
 const result=events.get('regal:delivery:start')(p,'first',route.id);await Promise.resolve();ctx=null;p.position=dropoff;
 release();await result;assert.equal(stores,1);assert.equal(out.length,0);
 assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_courier_jobs')).rows[0].n,0);
 assert.equal((await snapshot(connection,'alice',id)).items.length,0);
});

test('handoff interrupts on movement, never pays before animation and rejects unavailable native animation',async t=>{
 const f=await fixture(t);f.logIn();await f.begin();await f.invoke('start','first',route.id);
 const job=f.out.at(-1).value.job;
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position=dropoff;
 let steps=0;
 f.onStep(async()=>{steps++;assert.equal(await readCash(f.connection,'alice',f.id),'0');assert.equal((await snapshot(f.connection,'alice',f.id)).items.length,1);if(steps===1){const before=f.out.length;await f.invoke('finish','duplicate-during-handoff',job.jobId);assert.equal(f.out.length,before);f.p.position={...dropoff,x:dropoff.x+2};}});
 await f.invoke('finish','interrupted',job.jobId);assert.equal(f.out.at(-1).value.code,'interrupted');assert.equal(f.animations.at(-1)[0],'stop');
 assert.equal(await readCash(f.connection,'alice',f.id),'0');
 f.p.position=dropoff;f.onStep(null);const play=f.p.playAnimation;delete f.p.playAnimation;
 await f.invoke('finish','missing-native',job.jobId);assert.equal(f.out.at(-1).value.code,'animationUnavailable');assert.equal(await readCash(f.connection,'alice',f.id),'0');
 f.p.playAnimation=play;f.onStep(async()=>{f.p.vehicle={};});
 await f.invoke('finish','vehicle',job.jobId);assert.equal(f.out.at(-1).value.code,'interrupted');assert.equal(await readCash(f.connection,'alice',f.id),'0');delete f.p.vehicle;
 f.onStep(async()=>{f.setContext(null);});
 await f.invoke('finish','disconnect',job.jobId);assert.equal(await readCash(f.connection,'alice',f.id),'0');assert.equal((await snapshot(f.connection,'alice',f.id)).items.length,1);
});
test('city route configuration requires explicit closed transport opt-in, a local route and bounded non-food distances',()=>{
 const city={...route,id:'parcel_city',type:'parcel',dropoff:{...dropoff,x:1500},reward:'350'};
 const cfg={...env,REGAL_DELIVERY_CITY_ENABLED:'1',REGAL_DELIVERY_TRANSPORT_ENABLED:'1'};
 const settings=routes=>options({...cfg,REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify(routes)},config,office);
 const valid=settings([route,city]);assert.equal(valid.cityEnabled,true);assert.equal(valid.routes[1].scope,'city');assert.equal(valid.routes[0].scope,'local');
 assert.equal(settings([city]),null);
 assert.equal(settings([route,{...city,type:'food'}]),null);
 assert.equal(settings([route,{...city,dropoff:{...city.dropoff,x:9000}}]),null);
 assert.equal(options({...cfg,REGAL_DELIVERY_TRANSPORT_ENABLED:'0',REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([route,city])},config,office),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_CITY_ENABLED,false);
});

test('fragile route config is explicitly closed, short, transport-dependent and preserves a normal local route',()=>{
 const fragile={...route,id:'fragile',type:'fragile',reward:'390'};
 const opts=(routes,flags={})=>options({...env,REGAL_DELIVERY_FRAGILE_ENABLED:'1',REGAL_DELIVERY_TRANSPORT_ENABLED:'1',REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify(routes),...flags},config,office);
 assert.equal(opts([route,fragile]).fragileEnabled,true);
 assert.equal(opts([fragile]),null);
 assert.equal(opts([route,fragile],{REGAL_DELIVERY_TRANSPORT_ENABLED:'0'}),null);
 assert.equal(opts([route,fragile],{REGAL_DELIVERY_FRAGILE_ENABLED:'0'}),null);
 assert.equal(opts([route,{...fragile,dropoff:{...dropoff,x:1500}}]),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_FRAGILE_ENABLED,false);
});

test('batch groups require explicit closed transport, distinct actual parcel routes and the same warehouse pickup',()=>{
 const group={id:'senior_batch',routes:[1,2,3].map(n=>({...route,id:'batch_'+n,type:'parcel',address:'Адрес '+n,dropoff:{...dropoff,x:100+n*100}}))};
 const opts=(groups,flags={})=>options({...env,REGAL_DELIVERY_BATCH_ENABLED:'1',REGAL_DELIVERY_TRANSPORT_ENABLED:'1',REGAL_DELIVERY_BATCH_ROUTES:JSON.stringify(groups),...flags},config,office);
 const valid=opts([group]);assert.equal(valid.batchEnabled,true);assert.equal(valid.batches[0].routes.length,3);
 assert.equal(opts([group],{REGAL_DELIVERY_BATCH_ENABLED:'0'}).batches.length,0);
 assert.equal(opts([group],{REGAL_DELIVERY_TRANSPORT_ENABLED:'0'}),null);
 assert.equal(opts([]),null);assert.equal(opts([{...group,routes:group.routes.slice(0,2)}]),null);
 assert.equal(opts([{...group,routes:[group.routes[0],group.routes[0],group.routes[2]]}]),null);
 assert.equal(opts([{...group,routes:[group.routes[0],{...group.routes[1],pickup:office},group.routes[2]]}]),null);
 assert.equal(opts([{...group,routes:[group.routes[0],{...group.routes[1],dropoff:group.routes[0].dropoff},group.routes[2]]}]),null);
 assert.equal(opts([{...group,routes:[group.routes[0],{...group.routes[1],type:'fragile'},group.routes[2]]}]),null);
 assert.equal(opts([{...group,routes:[group.routes[0],{...group.routes[1],id:route.id},group.routes[2]]}]),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_BATCH_ENABLED,false);
});


const rates={documents:{base:90,per100m:5,complexity:10},food:{base:100,per100m:5,complexity:10},parcel:{base:170,per100m:8,complexity:30},fragile:{base:170,per100m:8,complexity:100},batch:{base:200,per100m:8,complexity:80}};
const priced=(rateConfig=rates,extra={})=>options({...env,REGAL_DELIVERY_PRICING_ENABLED:'1',REGAL_DELIVERY_RATES:JSON.stringify(rateConfig),...extra},config,office);
test('warehouse chooses explicit calculated price, old fixed profile preserved, malformed opt-in fails closed',()=>{
 const terms=priced();assert.equal(terms.routes[0].reward,'110');assert.equal(terms.pricingEnabled,true);
 assert.equal(priced(rates,{REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify([{...route,reward:undefined}])}).routes[0].reward,'110');
 assert.equal(priced(rates,{REGAL_DELIVERY_PRICING_ENABLED:'0'}).routes[0].reward,'150');
 assert.equal(priced({...rates,food:undefined}),null);
 assert.equal(priced(rates,{REGAL_DELIVERY_RATES:''}),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_PRICING_ENABLED,false);
 const group={id:'senior_batch',routes:[1,2,3].map(n=>({...route,id:'batch_'+n,type:'parcel',address:'Адрес '+n,dropoff:{...pickup,x:pickup.x+n*100},reward:undefined}))};
 const batchTerms=priced(rates,{REGAL_DELIVERY_BATCH_ENABLED:'1',REGAL_DELIVERY_TRANSPORT_ENABLED:'1',REGAL_DELIVERY_BATCH_ROUTES:JSON.stringify([group])});
 assert.equal(batchTerms.batches[0].reward,'488');assert.deepEqual(batchTerms.batches[0].routes.map(r=>r.reward),['163','163','162']);
});
test('calculated quote matches actual one-time cash/XP after rates change and new orders use new rates',async t=>{
 const f=await fixture(t,priced());f.logIn();await f.begin();
 await f.invoke('open','priced-open');assert.equal(f.out.at(-1).value.offers[0].reward,'110');
 await f.invoke('start','priced-start',route.id);const job=f.out.at(-1).value.job;assert.equal(job.reward,'110');assert.equal(job.xp,5);
 const newRates={...rates,documents:{...rates.documents,base:190}};
 f.activate(priced(newRates));await f.invoke('sync','after-reload');assert.equal(f.out.at(-1).value.job.reward,'110');
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position=dropoff;await f.invoke('finish','price-paid',job.jobId);const receipt=f.out.at(-1).value.receipt;assert.equal(receipt.reward,'110');
 await f.invoke('finish','price-replay',job.jobId);assert.deepEqual(f.out.at(-1).value.receipt,receipt);
 assert.equal(await readCash(f.connection,'alice',f.id),'110');assert.equal(await professionXp(f.connection,'alice',f.id),'5');
 f.p.position=pickup;await f.invoke('open','new-price');assert.equal(f.out.at(-1).value.offers[0].reward,'210');
});

const {nativeRecipients}=require('./recipient-native-fixture.cjs');
const npcSettings=(routes=[route])=>options({...env,REGAL_DELIVERY_RECIPIENT_NPC_ENABLED:'1',REGAL_DELIVERY_WAREHOUSE_ROUTES:JSON.stringify(routes)},config,office);
test('physical recipients are opt-in, exact shared points deduplicate, nearby separate points fail closed and partial native spawn unwinds',()=>{
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_RECIPIENT_NPC_ENABLED,false);
 const food={...route,id:'food',type:'food'};
 assert.equal(npcSettings([route,{...food,dropoff:{...dropoff,x:122}}]),null);
 const n=nativeRecipients(),setup=warehouse=>install({...n.native,events:{add(){}}},{warehouse,getStore:()=>null,getContext:()=>null,schedule:()=>{}});
 setup(npcSettings([route,food]));
 assert.equal(n.created.length,1);assert.deepEqual({...n.created[0].position},{x:dropoff.x,y:dropoff.y,z:dropoff.z});assert.equal(n.created[0].opts.frozen,true);
 const failed=nativeRecipients(2);assert.throws(()=>install({...failed.native,events:{add(){throw Error('registered before spawn');}}},{warehouse:npcSettings([route,{...food,dropoff:{...dropoff,x:250}}]),getStore:()=>null,getContext:()=>null,schedule:()=>{}}),/spawn failed/);assert.equal(failed.entities.size,0);
});
test('recipient loss hides offers, blocks stale issuance and interrupts physical handoff without losing parcel or cash',async t=>{
 const n=nativeRecipients(),f=await fixture(t,npcSettings(),()=>null,n.native);f.logIn();await f.begin();
 const npc=n.created[0];
 await f.invoke('open','offer');assert.equal(f.out.at(-1).value.offers.length,1);
 n.entities.delete(npc.id);await f.invoke('open','missing');assert.equal(f.out.at(-1).value.offers.length,0);
 await f.invoke('start','blocked',route.id);assert.equal(f.out.at(-1).value.code,'recipientUnavailable');
 n.entities.set(npc.id,npc);await f.invoke('start','issue',route.id);const job=f.out.at(-1).value.job;assert.ok(job);
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);f.p.position=dropoff;
 n.entities.set(npc.id,{...npc});await f.invoke('finish','recycled',job.jobId);assert.equal(f.out.at(-1).value.code,'recipientUnavailable');assert.equal(f.animations.length,0);
 n.entities.set(npc.id,npc);f.onStep(async()=>{npc.position={...dropoff,x:dropoff.x+10};});
 await f.invoke('finish','ped-moved',job.jobId);assert.equal(f.out.at(-1).value.code,'recipientUnavailable');assert.equal(f.animations.at(-1)[0],'stop');
 assert.equal(await readCash(f.connection,'alice',f.id),'0');assert.equal((await snapshot(f.connection,'alice',f.id)).items.length,1);
 npc.position=dropoff;f.onStep(null);
 // Lose the exact recipient after the transaction mutates the payout, not just before animation.
 const tx=f.connection.tx;f.connection.tx=fn=>tx(t=>fn({query:async(sql,...args)=>{
  const result=await t.query(sql,...args);if(sql.includes("SET state='paid'"))n.entities.delete(npc.id);return result;
 }}));
 await f.invoke('finish','lost-after-write',job.jobId);assert.equal(f.out.at(-1).value.code,'recipientUnavailable');
 assert.equal(await readCash(f.connection,'alice',f.id),'0');assert.equal(await professionXp(f.connection,'alice',f.id),'0');assert.equal((await snapshot(f.connection,'alice',f.id)).items.length,1);
 f.connection.tx=tx;n.entities.set(npc.id,npc);await f.invoke('finish','paid',job.jobId);assert.equal(f.out.at(-1).value.code,'paid');
 n.entities.delete(npc.id);await f.invoke('finish','replay',job.jobId);assert.equal(f.out.at(-1).value.code,'replayed');assert.equal(await readCash(f.connection,'alice',f.id),'150');
});
test('closed warehouse announces embedded map only from explicit server opt-in',()=>{
 const settings=options({...env,REGAL_DELIVERY_EMBEDDED_MAP_ENABLED:'1'},config,office);assert.equal(settings.embeddedMap,true);assert.equal(options(env,config,office).embeddedMap,false);
 const events=new Map(),output=[],p={health:100,dimension:0,call:(...a)=>output.push(a)};
 install({events:{add:(n,f)=>events.set(n,f)}},{warehouse:settings,getStore:()=>null,getContext:()=>({owner:'fixture',characterId:'1'}),schedule:()=>{}}).announce(p);
 assert.deepEqual(output,[['regal:delivery:available',[true]]]);
});

test('settlement event reads paid history after a dropped result and ended shift; no animation, repeat issue or new reward',async t=>{
 const f=await fixture(t);f.logIn();await f.begin();await f.invoke('start','issue',route.id);
 const job=f.out.at(-1).value.job;await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position=dropoff;await f.invoke('finish','lost-result',job.jobId);const paid=f.out.at(-1).value.receipt;
 assert.equal((await require('../packages/rp/jobs/shifts').endShift(f.connection,{owner:'alice',characterId:f.id,shiftId:job.shiftId})).code,'ended');
 f.p.position={x:1000,y:2,z:3};const animations=f.animations.length;
 await f.invoke('settlement','lookup',job.shiftId,job.jobId);
 assert.deepEqual(f.out.at(-1).value,{code:'settlement',status:'paid',shiftId:job.shiftId,jobId:job.jobId,batchId:null,receipt:paid});
 await f.invoke('settlement','wrong-shift','f'.repeat(32),job.jobId);assert.equal(f.out.at(-1).value.code,'denied');
 const n=f.out.length;await f.invoke('settlement','bad','malformed',job.jobId);assert.equal(f.out.length,n);
 f.setContext({owner:'bob',characterId:f.id});await f.invoke('settlement','wrong-owner',job.shiftId,job.jobId);assert.equal(f.out.at(-1).value.code,'denied');
 assert.equal(f.animations.length,animations);assert.equal(await readCash(f.connection,'alice',f.id),'150');
});
test('restored settlement is cold SELECT only and rejects a late actor replacement',async t=>{
 const f=await fixture(t);f.logIn();await f.begin();await f.invoke('start','order',route.id);
 const job=f.out.at(-1).value.job;
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[job.jobId]);
 f.p.position=dropoff;await f.invoke('finish','paid',job.jobId);
 const events=new Map(),out=[],queries=[];let generation={owner:'alice',characterId:f.id};
 const p={id:1,health:100,dimension:0,position:dropoff,call:(...a)=>out.push(a)};
 const c={query:(sql,args)=>{queries.push(sql);return f.connection.query(sql,args);},tx:()=>{throw Error('cold settlement must not transact');}};
 install({players:{at:i=>i===1?p:null,exists:q=>q===p},events:{add:(n,fn)=>events.set(n,fn)}},{warehouse:options(env,config,office),getStore:async()=>({connection:c}),getContext:()=>({...generation}),getIdentity:()=>generation,now:()=>2000,schedule:()=>{}});
 const send=p.call;Object.defineProperty(p,'call',{configurable:true,get(){generation={...generation};return send;}});
 await events.get('regal:delivery:settlement')(p,'lost','a'.repeat(32),job.jobId);
 assert.equal(out.length,0);assert.equal(queries.length,1);assert.match(queries[0],/^SELECT/i);
 assert.equal(await readCash(f.connection,'alice',f.id),'150');
});
