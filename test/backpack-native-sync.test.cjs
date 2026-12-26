'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createBackpackVisual}=require('../packages/rp/inventory/backpack-visual');
const epoch='a'.repeat(32),other='b'.repeat(32),ctx={owner:'fixture',characterId:'4'};
const frame=(version,equipped)=>({version,equipped});
test('durable equipped state publishes only scoped cosmetic instruction even if server readback is empty',()=>{
 const p={model:123,getClothes:()=>({drawable:0,texture:0,palette:0}),setClothes(){}};
 let active=ctx;const sent=[];
 const adapter=createBackpackVisual({getContext:()=>active,read:async()=>null,modelHash:123,
   publish:(player,id,show)=>sent.push([player,id,show])});
 adapter.observe(p,'5',frame('1',true));assert.equal(sent.length,0);
 adapter.observe(p,'4',frame('1',true));assert.deepEqual(sent,[[p,'4',true]]);
 adapter.observe(p,'4',frame('0',false));assert.equal(sent.length,1);
 p.getClothes=()=>({drawable:32,texture:1,palette:0});
 adapter.reconcile(p,'4');assert.deepEqual(sent.at(-1),[p,'4',false]);
 p.getClothes=()=>({drawable:32});adapter.reconcile(p,'4');assert.deepEqual(sent.at(-1),[p,'4',false]);
 adapter.observe(p,'4',frame('2',false));assert.deepEqual(sent.at(-1),[p,'4',false]);
 active=null;adapter.reconcile(p,'4');assert.equal(sent.length,4);
});
test('client startup installs a private visual receiver, preserves exact ownership and never sends requests',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const handlers=new Map(),calls=[],remote=[];let slot=[0,0,0],time=1000;
 const p={handle:42,model:123,getHealth:()=>100,isDead:()=>false,
  getDrawableVariation:()=>slot[0],getTextureVariation:()=>slot[1],getPaletteVariation:()=>slot[2],
  getNumberOfDrawableVariations:()=>111,getNumberOfTextureVariations:()=>10,isComponentVariationValid:()=>true,
  setComponentVariation:(component,...v)=>{calls.push([component,...v]);slot=v;}};
 const mp={events:{add(k,f){handlers.set(k,[...(handlers.get(k)||[]),f]);},callRemote:(...v)=>remote.push(v)},players:{local:p},game:{joaat:()=>123},gui:{cursor:{visible:false},chat:{}}};
 class Clock extends Date{static now(){return time;}}
 const sandbox={mp,Date:Clock,setTimeout:()=>1,clearTimeout(){}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/index.js'),'utf8'),sandbox);
 const emit=(k,...args)=>{for(const f of handlers.get(k)||[])f(...args);};
 const select=e=>emit('regal:characters:state',JSON.stringify({status:'selected',characterId:'4',backpackVisualEpoch:e}));
 const state=(e,sequence,show)=>emit('regal:backpackVisual:state',JSON.stringify({epoch:e,sequence,show}));
 assert.ok(handlers.has('regal:backpackVisual:state'),'actual generated runtime must install receiver');
 state(epoch,1,true);assert.equal(calls.length,0);
 select(epoch);state(other,1,true);assert.equal(calls.length,0);
 state(epoch,1,true);emit('render');assert.deepEqual(calls,[[5,53,9,0]]);
 state(epoch,1,false);emit('render');assert.equal(calls.length,1);
 state(epoch,2,false);emit('render');assert.deepEqual(calls.at(-1),[5,0,0,0]);
 assert.ok(!remote.some(r=>r[0].includes('backpackVisual')));
});
test('selected capability is opaque per connection and absent without active visual profile',async()=>{
 const {install}=require('../packages/rp/characters/session');
 function build(enabled){
  const events=new Map(),output=[];const player={id:1,call:(name,args)=>output.push([name,...args])};
  const store={select:async()=>({id:'4'})};
  const flow=install({events:{add:(k,f)=>events.set(k,f)}},async()=>store,()=>{},()=>1000,()=>ctx.owner,{backpackVisualEnabled:enabled});
  return {events,output,player,flow};
 }
 for(const enabled of [false,true]){
  const b=build(enabled);b.flow.ready(b.player);
  assert.equal(b.flow.selectedBackpackVisual?.(b.player),null);
  await b.events.get('regal:characters:select')(b.player,'choose','4');
  const selected=JSON.parse(b.output.at(-1)[1]);assert.equal(selected.status,'selected');
  if(enabled){
   assert.match(selected.backpackVisualEpoch,/^[a-f0-9]{32}$/);
   assert.deepEqual(b.flow.selectedBackpackVisual(b.player),{characterId:'4',epoch:selected.backpackVisualEpoch});
   assert.equal(b.flow.publishBackpackVisual(b.player,'5',true),false);
   assert.equal(b.flow.publishBackpackVisual(b.player,'4',true),true);
   assert.deepEqual(JSON.parse(b.output.at(-1)[1]),{epoch:selected.backpackVisualEpoch,sequence:1,show:true});
   assert.equal(b.flow.publishBackpackVisual(b.player,'4',false),true);
   assert.deepEqual(JSON.parse(b.output.at(-1)[1]),{epoch:selected.backpackVisualEpoch,sequence:2,show:false});
   b.events.get('playerQuit')(b.player);assert.equal(b.flow.selectedBackpackVisual(b.player),null);assert.equal(b.flow.publishBackpackVisual(b.player,'4',true),false);
   b.flow.ready(b.player);await b.events.get('regal:characters:select')(b.player,'choose','4');
   assert.notEqual(JSON.parse(b.output.at(-1)[1]).backpackVisualEpoch,selected.backpackVisualEpoch);
  }else assert.equal(selected.backpackVisualEpoch,undefined);
 }
});
function localFixture(){
 let clock=1000,slot=[0,0,0];const events=new Map(),calls=[];
 const p={handle:42,model:123,getHealth:()=>100,isDead:()=>false,getDrawableVariation:()=>slot[0],getTextureVariation:()=>slot[1],getPaletteVariation:()=>slot[2],
   getNumberOfDrawableVariations:()=>111,getNumberOfTextureVariations:()=>10,isComponentVariationValid:()=>true,
   setComponentVariation:(c,...v)=>{calls.push([c,...v]);slot=v;}};
 const mp={players:{local:p},game:{joaat:()=>123},events:{add:(k,f)=>events.set(k,f),callRemote:()=>assert.fail('no visual remote request')}};
 const install=require('../client_packages/regal/backpack-native-sync');install(mp,()=>clock);
 const emit=(k,...args)=>events.get(k)?.(...args);
 const select=e=>emit('regal:characters:state',JSON.stringify({status:'selected',characterId:'4',backpackVisualEpoch:e}));
 const state=(e,sequence,show)=>emit('regal:backpackVisual:state',JSON.stringify({epoch:e,sequence,show}));
 return {p,mp,calls,select,state,emit,slot:()=>slot,setSlot:v=>slot=v,advance:n=>{clock+=n;emit('render');}};
}
test('native death retires local ownership but same authenticated epoch can render after real respawn',()=>{
 const f=localFixture();f.select(epoch);f.state(epoch,1,true);assert.deepEqual(f.slot(),[53,9,0]);
 f.p.getHealth=()=>0;f.emit('playerDeath');f.setSlot([0,0,0]);f.p.handle++;f.p.getHealth=()=>100;
 f.state(epoch,2,true);assert.deepEqual(f.slot(),[53,9,0]);assert.equal(f.calls.length,2);
});
test('failed stow retains exact ownership for bounded retry, never overwrites a foreign replacement',()=>{
 const f=localFixture();f.select(epoch);f.state(epoch,1,true);const set=f.p.setComponentVariation;
 f.p.setComponentVariation=()=>{};f.state(epoch,2,false);assert.deepEqual(f.slot(),[53,9,0]);
 f.p.setComponentVariation=set;f.advance(250);assert.deepEqual(f.slot(),[0,0,0]);
 f.state(epoch,3,true);f.p.setComponentVariation=()=>{};f.state(epoch,4,false);
 f.setSlot([32,1,0]);f.p.setComponentVariation=set;f.advance(250);assert.deepEqual(f.slot(),[32,1,0]);
});
test('unavailable valid candidate, unknown slot and foreign accessories never authorize native writes',()=>{
 for(const bad of [f=>f.p.isComponentVariationValid=()=>false,f=>f.p.getTextureVariation=()=>undefined,f=>f.p.model=456,f=>f.setSlot([32,1,0])]){
  const f=localFixture();f.select(epoch);bad(f);f.state(epoch,1,true);for(let i=0;i<20;i++)f.advance(250);
  assert.equal(f.calls.length,0);
 }
});
test('silent setter is bounded and subsequent delayed match is not owned; stale epoch and actor replacement are denied',()=>{
 const f=localFixture();f.select(epoch);let attempts=0;f.p.setComponentVariation=()=>attempts++;
 f.state(epoch,1,true);for(let i=0;i<20;i++)f.advance(250);assert.equal(attempts,3);
 f.setSlot([53,9,0]);f.state(epoch,2,false);assert.equal(attempts,3);
 f.emit('regal:auth:open');f.select(other);f.setSlot([0,0,0]);f.state(epoch,99,true);assert.equal(attempts,3);
 f.state(other,1,true);f.p.handle++;f.advance(250);assert.equal(attempts,4);
});
