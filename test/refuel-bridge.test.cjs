const test=require('node:test'),assert=require('node:assert/strict');
const {createRefuelBridge}=require('../client_packages/regal/refuel/bridge');
const {snapshot,bounds}=require('./refuel-view.test.cjs');
function fixture(s=snapshot){let t=1,valid=true,out=[],calls=[],payResult={code:'unknown'};const p={},identity={},token='a'.repeat(32),qid='b'.repeat(32),receipt={type:'Regular',quantityMl:4000,policyVersion:'v1',pricePerLitre:'21',capacityMl:5000,remainingMl:4500,cost:'84',balanceAfter:'16'};
const station={open:async()=>({code:'opened',sessionId:token,snapshot:s}),refresh:async()=>s,quote:async(...a)=>{calls.push(a);return {code:'quoted',quoteId:qid,type:'Regular',quantityMl:4000,policyVersion:'v1',pricePerLitre:'21',expectedCost:'84',eligible:true,purchaseEnabled:true,bounds,expiresAt:30001}},pay:async(...a)=>{calls.push(a);return payResult},recover:async(...a)=>{calls.push(a);return {code:'settled',receipt}},close:()=>{}};
const b=createRefuelBridge({station,player:p,identity:()=>valid?identity:null,now:()=>t,emit:s=>out.push(s)});return {b,p,out,calls,token,qid,setTime:n=>t=n,lose:()=>valid=false};}
test('exact trusted quote, pay once, read only recovery; no internal token in DTO',async()=>{const f=fixture();await f.b.open();assert.equal(f.out.at(-1).kind,'ready');await f.b.command('quote','Regular',4500);assert.equal(f.calls.length,0);await f.b.command('quote','Regular',4000);assert.equal(f.out.at(-1).kind,'quoted');assert.ok(!JSON.stringify(f.out).includes(f.qid));await f.b.command('pay','1');assert.equal(f.out.at(-1).kind,'unknown');await f.b.command('pay','1');assert.equal(f.calls.length,2);await f.b.command('recover','1');assert.equal(f.out.at(-1).kind,'settled');assert.deepEqual(f.calls[2],[f.p,f.qid]);});
test('expiry, unexpected arguments and context loss deny mutation',async()=>{const f=fixture();await f.b.open();await f.b.command('quote','Regular',4000);await f.b.command('pay','forged');assert.equal(f.calls.length,1);f.setTime(30001);await f.b.command('pay','1');assert.equal(f.out.at(-1).kind,'expired');assert.equal(f.calls.length,1);f.lose();await f.b.command('quote','Regular',4000);assert.equal(f.calls.length,1);});
test('late command cannot pay a replacement quote revision',async()=>{const f=fixture();await f.b.open();await f.b.command('quote','Regular',4000);await f.b.command('quote','Regular',4000);assert.equal(f.out.at(-1).quote.revision,'2');await f.b.command('pay','1');assert.equal(f.calls.length,2);await f.b.command('pay','2');assert.equal(f.calls.length,3);});
test('closed unknown can reopen only the same selected identity for explicit receipt recovery',async()=>{
  const f=fixture();await f.b.open();await f.b.command('quote','Regular',4000);await f.b.command('pay','1');
  f.b.close();assert.equal(f.out.at(-1).kind,'closed');assert.equal(await f.b.open(),true);
  assert.equal(f.out.at(-1).kind,'unknown');assert.equal(f.out.at(-1).snapshot,null);assert.equal(f.out.at(-1).quote.revision,'1');
  assert.equal(f.calls.length,2);await f.b.command('pay','1');assert.equal(f.calls.length,2);
  await f.b.command('recover','1');assert.equal(f.out.at(-1).kind,'settled');assert.deepEqual(f.calls[2],[f.p,f.qid]);
  await f.b.command('refresh');assert.equal(f.out.at(-1).kind,'ready');
});
test('unknown quote cannot be surfaced or recovered by a changed selected identity',async()=>{
  const f=fixture();await f.b.open();await f.b.command('quote','Regular',4000);await f.b.command('pay','1');f.b.close();f.lose();
  assert.equal(await f.b.open(),false);assert.equal(await f.b.command('recover','1'),false);
  assert.equal(f.calls.length,2);assert.equal(f.out.at(-1).kind,'closed');
});
test('old-policy ready snapshot displays actual tank, no quote or pay reaches station',async()=>{
 const old={...snapshot,quotePolicyVersion:'v2',fuels:snapshot.fuels.map(f=>({...f,canQuote:false,bounds:null}))};
 const f=fixture(old);assert.equal(await f.b.open(),true);
 assert.equal(f.out.at(-1).kind,'ready');assert.equal(f.out.at(-1).snapshot.quotePolicyVersion,'v2');
 assert.deepEqual(f.out.at(-1).snapshot.tank,old.tank);
 assert.equal(await f.b.command('quote','Regular',4000),false);
 assert.equal(await f.b.command('pay','1'),false);assert.deepEqual(f.calls,[]);
});
