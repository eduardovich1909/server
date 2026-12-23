'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../packages/rp/jobs/construction-material');
const point=x=>({x,y:0,z:30,dimension:0});
const route={id:'bricks',material:'Кирпич',pickup:point(20),site:point(80)};
const visual={routeId:'bricks',model:123456,offset:[0.2,0,-0.1],rotation:[0,80,0]};
const identity={owner:'alice',characterId:'1'},task={...route,routeId:route.id,taskId:'a'.repeat(32),shiftId:'b'.repeat(32),remainingSeconds:10};
function fixture(){
 let time=1000;const state=new Map(),calls=[];
 const p={ctx:identity,health:100,dimension:0,position:point(20),getVariable:k=>state.get(k),setVariable:(k,v)=>{calls.push(v);state.set(k,v);}};
 const material=M.createMaterial({catalog:M.normalize([route],[visual]),getContext:p=>p.ctx,now:()=>time,limit:2});
 return {material,p,state,calls,advance:n=>{time+=n;material.pulse();}};
}
test('material catalog explicitly covers all routes, bounded model/transform and no implicit data',()=>{
 const c=M.normalize([route],[visual]);assert.ok(c);assert.equal(c[0].model,123456);
 for(const invalid of [[],[{...visual,routeId:'wrong'}],[{...visual,model:0}],[{...visual,offset:[2,0,0]}],[{...visual,rotation:[0,361,0]}],[visual,visual]])assert.equal(M.normalize([route],invalid),null);
});
test('only authoritative live task publishes minimal model data; same task cannot extend expiry',()=>{
 const f=fixture(),{material,p,state,calls}=f;
 assert.equal(material.observe(p,identity,task),'published');
 const raw=state.get(M.KEY),wire=JSON.parse(raw);
 assert.deepEqual(Object.keys(wire).sort(),['bone','heartbeat','model','offset','revision','rotation','ttlMs'].sort());
 assert.equal(wire.bone,57005);assert.equal(wire.model,123456);assert.equal(wire.ttlMs,10000);
 assert.equal(raw.includes(task.taskId),false);assert.equal(raw.includes('alice'),false);
 f.advance(3000);assert.equal(material.observe(p,identity,task),'published');assert.equal(calls.length,1);
 f.advance(7000);assert.equal(state.get(M.KEY),'');assert.equal(material.observe(p,identity,{...task,remainingSeconds:0}),'inactive');
});
test('vehicle and dimension hide material, restore within current task lifetime; auth change and revoked task clear',()=>{
 const f=fixture(),{material,p,state}=f;
 material.observe(p,identity,task);p.vehicle={};f.advance(500);assert.equal(state.get(M.KEY),'');
 p.vehicle=null;f.advance(500);assert.equal(JSON.parse(state.get(M.KEY)).ttlMs,9000);
 p.dimension=1;f.advance(500);assert.equal(state.get(M.KEY),'');
 p.dimension=0;f.advance(500);assert.equal(JSON.parse(state.get(M.KEY)).ttlMs,8000);
 material.revoke(p);assert.equal(state.get(M.KEY),'');f.advance(500);assert.equal(state.get(M.KEY),'');
 material.observe(p,identity,{...task,taskId:'c'.repeat(32)});p.ctx={owner:'bob',characterId:'2'};f.advance(500);assert.equal(state.get(M.KEY),'');
 assert.equal(material.observe(p,identity,task),'unavailable');
});
test('unmatched persisted route and failed metadata readback never report published; clear is retried',()=>{
 const f=fixture(),{material,p,state}=f;
 assert.equal(material.observe(p,identity,{...task,material:'Другой'}),'unavailable');
 const write=p.setVariable;p.setVariable=(k,v)=>{if(v==='')throw Error('transient');write(k,v+'unexpected');};
 assert.equal(material.observe(p,identity,task),'unavailable');
 p.setVariable=write;f.advance(500);assert.equal(state.get(M.KEY),'');
 assert.equal(material.observe(p,identity,task),'published');
 p.setVariable=()=>false;assert.equal(material.revoke(p),'unavailable');
 p.setVariable=write;f.advance(500);assert.equal(state.get(M.KEY),'');
});

test('visual leases last at most ten seconds and renew stable attachment identity without extending durable expiry',()=>{
 const f=fixture(),{material,p,state}=f;
 const long={...task,remainingSeconds:30};assert.equal(material.observe(p,identity,long),'published');
 const first=JSON.parse(state.get(M.KEY));assert.equal(first.ttlMs,10000);
 f.advance(5000);const second=JSON.parse(state.get(M.KEY));assert.equal(second.revision,first.revision);assert.equal(second.heartbeat,first.heartbeat+1);assert.equal(second.ttlMs,10000);
 f.advance(25000);assert.equal(state.get(M.KEY),'');
});
test('a second entity of the same selected character cannot display a second active material before exact clear',()=>{
 const f=fixture(),{material,p,state}=f;
 material.observe(p,identity,task);const second=new Map(),q={...p,getVariable:k=>second.get(k),setVariable:(k,v)=>second.set(k,v)};
 const write=p.setVariable;p.setVariable=()=>false;
 assert.equal(material.observe(q,identity,task),'unavailable');assert.equal(second.has(M.KEY),false);
 p.setVariable=write;f.advance(500);assert.equal(state.get(M.KEY),'');
 assert.equal(material.observe(q,identity,task),'published');assert.equal(JSON.parse(second.get(M.KEY)).model,123456);
});
test('confirmed no material on another selected entity revokes older carrier, not just current player',()=>{
 const f=fixture(),{material,p,state}=f;
 material.observe(p,identity,task);const second=new Map(),q={...p,getVariable:k=>second.get(k),setVariable:(k,v)=>second.set(k,v)};
 assert.equal(material.observe(q,identity,null),'inactive');assert.equal(state.get(M.KEY),'');f.advance(6000);assert.equal(state.get(M.KEY),'');
});
