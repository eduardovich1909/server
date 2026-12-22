'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../packages/rp/jobs/directory');
const {PGlite}=require('@electric-sql/pglite');
const {Store}=require('../packages/rp/characters/store');
const {prepareCourier}=require('../packages/rp/jobs/courier');
const {activeShift}=require('../packages/rp/jobs/shifts');
const office={x:1,y:2,z:3,dimension:0,heading:90};
async function fixture(t){
 const db=new PGlite(); t.after(()=>db.close());
 const connection={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 await prepareCourier(connection);
 const store=new Store(connection);
 const id=(await store.create('alice','create-a','Анна','Север')).id;
 const events=new Map(),out=[],npc={};let clock=0,ctx={owner:'alice',characterId:id};
 const p={health:100,dimension:0,position:office,call:(name,args)=>out.push({name,key:args[0],value:args[1]?JSON.parse(args[1]):null})};
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>1,Vector3:class{},peds:{new:()=>npc,exists:n=>n===npc}};
 let stores=0;
 install(mp,{office,getStore:async()=>{stores++;return {connection};},getContext:a=>a===p?ctx:null,now:()=>clock});
 const invokeFast=async(action,...args)=>{await events.get('regal:jobs:'+action)(p,...args);};
 const invoke=async(action,...args)=>{clock+=1100;await invokeFast(action,...args);};
 return {p,out,invoke,invokeFast,connection,id,setContext:c=>ctx=c,stores:()=>stores};
}
test('dispatcher only opens in person and walking shift persists across reconnect',async t=>{
 const f=await fixture(t);f.p.position={x:100,y:2,z:3};await f.invoke('officeOpen','far');assert.equal(f.out.length,0);assert.equal(f.stores(),0);
 f.p.position=office;f.p.vehicle={};await f.invoke('officeOpen','vehicle');assert.equal(f.out.length,0);delete f.p.vehicle;
 await f.invoke('officeOpen','open');assert.equal(f.out.at(-1).value.code,'ready');assert.equal(f.out.at(-1).value.shift,null);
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
