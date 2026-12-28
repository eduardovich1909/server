'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/construction-office-client');
const NS='regal:construction:',UI='regal:constructionOfficeUI:',office={x:0,y:0,z:0,dimension:0},pickup={...office,x:20},site={...office,x:40};
const shift={shiftId:'a'.repeat(32),office,state:'active',startedAt:'2026-12-23T00:00:00.000Z',endedAt:null};
const task={taskId:'b'.repeat(32),shiftId:shift.shiftId,routeId:'wood',material:'Доски',pickup,site,reward:'150',xp:10,buildSeconds:3,remainingSeconds:60};
function setup(){
 let time=100000,blocked=false;
 const handlers=new Map(),requests=[],views=[],focus=[];
 const p={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},position:office,dimension:0,vehicle:null,isTypingInTextChat:false};
 const mp={players:{local:p},events:{add(n,f){handlers.set(n,[...(handlers.get(n)||[]),f]);},callRemote(...a){requests.push(a)}},gui:{cursor:{visible:false,show(a,b){this.visible=b;}}},game:{ui:{isPauseMenuActive:()=>false}},Vector3:function(x,y,z){Object.assign(this,{x,y,z})},blips:{new(){return {handle:1,setRoute(){},destroy(){}}}},browsers:{new(url){const b={url,calls:[],destroyed:false,call(...a){this.calls.push(a)},destroy(){this.destroyed=true}};views.push(b);return b}}};
 const s=install(mp,(name,open)=>{focus.push([name,open]);blocked=open;},()=>blocked,()=>time);
 const fire=(n,...a)=>{for(const f of handlers.get(n)||[])f(...a);};const advance=ms=>{time+=ms;fire('render');return s.sample()};const reply=(data,key=requests.at(-1)?.[1])=>{fire(NS+'result',key,JSON.stringify(data));return s.sample();};
 fire(NS+'available',JSON.stringify({office}));fire('regal:characters:state','{"status":"selected"}');s.sample();
 const open=state=>{assert.equal(s.interact(),true);reply(state);assert.equal(views.length>0,true);fire(UI+'ready');return views.at(-1);};
 const state=b=>JSON.parse(b.calls.at(-1)[1]);
 return {s,p,mp,requests,views,focus,fire,advance,reply,open,state};
}
const ready={code:'ready',shift,task:null,pickup,xp:'80',uniformStatus:'worn'};
test('off-shift offer uses true XP and uniform, zero-arg start, pending modal closes only on confirmed server result',()=>{
 const f=setup();f.reply({code:'offShift',xp:'15',uniformStatus:'available'});
 const b=f.open({code:'ready',xp:'15',uniformStatus:'available'});assert.deepEqual(f.state(b),{mode:'start',xp:'15',uniformStatus:'available',pending:false});
 f.fire(UI+'start','spoof');assert.equal(f.requests.length,2);
 f.fire(UI+'end');assert.equal(f.requests.length,2);
 f.fire(UI+'start');assert.equal(f.requests.at(-1)[0],NS+'start');assert.equal(f.requests.at(-1).length,2);
 assert.equal(f.state(b).pending,true);f.fire(UI+'start');assert.equal(f.requests.length,3);
 f.reply({code:'started',shift,pickup});assert.equal(b.destroyed,true);assert.equal(f.mp.gui.cursor.visible,false);
 f.advance(1200);assert.equal(f.requests.at(-1)[0],NS+'sync');
});
test('active shift starts no duplicate job, end shows only correlated durable report and close releases focus',()=>{
 const f=setup();f.reply(ready);const b=f.open(ready);
 assert.equal(f.state(b).mode,'active');assert.equal(f.state(b).canEnd,true);
 f.fire(UI+'start');assert.equal(f.requests.length,2);f.fire(UI+'end');
 assert.deepEqual(f.requests.at(-1).slice(2),[shift.shiftId]);const r={completed:8,earned:'1200',xp:'80',seconds:1080};
 f.reply({code:'ended',shift:{...shift,state:'ended',endedAt:'2026-12-23T00:18:00.000Z'},report:r});
 assert.deepEqual(f.state(b),{mode:'report',report:r});
 f.fire(UI+'close');assert.equal(b.destroyed,true);assert.equal(f.mp.gui.cursor.visible,false);
});
test('carrying prevents finish, movement and expiry close; late result or stale CEF cannot reopen or mutate',()=>{
 const f=setup(),carrying={code:'carrying',shift,task,pickup:null,xp:'80'};f.reply(carrying);
 const b=f.open({...carrying,code:'ready'});assert.equal(f.state(b).canEnd,false);f.fire(UI+'end');assert.equal(f.requests.length,2);
 f.p.position=site;f.advance(200);assert.equal(b.destroyed,true);f.fire(UI+'end');assert.equal(f.requests.length,2);
 f.p.position=office;f.advance(1200);const next=f.open({...carrying,code:'ready'});f.advance(31000);assert.equal(next.destroyed,true);
});
test('failed start is not a successful shift, report not reopened after user closes while end pending',()=>{
 const f=setup();f.reply({code:'offShift',xp:'0'});const b=f.open({code:'ready',xp:'0'});
 f.fire(UI+'start');f.reply({code:'activityBusy'});assert.deepEqual(f.state(b),{mode:'error',code:'activityBusy'});f.fire(UI+'close');
 f.advance(2500);f.reply(ready);const n=f.open(ready);f.fire(UI+'end');const key=f.requests.at(-1)[1];f.fire(UI+'close');
 f.reply({code:'ended',shift:{...shift,state:'ended',endedAt:'2026-12-23T00:18:00.000Z'},report:{completed:1,earned:'150',xp:'10',seconds:10}},key);
 assert.equal(n.destroyed,true);assert.equal(f.views.length,2);
});

test('foreman modal remains for another actor death, retires only on local respawn',()=>{
 const f=setup();f.reply({code:'offShift',xp:'0'});const b=f.open({code:'ready',xp:'0'});f.fire('playerDeath',{id:99});assert.equal(b.destroyed,false);assert.equal(f.mp.gui.cursor.visible,true);f.fire('playerSpawn',f.p);assert.equal(b.destroyed,true);assert.equal(f.mp.gui.cursor.visible,false);
});
