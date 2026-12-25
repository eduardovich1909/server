'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createCustomsBridge}=require('../client_packages/regal/customs/bridge');
const {snapshot,quote}=require('./customs-ui-view.test.cjs');
function fixture(){
 const p={},identity={},id='a'.repeat(32),qid='b'.repeat(32),out=[],calls=[];let t=100,current=identity,price='25',result='quoted',hold;
 const session={open:async()=>({code:'opened',sessionId:id,snapshot}),refresh:async()=>{calls.push(['refresh']);return snapshot;},
 quote:async(...args)=>{calls.push(args);if(hold)await hold;return result==='quoted'?{...quote,price,quoteId:qid,expiresAt:24100}:{code:result};},
 close:()=>true,invalidate:()=>{}};
 const b=createCustomsBridge({session,player:p,identity:()=>current,now:()=>t,emit:d=>out.push(d)});
 return {b,p,id,qid,out,calls,time:v=>t=v,lose:()=>current={},price:v=>price=v,result:v=>result=v,hold:v=>hold=v};
}
test('private host only permits exact compatible read/estimate, no raw quote token or mutation',async()=>{
 const f=fixture();await f.b.open();assert.equal(f.out.at(-1).kind,'ready');
 await f.b.command('1','estimate','engine','level3');assert.equal(f.calls.length,0);
 await f.b.command('2','pay','engine','level1');assert.equal(f.calls.length,0);
 await f.b.command('3','estimate','engine','level1');assert.deepEqual(f.calls[0],[f.p,f.id,'engine','level1']);
 assert.equal(f.out.at(-1).kind,'estimated');assert.ok(!JSON.stringify(f.out).includes(f.qid));assert.ok(!JSON.stringify(f.out).includes(f.id));
 await f.b.command('3','estimate','engine','level1');assert.equal(f.calls.length,1);
 await f.b.command('4','cancel');assert.equal(f.out.at(-1).kind,'ready');assert.deepEqual(f.calls[1],['refresh']);assert.equal(f.calls.length,2);
});
test('changed price or stale result clears prior actionable estimate; explicit refresh and no automatic retry',async()=>{
 const f=fixture();await f.b.open();f.price('26');await f.b.command('1','estimate','engine','level1');assert.equal(f.out.at(-1).kind,'stale');
 await f.b.command('2','estimate','engine','level1');assert.equal(f.calls.length,1);await f.b.command('3','refresh');assert.equal(f.out.at(-1).kind,'ready');
 f.result('insufficient');await f.b.command('4','estimate','engine','level1');assert.equal(f.out.at(-1).kind,'insufficient');
});
test('late result on selected identity loss or close cannot reopen screen',async()=>{
 const f=fixture();await f.b.open();let release;f.hold(new Promise(r=>release=r));const work=f.b.command('1','estimate','engine','level1');
 f.lose();await f.b.command('2','close');release();await work;assert.equal(f.out.at(-1).kind,'closed');assert.equal(f.out.filter(x=>x.kind==='estimated').length,0);
});
