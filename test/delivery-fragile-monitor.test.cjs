'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFragileMonitor}=require('../packages/rp/jobs/fragile-monitor');
const input={owner:'alice',characterId:'1',shiftId:'a'.repeat(32),jobId:'b'.repeat(32)};
function fixture(){
 let time=1000,ctx={owner:'alice',characterId:'1'},assigned;
 const p={health:100,dimension:0,position:{x:0,y:0,z:30},vehicle:null,seat:0},v={dimension:0,position:{x:0,y:0,z:30},bodyHealth:1000,engineHealth:1000,getOccupant:()=>p.vehicle===v?p:null};
 assigned=v;const damaged=[];
 const monitor=createFragileMonitor({getContext:q=>q===p?ctx:null,getVehicle:(q,s,m)=>q===p&&s===input.shiftId&&m==='scooter'?assigned:null,now:()=>time,
   onDamage:async(i,proof)=>{assert.deepEqual(i,input);assert.equal(proof(i.jobId,i.shiftId),true);damaged.push(i);return {code:'damaged'};}});
 return {p,v,monitor,damaged,advance:ms=>{time+=ms;},setVehicle:x=>{assigned=x;},setContext:x=>{ctx=x;}};
}
test('only observed consecutive owner-driver damage latches, persists on disconnect and reports once',async()=>{
 const f=fixture(),{p,v,monitor}=f;
 assert.equal(monitor.track(p,input,'scooter',60000),true);
 assert.equal(monitor.ready(p,input.jobId,input.shiftId,'scooter'),true);
 p.vehicle=v;f.advance(500);await monitor.pulse();v.bodyHealth=950;f.advance(500);await monitor.pulse();assert.equal(f.damaged.length,0);
 v.bodyHealth=890;f.advance(500);assert.equal(monitor.intact(p,input.jobId,input.shiftId),null);
 f.setContext(null);f.setVehicle(null);await monitor.pulse();assert.equal(f.damaged.length,1);
 await monitor.pulse();assert.equal(f.damaged.length,1);
});
test('parked damage, missing assignment, long unobserved gaps are not a damage proof; recovered service can rebaseline',async()=>{
 const f=fixture(),{p,v,monitor}=f;assert.equal(monitor.track(p,input,'scooter',60000),true);
 v.bodyHealth=850;f.advance(500);await monitor.pulse();assert.equal(f.damaged.length,0);
 p.vehicle=v;f.advance(500);await monitor.pulse();v.bodyHealth=840;f.advance(3000);await monitor.pulse();assert.equal(f.damaged.length,0);
 f.setVehicle(null);assert.equal(monitor.intact(p,input.jobId,input.shiftId),null);await monitor.pulse();assert.equal(f.damaged.length,0);
 p.vehicle=null;const replacement={dimension:0,position:{x:0,y:0,z:30},bodyHealth:1000,engineHealth:1000,getOccupant:()=>p.vehicle===replacement?p:null};f.setVehicle(replacement);
 assert.equal(monitor.track(p,input,'scooter',60000),true);assert.equal(monitor.intact(p,input.jobId,input.shiftId),null);p.vehicle=replacement;f.advance(500);await monitor.pulse();p.vehicle=null;assert.equal(monitor.intact(p,input.jobId,input.shiftId),'intact');p.position={x:100,y:0,z:30};assert.equal(monitor.intact(p,input.jobId,input.shiftId),null);
});
test('candidate is not damaged before durable issue; foreign owner or ineligible health cannot establish monitoring',async()=>{
 const f=fixture(),{p,v,monitor}=f;
 v.engineHealth=650;assert.equal(monitor.track(p,input,'scooter',60000,false),false);
 v.engineHealth=1000;assert.equal(monitor.track(p,{...input,owner:'bob'},'scooter',60000,false),false);
 assert.equal(monitor.track(p,input,'scooter',60000,false),true);p.vehicle=v;
 f.advance(500);await monitor.pulse();v.engineHealth=800;f.advance(500);await monitor.pulse();
 assert.equal(monitor.ready(p,input.jobId,input.shiftId,'scooter'),false);assert.equal(f.damaged.length,0);
 monitor.drop(input.jobId,input.shiftId);await monitor.pulse();assert.equal(f.damaged.length,0);
});
