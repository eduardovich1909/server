'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFleecaAvailabilityReceiver}=require('../client_packages/regal/fleeca/availability-client');
const {createFleecaClientOwner}=require('../client_packages/regal/fleeca/native-client');
const wire=(generation,sequence,available=true,patch={})=>JSON.stringify({version:1,available,generation,sequence,ttlMs:available?1500:0,...patch});
function fixture(){
 let time=1000,selection={},alive=true,paused=false,modal=null,globalAllowed=true;
 const p={getHealth:()=>alive?200:0,isDead:()=>!alive,vehicle:null,isTypingInTextChat:false};
 const cursor={visible:false,show(_,v){this.visible=v;}},requests=[],retired=[];
 const mp={players:{local:p},game:{ui:{isPauseMenuActive:()=>paused}},gui:{cursor},browsers:{new(){return {call(){},destroy(){this.destroyed=true;}};}}};
 const receiver=createFleecaAvailabilityReceiver(mp,{clientUiAccepted:true,getSelectedGeneration:()=>selection,controlsAllowed:()=>globalAllowed,now:()=>time});
 const get=()=>receiver.getAvailability(p,selection),receive=raw=>receiver.receive(p,selection,raw);
 const owner=()=>createFleecaClientOwner(mp,{clientUiAccepted:true,getSelectedGeneration:()=>selection,getAvailability:receiver.getAvailability,
 focusMenu:(n,v)=>{modal=v?n:null;},isMenuOpen:()=>modal!==null,ownsFocus:()=>modal==='fleeca',nextNonce:()=>String(requests.length+1).padStart(32,'0'),
 requestAdmission:n=>{requests.push(n);return true;},forwardReady:()=>true,forwardCommand:()=>true,onRetire:(...a)=>retired.push(a),now:()=>time});
 return {p,mp,receiver,get,receive,owner,requests,retired,advance:n=>time+=n,pause:v=>paused=v,globalControls:v=>globalAllowed=v,alive:v=>alive=v,selection:()=>selection,replace:()=>selection={}};
}
test('strict minimal wire, stable proof heartbeat, exact generation and sequence replay rejection',()=>{
 const f=fixture();for(const patch of [{owner:'x'},{ttlMs:1501},{version:2},{available:'true'},{generation:0},{sequence:1.5}])
  assert.equal(f.receive(wire(1,1,true,patch)),false);
 assert.equal(f.get(),null);assert.equal(f.receive(wire(1,1)),true);const proof=f.get();assert.ok(Object.isFrozen(proof));assert.deepEqual(proof,{});
 f.advance(500);assert.equal(f.receive(wire(1,2)),true);assert.equal(f.get(),proof);
 assert.equal(f.receive(wire(1,1)),false);assert.equal(f.get(),proof);
 assert.equal(f.receive(wire(1,3,false)),true);assert.equal(f.get(),null);
 assert.equal(f.receive(wire(1,4)),false);assert.equal(f.receive(wire(2,5)),true);assert.notEqual(f.get(),proof);
 assert.equal(f.receive(wire(1,6,false)),false);assert.ok(f.get());
});
test('TTL and technical clock rollback fail closed; late same-generation cannot revive old proof',()=>{
 const f=fixture();f.receive(wire(1,1));const a=f.get();f.advance(1499);assert.equal(f.get(),a);
 f.advance(1);assert.equal(f.get(),null);assert.equal(f.receive(wire(1,2)),false);
 assert.equal(f.receive(wire(2,3)),true);f.advance(-1);assert.equal(f.get(),null);f.advance(2);
 assert.equal(f.receive(wire(2,4)),false);assert.equal(f.receive(wire(3,5)),true);
});
test('scope replacement, pause, death and vehicle revoke; stale callback cannot bind a new auth scope',()=>{
 const f=fixture();f.receive(wire(1,1));const old=f.selection();f.replace();assert.equal(f.get(),null);
 assert.equal(f.receiver.receive(f.p,old,wire(2,2)),false);assert.equal(f.receive(wire(1,2)),false);
 assert.equal(f.receive(wire(2,3)),true);f.pause(true);assert.equal(f.get(),null);f.pause(false);assert.equal(f.receive(wire(2,4)),false);
 assert.equal(f.receive(wire(3,5)),true);f.alive(false);assert.equal(f.get(),null);f.alive(true);
 assert.equal(f.receive(wire(4,6)),true);f.p.vehicle={};assert.equal(f.get(),null);f.p.vehicle=null;
 assert.equal(f.receive(wire(4,7)),false);
});
test('actual closed owner consumes only fresh proof; late admission after revoke or replacement is rejected',()=>{
 const f=fixture(),owner=f.owner();assert.equal(owner.interaction(),null);f.receive(wire(1,1));
 const proof=owner.interaction(),a=owner.interact(proof);assert.ok(a);assert.deepEqual(f.requests,[a.nonce]);
 f.receive(wire(1,2));assert.equal(f.get(),proof);
 f.receive(wire(1,3,false));assert.equal(owner.pulse(),false);
 assert.equal(owner.admit(a.nonce,'a'.repeat(32)),null);assert.equal(f.retired.length,1);
 f.receive(wire(2,4));const b=owner.interact(owner.interaction());assert.ok(b);assert.notEqual(b.nonce,a.nonce);
 assert.equal(owner.admit(a.nonce,'a'.repeat(32)),null);
 const admitted=owner.admit(b.nonce,'b'.repeat(32));assert.ok(admitted);
 f.advance(1500);assert.equal(owner.pulse(),false);assert.equal(admitted.browser.destroyed,true);
 owner.dispose();f.receiver.dispose();
});
test('explicit local lifecycle revoke is exact; unavailable and malformed frames cannot create proof',()=>{
 const f=fixture();assert.equal(f.receive(wire(2,1)),false);assert.equal(f.receive(wire(1,1)),true);const a=f.get();
 assert.equal(f.receiver.invalidate(f.p,f.selection(),{}),false);assert.equal(f.get(),a);
 assert.equal(f.receiver.invalidate(f.p,f.selection(),a),true);assert.equal(f.get(),null);
 assert.equal(f.receive(wire(1,2)),false);assert.equal(f.receive(wire(2,3)),true);const b=f.get();
 assert.equal(f.receiver.invalidate(f.p,f.selection(),a),false);assert.equal(f.get(),b);
 f.alive(false);assert.equal(f.receive(wire(3,4)),false);f.alive(true);
 assert.equal(f.receive(wire(3,5)),false);assert.equal(f.receive(wire(4,6)),true);
 assert.equal(f.receiver.dispose(),true);assert.equal(f.get(),null);assert.equal(f.receive(wire(5,7)),false);
});
test('temporary pause and lost heartbeat only request a bounded fresh observation, never revive retired availability locally',()=>{
 const f=fixture();f.receive(wire(1,1));const first=f.get();f.pause(true);assert.equal(f.get(),null);assert.equal(f.receiver.refreshRequest(),null);
 f.advance(500);assert.equal(f.receive(wire(1,2)),false);f.pause(false);
 assert.equal(f.receiver.refreshRequest(),null,'must observe a new heartbeat after local control returns');
 f.advance(500);assert.equal(f.receive(wire(1,3)),false);assert.equal(f.get(),null);assert.equal(f.receiver.refreshRequest(),1);
 assert.equal(f.receiver.refreshRequest(),null);f.advance(999);assert.equal(f.receive(wire(1,4)),false);assert.equal(f.receiver.refreshRequest(),null);
 f.advance(1);assert.equal(f.receiver.refreshRequest(),1);f.advance(1000);assert.equal(f.receive(wire(1,5)),false);assert.equal(f.receiver.refreshRequest(),1);
 f.advance(1000);f.receive(wire(1,6));assert.equal(f.receiver.refreshRequest(),null,'three attempts, no loop');
 assert.equal(f.receive(wire(1,7,false)),true);assert.equal(f.receive(wire(2,8)),true);assert.notEqual(f.get(),first);assert.equal(f.receiver.refreshRequest(),null);
 f.advance(1500);assert.equal(f.get(),null);f.receive(wire(2,9));assert.equal(f.receiver.refreshRequest(),2);assert.equal(f.get(),null);
});
test('rearm cannot survive local selection, death, vehicle, explicit invalidation, clock rollback or server revocation',()=>{
 for(const lose of [f=>f.replace(),f=>f.alive(false),f=>{f.p.vehicle={};},f=>f.advance(-1),f=>f.receive(wire(1,3,false)),f=>f.receiver.reset()]){
  const f=fixture();f.receive(wire(1,1));f.pause(true);f.receiver.pulse();f.pause(false);f.advance(500);f.receive(wire(1,2));lose(f);
  assert.equal(f.receiver.refreshRequest(),null);f.alive(true);f.p.vehicle=null;f.advance(1000);f.receive(wire(1,4));assert.equal(f.receiver.refreshRequest(),null);assert.equal(f.get(),null);
 }
});
test('generation renewed by server while temporarily paused needs a fresh post-resume heartbeat',()=>{
 const f=fixture();f.receive(wire(1,1));f.pause(true);f.receiver.pulse();f.receive(wire(1,2,false));f.receive(wire(2,3));f.pause(false);
 assert.equal(f.receiver.refreshRequest(),null);f.advance(500);assert.equal(f.receive(wire(2,4)),false);assert.equal(f.receiver.refreshRequest(),2);assert.equal(f.get(),null);
});

test('global chat or native input owner blocks a hint even when player typing getter is false',()=>{
 const f=fixture();f.receive(wire(1,1));assert.ok(f.get());f.globalControls(false);assert.equal(f.get(),null);
 f.receive(wire(1,2));f.globalControls(true);assert.equal(f.receiver.refreshRequest(),null);
 f.advance(500);assert.equal(f.receive(wire(1,3)),false);assert.equal(f.receiver.refreshRequest(),1);assert.equal(f.get(),null);
});
