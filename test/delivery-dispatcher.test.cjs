'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../packages/rp/jobs/directory');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {prepareCourier}=require('../packages/rp/jobs/courier');
const {activeShift}=require('../packages/rp/jobs/shifts');
const office={x:1,y:2,z:3,dimension:0,heading:90};
async function fixture(t,uniformKit=null,options={}){
 const db=new PGlite(); t.after(()=>db.close());
 const connection={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareCourier(connection);
 const store=new Store(connection);
 const id=(await store.create('alice','create-a','Анна','Север')).id;
 const events=new Map(),out=[],npc={};let clock=0,ctx={owner:'alice',characterId:id};
 const clothes=new Map(Array.from({length:12},(_,i)=>[i,{drawable:i+10,texture:1,palette:0}]));
 const p={model:1,getClothes:s=>({...clothes.get(s)}),setClothes:(s,drawable,texture,palette)=>clothes.set(s,{drawable,texture,palette}),health:100,dimension:0,position:office,call:(name,args)=>out.push({name,key:args[0],value:args[1]?JSON.parse(args[1]):null})};
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>1,Vector3:class{},peds:{new:()=>npc,exists:n=>n===npc}};
 let stores=0;
 const api=install(mp,{office,uniformKit,getStore:async()=>{stores++;return {connection};},getContext:a=>a===p?ctx:null,now:()=>clock,...options});
 const invokeFast=async(action,...args)=>{await events.get('regal:jobs:'+action)(p,...args);};
 const invoke=async(action,...args)=>{clock+=1100;await invokeFast(action,...args);};
 return {p,out,api,clothes,events,invoke,invokeFast,connection,id,setContext:c=>ctx=c,stores:()=>stores};
}
test('dispatcher only opens in person and walking shift persists across reconnect',async t=>{
 const f=await fixture(t);f.p.position={x:100,y:2,z:3};await f.invoke('officeOpen','far');assert.equal(f.out.length,0);assert.equal(f.stores(),0);
 f.p.position=office;f.p.vehicle={};await f.invoke('officeOpen','vehicle');assert.equal(f.out.length,0);delete f.p.vehicle;
 await f.invoke('officeOpen','open');assert.equal(f.out.at(-1).value.code,'ready');assert.equal(f.out.at(-1).value.shift,null);
 assert.deepEqual(f.out.at(-1).value.service,{xp:'0',rank:{id:'trainee',label:'Стажёр',level:1,minXp:'0',nextXp:'100'},scooter:false,van:false,assigned:false,transportAvailable:false});
 assert.equal((await f.connection.query('SELECT version FROM regal_migrations WHERE version IN (51,52)')).rows.length,0);
 await f.invoke('officeStart','scooter','scooter');assert.equal(f.out.at(-1).value.code,'invalid');assert.equal(await activeShift(f.connection,'alice',f.id),null);
 await f.invoke('officeStart','start','walk');assert.equal(f.out.at(-1).value.code,'started');
 const shift=await activeShift(f.connection,'alice',f.id);assert.equal(shift.transport,'walk');
 await f.invoke('officeStart','repeat','walk');assert.equal(f.out.at(-1).value.code,'active');assert.equal(f.out.at(-1).value.shift.shiftId,shift.shiftId);
 await f.invoke('officeOpen','reopen');assert.deepEqual(f.out.at(-1).value.shift,shift);
 f.setContext(null);await f.invoke('officeEnd','anon',shift.shiftId);assert.equal(f.out.at(-1).key,'reopen');
 f.setContext({owner:'alice',characterId:f.id});await f.invoke('officeEnd','end',shift.shiftId);assert.equal(f.out.at(-1).value.code,'ended');assert.equal(await activeShift(f.connection,'alice',f.id),null);
 assert.deepEqual(f.out.at(-1).value.report,{deliveries:0,earned:'0',xp:'0',seconds:f.out.at(-1).value.report.seconds});
});

test('office read does not consume mutation rate budget; repeated mutations are bounded and forged arguments rejected',async t=>{
 const f=await fixture(t);f.p.dimension=1;await f.invoke('officeOpen','other-dimension');f.p.dimension=0;f.p.health=0;await f.invoke('officeOpen','dead');f.p.health=100;
 await f.invoke('officeStart','fake','walk','bob');assert.equal(f.out.length,0);assert.equal(f.stores(),0);
 await f.invoke('officeOpen','read');await f.invokeFast('officeStart','first','walk');assert.equal(f.out.at(-1).value.code,'started');
 const id=f.out.at(-1).value.shift.shiftId;
 await f.invokeFast('officeEnd','spam',id);assert.equal(f.out.at(-1).key,'first');
 assert.equal((await activeShift(f.connection,'alice',f.id)).shiftId,id);
 await f.invoke('officeEnd','end',id);assert.equal(f.out.at(-1).value.code,'ended');
});

test('dispatcher applies temporary uniform only after actual shift, restores on end; old end replay cannot remove newer uniform',async t=>{
 const kit=[[3,1,1,0],[4,2,2,0],[6,3,3,0],[8,15,0,0],[11,4,4,0]];
 const f=await fixture(t,kit),before=new Map(f.clothes);
 await f.invoke('officeOpen','open');assert.equal(f.out.at(-1).value.uniformStatus,'available');
 await f.invoke('officeStart','start','walk');assert.equal(f.out.at(-1).value.uniformStatus,'worn');
 const old=f.out.at(-1).value.shift.shiftId;
 assert.deepEqual(f.clothes.get(3),{drawable:1,texture:1,palette:0});
 await f.invoke('officeEnd','end',old);assert.equal(f.out.at(-1).value.uniformStatus,'available');assert.deepEqual(f.clothes,before);
 await f.invoke('officeStart','start2','walk');const newer=f.out.at(-1).value.shift.shiftId;assert.notEqual(newer,old);
 await f.invoke('officeEnd','replay',old);assert.equal(f.out.at(-1).value.code,'replayed');assert.equal(f.out.at(-1).value.uniformStatus,'worn');
 // Simulate fresh entity clothing after reconnect; durable shift is the source of truth.
 f.events.get('playerQuit')(f.p);for(const [s,v] of before)f.clothes.set(s,v);
 assert.equal(await f.api.refreshUniform(f.p),'worn');assert.deepEqual(f.clothes.get(3),{drawable:1,texture:1,palette:0});
 await f.invoke('officeEnd','end2',newer);assert.deepEqual(f.clothes,before);
});

test('walking dispatcher retains paid career rank even with unavailable service, never grants a transport or license',async t=>{
 const thresholds={courier:5,senior:10,forwarder:20};let adapter=null;
 const f=await fixture(t,null,{thresholds,ordersAvailable:()=>true,getService:()=>adapter});
 const P=require('../packages/rp/jobs/parcels');
 await P.prepareParcels(f.connection);
 await f.invoke('officeStart','walk','walk');const shift=f.out.at(-1).value.shift;
 const input={owner:'alice',characterId:f.id,shiftId:shift.shiftId,jobId:'a'.repeat(32)};
 const pickup={...office,x:30},dropoff={...office,x:60};
 const route={id:'fixture',type:'documents',pickup,dropoff,reward:'100',xp:10,minSeconds:10,maxSeconds:300};
 assert.equal((await P.startParcel(f.connection,input,route,()=>({...f.p,position:pickup}))).code,'started');
 await f.connection.query("UPDATE regal_courier_jobs SET started_at=clock_timestamp()-interval '40 seconds' WHERE job_id=$1",[input.jobId]);
 assert.equal((await P.finishParcel(f.connection,input,()=>({...f.p,position:dropoff}))).code,'paid');
 await f.invoke('officeOpen','paid-rank');
 const expected={xp:'10',rank:{id:'senior',label:'Старший курьер',level:3,minXp:'10',nextXp:'20'},scooter:false,van:false,assigned:false,transportAvailable:false};
 assert.deepEqual(f.out.at(-1).value.service,expected);
 assert.equal(f.out.at(-1).value.ordersReady,true);
 // If the installed service fails to describe its current capabilities,
 // rank-only fallback must not undo the committed walking report.
 adapter={describe:async()=>{throw Error('service failure');}};
 await f.invoke('officeEnd','end',shift.shiftId);assert.equal(f.out.at(-1).value.code,'ended');assert.equal(f.out.at(-1).value.report.xp,'10');
 assert.deepEqual(f.out.at(-1).value.service,expected);
 assert.equal((await f.connection.query('SELECT version FROM regal_migrations WHERE version=52')).rows.length,0);
});
