'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/construction-client');
const NS='regal:construction:', office={x:0,y:0,z:0,dimension:0}, pickup={...office,x:20},site={...office,x:40};
const shift={shiftId:'a'.repeat(32),office,state:'active',startedAt:'2026-12-23T00:00:00.000Z',endedAt:null};
const task={taskId:'b'.repeat(32),shiftId:shift.shiftId,routeId:'wood',material:'Доски',pickup,site,reward:'150',xp:10,buildSeconds:3,remainingSeconds:60};
function setup(methodOnly=false){
 let time=100000,blocked=false;
 const handlers=new Map(),requests=[],blips=[];
 const p={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},position:office,dimension:0,vehicle:null,isTypingInTextChat:false};
 if(methodOnly){delete p.health;p.getHealth=()=>100;p.isDead=()=>false;}
 const mp={players:{local:p},events:{add(n,f){handlers.set(n,f)},callRemote(...a){requests.push(a)}},gui:{cursor:{visible:false}},game:{ui:{isPauseMenuActive:()=>false}},Vector3:function(x,y,z){Object.assign(this,{x,y,z})},blips:{new(_type,position){const b={position,handle:1,route:false,destroyed:false,setRoute(v){this.route=v},destroy(){this.destroyed=true}};blips.push(b);return b}}};
 const s=install(mp,()=>blocked,()=>time);
 const fire=(n,...a)=>handlers.get(n)?.(...a), advance=ms=>{time+=ms;return s.sample()},reply=(data,key=requests.at(-1)?.[1])=>fire(NS+'result',key,JSON.stringify(data));
 fire(NS+'available',JSON.stringify({office}));fire('regal:characters:state','{"status":"selected","characterId":"1"}');s.sample();
 return {s,p,requests,blips,fire,advance,reply,blocked:v=>blocked=v};
}
const ready={code:'ready',shift,task:null,pickup,xp:'0'};
const carrying={code:'carrying',shift,task,pickup:null,xp:'0'};
test('correlated foreman offer, start, authoritative pickup, build and report; no client terms',()=>{
 const f=setup(),{s,p,requests,reply,advance}=f;
 assert.equal(requests[0][0],NS+'sync');
 reply({code:'offShift'},'fake');assert.equal(s.sample().kind,'syncing');
 reply({code:'offShift'});assert.equal(s.sample().kind,'offShift');assert.equal(s.interact(),true);
 reply({code:'ready'});assert.equal(s.sample().officeOpen,true);
 assert.equal(s.choose('start'),true);assert.deepEqual(requests.at(-1).slice(2),[]);
 reply({code:'started',shift,pickup});advance(1200);assert.equal(requests.at(-1)[0],NS+'sync');
 reply(ready);assert.equal(s.sample().kind,'pickup');assert.equal(f.blips.at(-1).position.x,20);
 p.position=pickup;advance(1200);assert.equal(s.interact(),true);assert.deepEqual(requests.at(-1).slice(2),[shift.shiftId]);
 reply({code:'started',task});assert.equal(s.sample().kind,'carrying');
 p.position=site;advance(1200);assert.equal(s.interact(),true);assert.deepEqual(requests.at(-1).slice(2),[shift.shiftId,task.taskId]);
 f.fire(NS+'building','fake',JSON.stringify({taskId:task.taskId,durationMs:3000}));assert.notEqual(s.sample().kind,'building');
 f.fire(NS+'building',requests.at(-1)[1],JSON.stringify({taskId:task.taskId,durationMs:3000}));assert.equal(s.sample().kind,'building');
 advance(3000);assert.equal(s.sample().kind,'building'); // no synthetic success
 reply({code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'},next:{...ready,xp:'10'}});
 assert.equal(s.sample().kind,'paid');advance(4000);assert.equal(s.sample().kind,'pickup');
 p.position=office;assert.equal(s.interact(),true);reply({...ready,xp:'10'});assert.equal(s.choose('end'),true);
 reply({code:'ended',shift:{...shift,state:'ended',endedAt:'2026-12-23T00:05:00.000Z'},report:{completed:1,earned:'150',xp:'10',seconds:300}});
 assert.deepEqual(s.sample().report,{completed:1,earned:'150',xp:'10',seconds:300});
});
test('timeout requests only exact read-only receipt; stale, wrong shift and forged receipt rejected',()=>{
 const f=setup(),{s,p,requests,reply,advance}=f;reply(carrying);p.position=site;
 assert.equal(s.interact(),true);const old=requests.at(-1)[1];advance(9000);assert.equal(s.sample().kind,'syncing');advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');
 reply({code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10},next:ready},old);
 assert.deepEqual(requests.at(-1).slice(2),[shift.shiftId,task.taskId]);
 reply({code:'receipt',status:'paid',shiftId:'c'.repeat(32),taskId:task.taskId,receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'}});
 advance(2000);reply({code:'receipt',status:'paid',shiftId:shift.shiftId,taskId:task.taskId,receipt:{taskId:task.taskId,reward:'999',xp:10,balanceAfter:'999'}});
 assert.equal(s.sample().kind,'syncing');advance(2000);
 reply({code:'receipt',status:'paid',shiftId:shift.shiftId,taskId:task.taskId,receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'}});
 assert.equal(s.sample().kind,'paid');
 assert.equal(requests.filter(a=>a[0]===NS+'build').length,1);
 assert.equal(requests.filter(a=>a[0]===NS+'receipt').length,3);
});
test('death, dimension, controls, vehicle, expiry and auth reset remove actionable context',()=>{
 const f=setup(),{s,p,requests,reply,advance}=f;reply(carrying);p.position=site;
 f.blocked(true);assert.equal(s.interact(),false);f.blocked(false);p.vehicle={};assert.equal(s.interact(),false);p.vehicle=null;
 p.dimension=1;assert.equal(s.interact(),false);assert.equal(f.blips.at(-1).destroyed,true);p.dimension=0;
 p.health=0;assert.equal(s.sample(),undefined);p.health=100;advance(2000);assert.equal(requests.at(-1)[0],NS+'sync');reply({...carrying,task:{...task,remainingSeconds:1}});
 advance(1100);assert.equal(s.interact(),false);
 f.fire('regal:auth:open');assert.equal(s.sample(),undefined);assert.equal(s.choose('start'),false);
});
test('office offer expires and carrying shift cannot end or switch character',()=>{
 const f=setup(),{s,p,reply,advance}=f;reply(carrying);assert.equal(s.interact(),true);reply({...carrying,code:'ready'});assert.equal(s.choose('end'),false);s.closeOffice();
 p.position=office;advance(1200);assert.equal(s.interact(),true);reply({...carrying,code:'ready'});advance(31000);assert.equal(s.choose('end'),false);assert.notEqual(s.sample().officeOpen,true);
});
test('late server result before next tick cannot resurrect expired request or accept far-away route',()=>{
 const f=setup(),{s,reply,advance}=f;reply({...carrying,task:{...task,site:{...site,x:99999}}});assert.equal(s.sample().kind,'syncing');
 advance(2000);reply(carrying);f.p.position=site;assert.equal(s.interact(),true);
 const key=f.requests.at(-1)[1];
 advance(8100);reply({code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'},next:ready},key);
 assert.notEqual(s.sample().kind,'paid');
});
test('method-only native player reaches actual foreman E flow and dead/missing methods fail closed',()=>{
 const f=setup(true);assert.equal(f.requests[0]?.[0],NS+'sync');f.reply({code:'offShift'});assert.equal(f.s.interact(),true);
 f.p.isDead=()=>true;assert.equal(f.s.sample(),undefined);assert.equal(f.s.interact(),false);
 f.p.isDead=undefined;assert.equal(f.s.interact(),false);
});

test('unknown build receipt times out within 30 seconds; character change clears recovery',()=>{
 const f=setup(),{s,p,requests,reply,advance}=f;reply(carrying);p.position=site;assert.equal(s.interact(),true);
 advance(9000);advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');const key=requests.at(-1)[1];
 f.fire('regal:characters:state','{"status":"selected","characterId":"2"}');
 reply({code:'receipt',status:'paid',shiftId:shift.shiftId,taskId:task.taskId,receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'}},key);
 assert.notEqual(s.sample().kind,'paid');
});

test('receipt retry has a strict three-read / 30 second bound and never repeats build',()=>{
 const f=setup(),{s,p,requests,reply,advance}=f;reply(carrying);p.position=site;assert.equal(s.interact(),true);
 advance(9000);advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');
 advance(8001);advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');
 advance(8001);advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');
 advance(10000);advance(1600);assert.equal(requests.at(-1)[0],NS+'sync');
 assert.equal(requests.filter(a=>a[0]===NS+'receipt').length,3);assert.equal(requests.filter(a=>a[0]===NS+'build').length,1);
});

test('construction other actor death cannot retire local build; local death/spawn recovers exact receipt without payout replay',()=>{
 const f=setup(),{s,p,requests,reply,advance,fire}=f;reply(carrying);p.position=site;assert.equal(s.interact(),true);const old=requests.at(-1)[1];
 fire('playerDeath',{id:99});assert.equal(s.sample().pending,'build');fire('playerSpawn',{id:99});assert.equal(s.sample().pending,'build');
 p.health=0;fire('playerDeath',p);assert.equal(s.sample(),undefined);p.health=100;fire('playerSpawn',p);reply({code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'},next:ready},old);assert.notEqual(s.sample().kind,'paid');
 advance(2000);assert.deepEqual(requests.at(-1).slice(0,1),[NS+'receipt']);assert.deepEqual(requests.at(-1).slice(2),[shift.shiftId,task.taskId]);reply({code:'receipt',status:'carrying',shiftId:shift.shiftId,taskId:task.taskId});advance(1200);assert.equal(requests.at(-1)[0],NS+'sync');reply(carrying);assert.equal(s.interact(),true);assert.equal(requests.filter(a=>a[0]===NS+'build').length,2);
});
test('construction same-wrapper local respawn without observed death suppresses old result and reconciles exact original receipt',()=>{
 const f=setup(),{s,p,requests,reply,advance,fire}=f;reply(carrying);p.position=site;assert.equal(s.interact(),true);const old=requests.at(-1)[1];fire('playerSpawn',p);
 reply({code:'paid',receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'},next:ready},old);assert.notEqual(s.sample().kind,'paid');advance(2000);assert.equal(requests.at(-1)[0],NS+'receipt');assert.deepEqual(requests.at(-1).slice(2),[shift.shiftId,task.taskId]);reply({code:'receipt',status:'paid',shiftId:shift.shiftId,taskId:task.taskId,receipt:{taskId:task.taskId,reward:'150',xp:10,balanceAfter:'150'}});assert.equal(s.sample().kind,'paid');assert.equal(requests.filter(a=>a[0]===NS+'build').length,1);
});
