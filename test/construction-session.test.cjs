'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const D=require('../packages/rp/jobs/construction');
const S=require('../packages/rp/jobs/construction-session');
const {createCoordinator}=require('../packages/rp/vehicles/shared-activities');
const {readCash}=require('../packages/rp/economy/cash');
const point=x=>({x,y:0,z:30,dimension:0});
const office={...point(0),heading:90},route={id:'bricks',material:'Кирпич',pickup:point(20),site:point(80),reward:'150',xp:10,minCarrySeconds:2,buildSeconds:2,maxSeconds:120};
const env={REGAL_CONSTRUCTION_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_CONSTRUCTION_FOREMAN:JSON.stringify(office),REGAL_CONSTRUCTION_ROUTES:JSON.stringify([route])};
const cfg={bind:'127.0.0.1',announce:false};
const NS='regal:construction:';
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());
 const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await D.prepare(c);const store=new Store(c),id=(await store.create('alice','build-a','Анна','Север')).id,other=(await store.create('bob','build-b','Игорь','Савинов')).id;
 const events=new Map(),peds=new Map(),sent=[],scenario=[];let time=1000,pauseHook=()=>{};
 const mp={events:{add:(name,fn)=>events.set(name,fn)},joaat:()=>0xD7DA9E99,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},peds:{new:(model,position,o)=>{const ped={id:1,model,position,dimension:o.dimension,destroy(){peds.delete(1);}};peds.set(1,ped);return ped;},exists:p=>peds.get(p.id)===p,at:id=>peds.get(id)}};
 const getContext=p=>p.ctx,getStore=async()=>store,coordinator=createCoordinator({getContext,getStore});
 function player(owner='alice',characterId=id){return {position:point(0),dimension:0,health:100,ctx:{owner,characterId},call:(name,args)=>sent.push({name,args}),playScenario:name=>scenario.push(name),stopAnimation:()=>scenario.push('stop')};}
 const p=player(),session=S.install(mp,{settings:S.options(env,cfg),getStore,getContext,coordinator,now:()=>time,pause:async ms=>{time+=ms;await pauseHook();}});
 const act=async(p,a,...args)=>{time+=1100;sent.length=0;await events.get(NS+a)(p,'key',...args);const msg=sent.find(s=>s.name===NS+'result');return msg?JSON.parse(msg.args[1]):null;};
 const age=taskId=>c.query("UPDATE regal_construction_tasks SET started_at=clock_timestamp()-interval '10 seconds' WHERE task_id=$1",[taskId]);
 return {c,id,other,p,player,session,act,age,events,peds,sent,scenario,coordinator,setPause:fn=>{pauseHook=fn;}};
}
test('construction closed standalone profile excludes concurrent unintegrated profiles',()=>{
 assert.ok(S.options(env,cfg));
 for(const flag of ['REGAL_DELIVERY_OFFICE_ENABLED','REGAL_DELIVERY_ORDERS_ENABLED','REGAL_DRIVING_SCHOOL_ENABLED','REGAL_SHARED_ACTIVITIES_ENABLED','REGAL_COURIER_ENABLED'])assert.equal(S.options({...env,[flag]:'1'},cfg),null);
});
test('native foreman shift, material, reconnect, construction and exact payment/report',async t=>{
 const f=await fixture(t),{c,id,p,act}=f;
 assert.equal(f.session.isNear(p),true);assert.equal((await act(p,'officeOpen')).code,'ready');
 let start=await act(p,'start');assert.equal(start.code,'started');const shift=start.shift.shiftId;
 p.position=point(20);assert.equal(await act(p,'end',shift),null);
 const pickup=await act(p,'pickup',shift);assert.equal(pickup.code,'started');assert.equal(pickup.task.reward,'150');const task=pickup.task.taskId;
 const q=f.player();f.events.get('playerQuit')(p);
 const recovered=await act(q,'sync');assert.equal(recovered.task.taskId,task);
 assert.equal((await act(q,'end',shift)).code,'busy');
 q.position=point(80);assert.equal((await act(q,'build',shift,task)).code,'tooSoon');
 await f.age(task);const paid=await act(q,'build',shift,task);assert.equal(paid.code,'paid');assert.equal(paid.receipt.reward,'150');
 assert.deepEqual(f.scenario,['WORLD_HUMAN_HAMMERING','stop']);
 assert.equal((await act(q,'build',shift,task)).code,'replayed');assert.equal(f.scenario.length,2);
 assert.equal(await readCash(c,'alice',id),'150');
 q.position=point(0);const close=await act(q,'end',shift);assert.equal(close.code,'ended');assert.equal(close.report.completed,1);assert.equal(close.report.earned,'150');
});
test('forged remote arguments, foreign identity, lease conflicts and replaced foreman cannot issue work',async t=>{
 const f=await fixture(t),{p,act}=f;
 p.position=point(20);assert.equal(await act(p,'start'),null);p.position=point(0);
 assert.equal(await act(p,'start',{reward:'99999'}),null);
 const l=f.coordinator.acquire(p,'exam');assert.equal((await act(p,'start')).code,'activityBusy');f.coordinator.release(l);
 const {shift}=await act(p,'start');const other=f.player('bob',f.other);other.position=point(20);
 assert.equal((await act(other,'pickup',shift.shiftId)).code,'denied');
 p.position=point(0);f.peds.set(1,{...f.peds.get(1)});assert.equal(f.session.isNear(p),false);assert.equal(await act(p,'end',shift.shiftId),null);
});
test('native movement, death, disconnect or failure to stop scenario never pays and permits recovery',async t=>{
 const f=await fixture(t),{p,act,c,id}=f;
 const {shift}=await act(p,'start');p.position=point(20);const {task}=await act(p,'pickup',shift.shiftId);
 await f.age(task.taskId);p.position=point(80);
 f.setPause(()=>{p.position=point(82);});assert.equal((await act(p,'build',shift.shiftId,task.taskId)).code,'interrupted');assert.equal(await readCash(c,'alice',id),'0');
 p.position=point(80);f.setPause(()=>{p.health=0;f.events.get('playerDeath')(p);});assert.equal(await act(p,'build',shift.shiftId,task.taskId),null);assert.equal(await readCash(c,'alice',id),'0');
 p.health=100;f.setPause(()=>{f.events.get('playerQuit')(p);});assert.equal(await act(p,'build',shift.shiftId,task.taskId),null);assert.equal(await readCash(c,'alice',id),'0');
 const q=f.player();q.position=point(80);f.setPause(()=>{});q.stopAnimation=()=>false;
 assert.equal((await act(q,'build',shift.shiftId,task.taskId)).code,'animationUnavailable');assert.equal(await readCash(c,'alice',id),'0');
 q.stopAnimation=()=>{};assert.equal((await act(q,'build',shift.shiftId,task.taskId)).code,'paid');assert.equal(await readCash(c,'alice',id),'150');
});
