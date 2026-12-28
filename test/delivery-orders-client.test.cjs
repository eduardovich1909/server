'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const install=require('../client_packages/regal/delivery-orders-client');
const NS='regal:delivery:',UI='regal:deliveryWarehouseUI:';
const pickup={x:21,y:2,z:3,dimension:0},dropoff={x:121,y:2,z:3,dimension:0};
const job={jobId:'a'.repeat(32),shiftId:'b'.repeat(32),routeId:'docs',destination:dropoff,reward:'150',xp:5,remainingSeconds:900,address:'Адрес стенда',type:'documents'};
const offers=[{routeId:'docs',type:'documents',address:'Адрес стенда',reward:'150',xp:5}];
function fixture(){
 const events=new Map(),requests=[],views=[],locks=[],blips=[];let now=1000,locked=false;
 const player={getHealth:()=>200,isDead:()=>false,dimension:0,position:pickup,isTypingInTextChat:false};
 const mp={events:{add:(k,v)=>events.set(k,v),callRemote:(...a)=>requests.push(a)},players:{local:player},gui:{cursor:{visible:false,show(a){this.visible=a;}},chat:{active:false}},game:{ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}},Vector3:class{},blips:{new(_type,_point,opts){const b={opts,handle:1,route:false,destroyed:false,setRoute(v){b.route=v;},destroy(){b.destroyed=true;}};blips.push(b);return b;}},browsers:{new(url){const b={url,calls:[],destroyed:false,call:(...a)=>b.calls.push(a),destroy:()=>{b.destroyed=true;}};views.push(b);return b;}}};
 const sample=install(mp,(...a)=>locks.push(a),()=>locked,()=>now);
 const fire=(n,...a)=>events.get(n)?.(...a);const reply=r=>fire(NS+'result',requests.at(-1)[1],JSON.stringify(r));
 const ready=()=>{fire(NS+'available');fire('regal:characters:state','{"status":"selected"}');sample();};
 return {sample,player,requests,views,locks,blips,fire,reply,ready,nativeMap:fn=>{mp.game.ui.setPauseMenuActive=fn;},advance:ms=>{now+=ms;},lock:v=>{locked=v;}};
}
test('warehouse only appears after confirmed shift; E opens actual offers, start forwards only offered ID and native route is restored',()=>{
 const f=fixture();assert.equal(f.sample(),undefined);f.sample.interact();assert.equal(f.requests.length,0);
 f.ready();assert.equal(f.requests[0][0],NS+'sync');f.reply({code:'offShift'});assert.equal(f.sample(),undefined);
 f.fire('regal:jobs:officeResult','x','{"code":"started"}');f.advance(1200);f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'ready',pickup});
 assert.equal(f.sample().kind,'warehouse');f.sample.interact();assert.equal(f.requests.at(-1)[0],NS+'open');
 f.reply({code:'offers',pickup,offers});assert.equal(f.views[0].url,'http://package/regal/delivery-warehouse/index.html');f.fire(UI+'ready');assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]).offers,offers);
 const count=f.requests.length;f.fire(UI+'start','fake');f.fire(UI+'start','docs','999999');assert.equal(f.requests.length,count);
 f.fire(UI+'start','docs');f.fire(UI+'start','docs');assert.equal(f.requests.length,count+1);assert.deepEqual(f.requests.at(-1).slice(0,1),[NS+'start']);assert.equal(f.requests.at(-1)[2],'docs');
 f.reply({code:'started',job});assert.equal(f.views[0].destroyed,true);const state=f.sample();assert.equal(state.kind,'delivery');assert.equal(state.address,job.address);assert.equal(state.near,false);assert.equal(state.route,true);
 f.fire('regal:auth:open');assert.equal(f.sample(),undefined);assert.equal(f.blips.at(-1).destroyed,true);
 f.ready();f.reply({code:'active',job});assert.equal(f.sample().jobId,job.jobId);assert.equal(f.sample().route,true);
});
test('recipient E requests confirmed job ID; no duplicate mutation or unverified payout',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;
 f.sample();f.sample.interact();assert.equal(f.requests.at(-1)[0],NS+'finish');assert.equal(f.requests.at(-1)[2],job.jobId);const n=f.requests.length;f.sample.interact();assert.equal(f.requests.length,n);
 f.reply({code:'paid',receipt:{jobId:'c'.repeat(32),reward:'999',xp:5},pickup});assert.equal(f.sample()?.kind,undefined);
 f.advance(3000);f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'active',job});f.advance(1200);f.sample.interact();f.reply({code:'paid',receipt:{jobId:job.jobId,reward:'150',xp:5,balanceAfter:'150'},pickup});assert.equal(f.sample().kind,'paid');assert.equal(f.sample().reward,'150');f.advance(4000);assert.equal(f.sample().kind,'warehouse');
});
test('transport, distant warehouse, stale response, timeouts and auth reset fail closed',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.player.vehicle={};f.sample.interact();assert.equal(f.requests.length,1);delete f.player.vehicle;
 f.player.position=dropoff;f.sample.interact();assert.equal(f.requests.length,1);f.player.position=pickup;f.sample.interact();f.advance(9000);f.sample();f.fire(NS+'result',f.requests[1][1],JSON.stringify({code:'offers',pickup,offers}));assert.equal(f.views.length,0);
 f.advance(3000);f.sample();f.reply({code:'ready',pickup});f.sample.interact();f.reply({code:'offers',pickup,offers});f.fire(UI+'ready');f.fire('browserLoadingFailed',f.views[0]);assert.equal(f.views[0].destroyed,true);
});
test('parcel lookup performs a fresh sync even while inventory is locked and never routes a different order',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.lock(true);f.advance(1200);
 const got=[];assert.equal(f.sample.lookupParcel(job.jobId,(v,route)=>got.push([v,route])),true);
 assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'active',job});assert.equal(got[0][0].address,job.address);
 assert.equal(got[0][1](),true);assert.equal(f.blips.at(-1).route,true);assert.equal(got[0][1](),false);
 f.advance(1200);assert.equal(f.sample.lookupParcel(job.jobId,v=>got.push([v])),true);
 f.reply({code:'active',job:{...job,jobId:'d'.repeat(32)}});assert.equal(got.at(-1)[0],null);
 f.advance(1200);f.sample.lookupParcel(job.jobId,v=>got.push([v]));f.fire('regal:auth:open');assert.equal(got.at(-1)[0],null);
});
test('first authenticated active sync shows one recovery panel with actual remaining seconds; E restores the native route without finishing or fake payout',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job:{...job,remainingSeconds:121}});
 const restored=f.sample();assert.equal(restored.kind,'restored');assert.equal(restored.remainingSeconds,121);assert.equal(restored.route,true);
 f.advance(2100);assert.equal(f.sample().remainingSeconds,119);
 const count=f.requests.length;f.sample.interact();assert.equal(f.requests.length,count);
 assert.equal(f.sample().kind,'delivery');assert.equal(f.blips.at(-1).route,true);
 f.advance(16000);f.sample();f.reply({code:'active',job:{...job,remainingSeconds:98}});assert.equal(f.sample().kind,'delivery');
 f.fire('regal:auth:open');f.ready();f.reply({code:'ready',pickup});assert.equal(f.sample().kind,'warehouse');
});

test('expired client estimate hides route and refuses E until server resync confirms a new state',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job:{...job,remainingSeconds:2}});f.sample();f.player.position=dropoff;
 f.advance(2100);assert.equal(f.sample(),undefined);assert.equal(f.requests.at(-1)[0],NS+'sync');const count=f.requests.length;f.sample.interact();assert.equal(f.requests.length,count);assert.equal(f.blips.at(-1).destroyed,true);
 f.reply({code:'ready',pickup});assert.equal(f.sample().kind,'warehouse');
});

test('handoff progress is correlated with the pending order, no new finish or payout until the server result',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;f.sample();f.sample.interact();
 const key=f.requests.at(-1)[1];
 f.fire(NS+'handoff','wrong',JSON.stringify({jobId:job.jobId,durationMs:1400}));assert.notEqual(f.sample().kind,'handoff');
 f.fire(NS+'handoff',key,JSON.stringify({jobId:'d'.repeat(32),durationMs:1400}));assert.notEqual(f.sample().kind,'handoff');
 f.fire(NS+'handoff',key,JSON.stringify({jobId:job.jobId,durationMs:1400}));assert.equal(f.sample().kind,'handoff');
 const n=f.requests.length;f.sample.interact();assert.equal(f.requests.length,n);
 f.reply({code:'interrupted'});assert.equal(f.sample().kind,'interrupted');assert.notEqual(f.sample().kind,'paid');
});

test('loss of service transport removes a stale pickup route and restoration resyncs without fabricating a parcel',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.sample();assert.equal(f.blips.at(-1).route,true);
 f.sample.interact();f.reply({code:'offers',pickup,offers});f.fire(UI+'ready');f.fire(UI+'start','docs');f.reply({code:'transportRequired'});
 assert.equal(f.views[0].destroyed,true);assert.equal(f.sample(),undefined);assert.equal(f.blips.at(-1).destroyed,true);
 f.advance(1200);f.fire('regal:jobs:officeResult','x','{"code":"restored"}');f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'ready',pickup});assert.equal(f.sample().kind,'warehouse');assert.equal(f.sample().route,true);
});

test('warehouse forwards confirmed rank and city scope, only server-offered IDs are selectable',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.sample.interact();
 const city={...offers[0],routeId:'city',type:'parcel',scope:'city'};
 f.reply({code:'offers',pickup,rank:'courier',offers:[...offers,city]});f.fire(UI+'ready');
 const d=JSON.parse(f.views[0].calls.at(-1)[1]);assert.equal(d.rank,'courier');assert.equal(d.offers[1].scope,'city');
 f.fire(UI+'start','no-city');assert.equal(f.requests.at(-1)[0],NS+'open');
 f.fire(UI+'start','city');assert.equal(f.requests.at(-1)[2],'city');
 f.reply({code:'rankRequired'});assert.equal(JSON.parse(f.views[0].calls.at(-1)[1]).error,'rankRequired');
});
test('fragile route uses real offer, rejects unrelated damage and displays confirmed terminal loss without payout',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.sample.interact();
 const fragile={...offers[0],routeId:'fragile',type:'fragile',reward:'390'};
 f.reply({code:'offers',pickup,offers:[...offers,fragile],rank:'courier'});f.fire(UI+'ready');f.fire(UI+'start','fragile');
 assert.equal(f.requests.at(-1)[2],'fragile');
 const cargo={...job,routeId:'fragile',type:'fragile',reward:'390'};
 f.reply({code:'started',job:cargo});assert.equal(f.sample().type,'fragile');
 f.fire(NS+'damaged','c'.repeat(32));assert.equal(f.sample().kind,'delivery');
 f.fire(NS+'damaged',cargo.jobId);assert.equal(f.sample().kind,'damaged');assert.equal(f.sample().near,false);
 assert.equal(f.blips.at(-1).destroyed,true);
 f.advance(4000);f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'ready',pickup});assert.equal(f.sample().kind,'warehouse');
});

const BUI='regal:deliveryBatchUI:',batchId='c'.repeat(32);
const batchJobs=['d','e','f'].map((k,i)=>({...job,jobId:k.repeat(32),type:'parcel',routeId:'batch_'+i,address:'Пункт '+(i+1),destination:{...dropoff,x:dropoff.x+i*100},reward:'100',xp:10}));
const batch={batchId,total:3,paid:0,expired:0,jobs:batchJobs};
const batches=[{groupId:'senior_batch',count:3,reward:'300',xp:30}];
test('batch warehouse forwards real group, selects arbitrary confirmed address and returns individual receipt and progress',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.sample.interact();
 f.reply({code:'offers',pickup,offers,batches,rank:'senior'});f.fire(UI+'ready');
 assert.deepEqual(JSON.parse(f.views[0].calls.at(-1)[1]).batches,batches);
 const count=f.requests.length;f.fire(UI+'batchStart','fake');assert.equal(f.requests.length,count);
 f.fire(UI+'batchStart',batches[0].groupId);assert.deepEqual(f.requests.at(-1).slice(0,1),[NS+'batchStart']);
 f.reply({code:'started',batch});assert.equal(f.views[0].destroyed,true);assert.equal(f.views[1].url,'http://package/regal/delivery-batch/index.html');
 f.fire(BUI+'ready');const data=JSON.parse(f.views[1].calls.at(-1)[1]);assert.equal(data.batchId,batchId);assert.equal(data.jobs.length,3);
 f.fire(BUI+'select',batchId,'a'.repeat(32));assert.equal(f.views[1].destroyed,false);
 f.fire(BUI+'select',batchId,batchJobs[2].jobId);assert.equal(f.views[1].destroyed,true);
 assert.equal(f.sample().jobId,batchJobs[2].jobId);assert.equal(f.sample().total,3);assert.equal(f.sample().paid,0);assert.equal(f.sample().route,true);
 f.player.position=batchJobs[2].destination;f.advance(1200);f.sample.interact();assert.deepEqual(f.requests.at(-1).slice(2),[batchId,batchJobs[2].jobId]);assert.equal(f.requests.at(-1)[0],NS+'batchFinish');
 const key=f.requests.at(-1)[1];f.fire(NS+'handoff',key,JSON.stringify({jobId:batchJobs[2].jobId,durationMs:1400}));assert.equal(f.sample().kind,'handoff');
 const remaining={...batch,paid:1,jobs:batchJobs.slice(0,2)};
 f.reply({code:'paid',receipt:{jobId:batchJobs[2].jobId,reward:'100',xp:10,balanceAfter:'100'},batch:remaining});assert.equal(f.sample().kind,'paid');assert.equal(f.sample().paid,1);assert.equal(f.sample().total,3);
 f.advance(4000);assert.equal(f.sample().kind,'batchSelect');f.sample.interact();f.fire(BUI+'ready');
 assert.equal(JSON.parse(f.views.at(-1).calls.at(-1)[1]).paid,1);
});
test('batch recovery, malformed progress and parcel lookup are checked before setting native route',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch:{...batch,paid:1}});assert.equal(f.sample(),undefined);
 f.advance(3000);f.sample();f.reply({code:'batch',batch});assert.equal(f.sample().kind,'batchRestored');assert.equal(f.sample().remainingSeconds,900);assert.equal(f.sample().route,false);
 f.lock(true);f.advance(1200);const got=[];assert.equal(f.sample.lookupParcel(batchJobs[1].jobId,(...a)=>got.push(a)),true);
 f.reply({code:'batch',batch});assert.equal(got[0][0].address,batchJobs[1].address);assert.equal(got[0][1](),true);assert.equal(got[0][1](),false);
 assert.equal(f.sample().jobId,batchJobs[1].jobId);
 f.fire('regal:auth:open');assert.equal(f.sample(),undefined);assert.equal(f.blips.at(-1).destroyed,true);
});
test('batch expiry removes native route, known receipt progress does not fabricate a completed batch',()=>{
 const f=fixture();f.ready();const one={...batch,paid:1,expired:1,jobs:[{...batchJobs[0],remainingSeconds:2}]};
 f.reply({code:'batch',batch:one});f.sample.interact();f.fire(BUI+'ready');f.fire(BUI+'select',batchId,batchJobs[0].jobId);assert.equal(f.sample().route,true);
 f.advance(2100);assert.equal(f.sample(),undefined);assert.equal(f.blips.at(-1).destroyed,true);assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'batch',batch:{...one,jobs:[batchJobs[0]]}});f.sample.interact();f.fire(BUI+'ready');f.fire(BUI+'select',batchId,batchJobs[0].jobId);
 f.player.position=batchJobs[0].destination;f.advance(1200);f.sample.interact();
 f.reply({code:'paid',receipt:{jobId:batchJobs[0].jobId,reward:'100',xp:10,balanceAfter:'200'},pickup});const receipt=f.sample();assert.equal(receipt.kind,'paid');assert.equal(receipt.paid,2);assert.equal(receipt.total,3);assert.equal(receipt.expired,1);assert.equal(receipt.nextWarehouse,true);
 f.advance(4000);assert.equal(f.sample().kind,'warehouse');
});

test('native map uses only a selected current batch address, not a CEF-supplied coordinate',()=>{
 const f=fixture();let opened=0;f.nativeMap(v=>{assert.equal(v,true);opened++;});f.ready();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');
 assert.equal(JSON.parse(f.views.at(-1).calls.at(-1)[1]).nativeMap,true);
 f.fire(BUI+'map',batchId,'a'.repeat(32));assert.equal(opened,0);
 f.fire(BUI+'map',batchId,batchJobs[1].jobId,'fake-coordinate');assert.equal(opened,0);
 f.fire(BUI+'map',batchId,batchJobs[1].jobId);assert.equal(opened,1);assert.equal(f.sample().jobId,batchJobs[1].jobId);
 f.fire('regal:auth:open');assert.equal(f.blips.at(-1).destroyed,true);
});
test('unavailable physical recipient keeps the selected order and route without a fictitious receipt',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;
 f.sample();f.sample.interact();f.reply({code:'recipientUnavailable'});
 assert.equal(f.sample().kind,'recipientUnavailable');assert.equal(f.sample().jobId,job.jobId);assert.equal(f.sample().route,true);
 f.advance(2300);assert.equal(f.sample().kind,'delivery');
});
test('batch map supplies exactly active verified destinations and current player only on opt-in',()=>{
 const f=fixture();f.fire(NS+'available',true);f.fire('regal:characters:state','{"status":"selected"}');f.sample();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');
 const d=JSON.parse(f.views.at(-1).calls.at(-1)[1]);assert.deepEqual(d.jobs.map(j=>j.destination),batchJobs.map(j=>j.destination));assert.deepEqual(d.mapPlayer,pickup);assert.equal(d.embeddedMap,true);
 f.fire(BUI+'select',batchId,batchJobs[1].jobId,'forged');assert.equal(f.views.at(-1).destroyed,false);
 f.fire(BUI+'select',batchId,batchJobs[1].jobId);assert.equal(f.sample().jobId,batchJobs[1].jobId);
});
test('warehouse with no ordinary recipients still displays valid batch-only offers and an explicit empty list',()=>{
 const f=fixture();f.ready();f.reply({code:'ready',pickup});f.sample.interact();f.reply({code:'offers',pickup,offers:[],batches,rank:'senior'});f.fire(UI+'ready');
 assert.deepEqual(JSON.parse(f.views.at(-1).calls.at(-1)[1]).offers,[]);assert.deepEqual(JSON.parse(f.views.at(-1).calls.at(-1)[1]).batches,batches);
 f.fire(UI+'batchStart',batches[0].groupId);assert.equal(f.requests.at(-1)[0],NS+'batchStart');
});
test('batch road capability is opt-in and discarded at session reset',()=>{
 const f=fixture(),layer={width:800,height:600,minX:-400,maxX:400,minY:-300,maxY:300,attribution:'Fixture',sha256:'a'.repeat(64)};
 f.fire(NS+'available',true,JSON.stringify(layer));f.fire('regal:characters:state','{"status":"selected"}');f.sample();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');
 assert.deepEqual(JSON.parse(f.views.at(-1).calls.at(-1)[1]).roadLayer,layer);
 f.fire('regal:auth:open');f.ready();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');
 assert.equal(JSON.parse(f.views.at(-1).calls.at(-1)[1]).roadLayer,undefined);
});

test('native render clears an expired GPS even when HUD is unavailable, retains pending handoff until correlated result',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job:{...job,remainingSeconds:10}});f.sample();f.advance(9000);f.player.position=dropoff;
 f.sample();f.sample.interact();const key=f.requests.at(-1)[1];
 assert.equal(f.requests.at(-1)[0],NS+'finish');
 f.fire(NS+'handoff',key,JSON.stringify({jobId:job.jobId,durationMs:1400}));
 f.advance(1500);f.fire('render');assert.equal(f.blips.at(-1).destroyed,true);
 const n=f.requests.length;f.sample.interact();assert.equal(f.requests.length,n);
 // The server might have committed shortly before the deadline. The local
 // estimate must not discard the matching receipt, nor manufacture a result.
 assert.equal(f.sample(),undefined);
 f.reply({code:'paid',receipt:{jobId:job.jobId,reward:job.reward,xp:job.xp,balanceAfter:'150'},pickup});
 assert.equal(f.sample().kind,'paid');assert.equal(f.sample().reward,'150');
 f.advance(4000);assert.equal(f.sample().kind,'warehouse');
});

test('confirmed batch receipt survives another address expiring before HUD or during resync, without stale next route',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');f.fire(BUI+'select',batchId,batchJobs[2].jobId);
 f.player.position=batchJobs[2].destination;f.advance(1200);f.sample.interact();
 const remaining={...batch,paid:1,jobs:[{...batchJobs[0],remainingSeconds:0},batchJobs[1]]};
 f.reply({code:'paid',receipt:{jobId:batchJobs[2].jobId,reward:'100',xp:10,balanceAfter:'100'},batch:remaining});
 const receipt=f.sample();assert.equal(receipt.kind,'paid');assert.equal(receipt.jobId,batchJobs[2].jobId);assert.equal(receipt.paid,1);
 assert.equal(receipt.nextBatch,false);assert.equal(receipt.nextWarehouse,false);assert.equal(receipt.near,false);
 assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'batch',batch:{...remaining,expired:1,jobs:[batchJobs[1]]}});
 assert.equal(f.sample().kind,'paid');assert.equal(f.sample().nextBatch,true);
 f.advance(4000);assert.equal(f.sample().kind,'batchSelect');assert.equal(f.sample().expired,1);
 f.sample.interact();f.fire(BUI+'ready');assert.deepEqual(JSON.parse(f.views.at(-1).calls.at(-1)[1]).jobs.map(j=>j.jobId),[batchJobs[1].jobId]);
});

test('render expires a batch selection browser without HUD polling; no outdated address or route can be selected',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch:{...batch,jobs:[{...batchJobs[0],remainingSeconds:1},...batchJobs.slice(1)]}});
 f.sample.interact();f.fire(BUI+'ready');assert.equal(f.views.at(-1).destroyed,false);
 f.advance(1100);f.fire('render');assert.equal(f.views.at(-1).destroyed,true);
 const count=f.requests.length;f.fire(BUI+'select',batchId,batchJobs[1].jobId);f.sample.interact();assert.equal(f.requests.length,count);
 assert.equal(f.sample(),undefined);assert.equal(f.requests.at(-1)[0],NS+'sync');
});

test('another batch address expiring blocks E even at the selected valid address until server confirms remaining work',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch:{...batch,jobs:[{...batchJobs[0],remainingSeconds:2},...batchJobs.slice(1)]}});
 f.sample.interact();f.fire(BUI+'ready');f.fire(BUI+'select',batchId,batchJobs[1].jobId);f.sample();f.player.position=batchJobs[1].destination;
 f.advance(2100);f.fire('render');assert.equal(f.blips.at(-1).destroyed,true);
 assert.equal(f.sample.near(),false);const n=f.requests.length;f.sample.interact();assert.equal(f.requests.length,n);
 f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'batch',batch:{...batch,expired:1,jobs:batchJobs.slice(1)}});
 assert.equal(f.sample().jobId,batchJobs[1].jobId);
 assert.equal(f.sample().near,true);f.sample.interact();assert.equal(f.requests.at(-1)[0],NS+'batchFinish');
});

test('confirmed receipt survives immediate shift resync but never crosses login reset',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;
 f.sample();f.sample.interact();f.reply({code:'paid',receipt:{jobId:job.jobId,reward:job.reward,xp:job.xp,balanceAfter:'150'}});
 f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'offShift'});
 assert.equal(f.sample().kind,'paid');assert.equal(f.sample().nextWarehouse,false);
 f.fire('regal:auth:open');assert.equal(f.sample(),undefined);f.ready();f.reply({code:'offShift'});assert.equal(f.sample(),undefined);
});

test('deferred inventory route cannot revive a batch with a locally expired address',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch});f.lock(true);f.advance(1200);
 let route;assert.equal(f.sample.lookupParcel(batchJobs[1].jobId,(_item,choose)=>{route=choose;}),true);
 f.reply({code:'batch',batch:{...batch,jobs:[{...batchJobs[0],remainingSeconds:0},...batchJobs.slice(1)]}});
 assert.equal(typeof route,'function');assert.equal(route(),false);assert.equal(f.blips.length,0);
});

test('lost finish response reads exact settlement before syncing, restores only confirmed receipt and ignores delayed mutation result',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;
 f.sample();f.sample.interact();const original=f.requests.at(-1),n=f.requests.length;
 f.advance(8100);f.sample();assert.equal(f.requests.length,n);f.sample.interact();assert.equal(f.requests.length,n);
 f.advance(2100);f.sample();assert.deepEqual(f.requests.at(-1).slice(2),[job.shiftId,job.jobId]);assert.equal(f.requests.at(-1)[0],NS+'settlement');
 f.fire(NS+'result',original[1],JSON.stringify({code:'paid',receipt:{jobId:job.jobId,reward:'999',xp:5}}));assert.equal(f.sample(),undefined);
 f.reply({code:'settlement',status:'paid',shiftId:job.shiftId,jobId:job.jobId,batchId:null,receipt:{jobId:job.jobId,reward:job.reward,xp:job.xp,balanceAfter:'150'}});
 assert.equal(f.sample().kind,'paid');assert.equal(f.sample().reward,'150');assert.equal(f.sample().nextWarehouse,false);
 f.advance(1200);f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'ready',pickup});assert.equal(f.sample().nextWarehouse,true);
 assert.equal(f.requests.filter(x=>x[0]===NS+'finish').length,1);
});

test('lost batch finish reads exact batch identity, uses confirmed progress, rejects contradictory response and never retries payout',()=>{
 const f=fixture();f.ready();f.reply({code:'batch',batch});f.sample.interact();f.fire(BUI+'ready');f.fire(BUI+'select',batchId,batchJobs[2].jobId);
 f.player.position=batchJobs[2].destination;f.advance(1200);f.sample.interact();
 const j=batchJobs[2];f.advance(8100);f.sample();f.advance(2100);f.sample();
 assert.deepEqual(f.requests.at(-1).slice(2),[j.shiftId,j.jobId,batchId]);
 f.reply({code:'settlement',status:'paid',shiftId:j.shiftId,jobId:j.jobId,batchId:'9'.repeat(32),receipt:{jobId:j.jobId,reward:j.reward,xp:j.xp,balanceAfter:'100'}});
 assert.equal(f.sample(),undefined);f.advance(2100);f.sample();assert.equal(f.requests.at(-1)[0],NS+'settlement');
 f.reply({code:'settlement',status:'paid',shiftId:j.shiftId,jobId:j.jobId,batchId,receipt:{jobId:j.jobId,reward:j.reward,xp:j.xp,balanceAfter:'100'},progress:{total:3,paid:1,expired:1}});
 assert.equal(f.sample().kind,'paid');assert.equal(f.sample().paid,1);assert.equal(f.sample().expired,1);
 assert.equal(f.requests.filter(x=>x[0]===NS+'batchFinish').length,1);
 f.fire('regal:auth:open');assert.equal(f.sample(),undefined);
});

test('unknown finish that was not paid returns to server-confirmed active job without automatic mutation',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;f.sample();f.sample.interact();
 f.reply({code:'unavailable'});f.advance(2100);f.sample();assert.equal(f.requests.at(-1)[0],NS+'settlement');
 f.reply({code:'settlement',status:'active',shiftId:job.shiftId,jobId:job.jobId,batchId:null});f.advance(1200);f.sample();
 assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'active',job});
 assert.equal(f.sample().kind,'delivery');assert.equal(f.sample().near,true);assert.equal(f.requests.filter(x=>x[0]===NS+'finish').length,1);
 f.sample.interact();assert.equal(f.requests.filter(x=>x[0]===NS+'finish').length,2);
});

test('settlement retries are bounded, do not issue payment, and login reset discards unresolved receipt',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;f.sample();f.sample.interact();
 f.reply({code:'unavailable'});
 for(let i=0;i<3;i++){f.advance(2100);f.sample();assert.equal(f.requests.at(-1)[0],NS+'settlement');f.reply({code:'unavailable'});}
 f.advance(2100);assert.equal(f.sample(),undefined);assert.equal(f.requests.at(-1)[0],NS+'sync');
 assert.equal(f.requests.filter(x=>x[0]===NS+'settlement').length,3);assert.equal(f.requests.filter(x=>x[0]===NS+'finish').length,1);
 f.fire('regal:auth:open');f.ready();f.reply({code:'offShift'});assert.equal(f.sample(),undefined);
});

test('inventory watch reconciles expired parcels during modal focus even without HUD sampling',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job:{...job,remainingSeconds:2}});f.lock(true);
 const changes=[];f.sample.watchInventory?.(ids=>changes.push(ids));
 f.advance(2100);f.fire('render');assert.equal(f.requests.length,2);assert.equal(f.requests.at(-1)[0],NS+'sync');
 f.reply({code:'ready',pickup});assert.deepEqual(changes,[[]]);
 f.sample.watchInventory(null);f.advance(16000);f.fire('render');assert.equal(f.requests.length,2);
});
test('method-only local entity routes real confirmed parcel; dead or missing getter cannot E or use deferred route',()=>{
 const f=fixture();assert.equal(f.player.health,undefined);
 f.ready();f.reply({code:'active',job});f.sample();f.sample.interact();
 f.advance(1200);let route;
 assert.equal(f.sample.lookupParcel(job.jobId,(_item,choose)=>{route=choose;}),true);
 f.reply({code:'active',job});assert.equal(typeof route,'function');
 f.player.isDead=()=>true;assert.equal(route(),false);f.sample();assert.equal(f.blips.at(-1).destroyed,true);
 f.player.position=dropoff;f.advance(1200);const n=f.requests.length;
 f.sample.interact();assert.equal(f.requests.length,n);
 f.player.isDead=()=>false;delete f.player.getHealth;f.player.health=100;
 assert.equal(f.sample.near(),false);f.sample.interact();assert.equal(f.requests.length,n);
 f.player.getHealth=()=>200;delete f.player.health;
 assert.equal(f.sample.near(),true);f.sample.interact();assert.equal(f.requests.at(-1)[0],NS+'finish');
});

test('native local death/respawn retires the handoff reply and recovers only the original settlement before sync',()=>{
 const f=fixture();f.ready();f.reply({code:'active',job});f.advance(9000);f.player.position=dropoff;f.sample();f.sample.interact();
 const old=f.requests.at(-1),key=old[1];assert.equal(old[0],NS+'finish');
 const remote={};f.fire('playerDeath',remote);f.fire(NS+'handoff',key,JSON.stringify({jobId:job.jobId,durationMs:1400}));assert.equal(f.sample().kind,'handoff');
 f.player.isDead=()=>true;f.fire('playerDeath',f.player);f.player.isDead=()=>false;f.fire('playerSpawn',f.player);
 f.fire(NS+'result',key,JSON.stringify({code:'paid',receipt:{jobId:job.jobId,reward:'150',xp:5,balanceAfter:'150'},pickup}));
 assert.equal(f.sample(),undefined,'old payout frame cannot reappear after spawn');
 f.advance(2100);f.sample();const recovery=f.requests.at(-1);assert.deepEqual([recovery[0],recovery[2],recovery[3]],[NS+'settlement',job.shiftId,job.jobId]);
 f.reply({code:'settlement',shiftId:job.shiftId,jobId:job.jobId,batchId:null,status:'active'});
 f.advance(1200);f.sample();assert.equal(f.requests.at(-1)[0],NS+'sync');f.reply({code:'active',job});assert.equal(f.sample().jobId,job.jobId);
});
