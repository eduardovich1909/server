'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/inventory-client');
const NS='regal:inventory:',UI='regal:inventoryUI:';
function fixture(){
 let time=1000;const handlers=new Map(),requests=[],logs=[],delivered=[];
 const p={handle:42,model:123,getHealth:()=>100,isDead:()=>false,
   getDrawableVariation:()=>0,getTextureVariation:()=>0,getPaletteVariation:()=>0,
   getNumberOfDrawableVariations:()=>100,getNumberOfTextureVariations:()=>10,isComponentVariationValid:()=>true,
   setComponentVariation:()=>assert.fail('diagnostic must not write clothes')};
 const mp={players:{local:p},game:{joaat:()=>123},console:{logInfo:(s,save,asyncSave)=>{assert.equal(save,false);assert.equal(asyncSave,false);logs.push(JSON.parse(s.slice(s.indexOf('{'))));}},
   events:{add:(k,v)=>handlers.set(k,v),callRemote:(...args)=>requests.push(args)},gui:{cursor:{visible:false,show(){}}},
   browsers:{new:()=>({destroy(){},call:(name,raw)=>delivered.push(JSON.parse(raw))})}};
 install(mp,()=>{},()=>false,()=>time);
 const emit=(k,...a)=>handlers.get(k)?.(...a);
 const select=(id='1')=>emit('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));
 const open=()=>{emit(NS+'open');emit(UI+'ready');};
 const ready=(patch={},key=requests.at(-1)[1])=>emit(NS+'state',JSON.stringify({requestId:key,status:'ready',items:[],version:'1',canBackpack:true,backpack:{equipped:true,items:[]},...patch}));
 const close=()=>emit(UI+'close');
 return {p,mp,emit,select,open,ready,close,requests,logs,delivered,advance:n=>time+=n};
}
test('actual accepted inventory read emits local read-only empty component diagnostic, no remote action or secret',()=>{
 const f=fixture();f.select();f.open();try{
   const key=f.requests.at(-1)[1];f.ready({},'wrong');assert.equal(f.logs.length,0);
   f.ready();assert.deepEqual(f.logs,[{code:'empty',component:5,modelMatch:true,slot:{drawable:0,texture:0,palette:0},drawableCount:100,textureCount:10,candidateValid:true}]);
   f.ready({},key);assert.equal(f.logs.length,1);assert.equal(f.requests.length,1);assert.equal(f.delivered.length,1);
   assert.ok(!JSON.stringify(f.logs).includes(key));assert.ok(!JSON.stringify(f.logs).includes('42'));
 }finally{f.close();}
});
test('native model, missing/getter failure, invalid tuple/candidate, occupied and matching classified without writing',()=>{
 const cases=[
   [p=>p.model=456,'modelMismatch'],
   [p=>p.getTextureVariation=undefined,'nativeUnavailable'],
   [p=>p.getDrawableVariation=()=>-1,'nativeUnavailable'],
   [p=>p.isComponentVariationValid=()=>false,'invalidCandidate'],
   [p=>p.getNumberOfDrawableVariations=()=>53,'invalidCandidate'],
   [p=>p.getDrawableVariation=()=>32,'occupied'],
   [p=>{p.getDrawableVariation=()=>53;p.getTextureVariation=()=>9;},'matching']
 ];
 for(const [modify,code] of cases){const f=fixture();modify(f.p);f.select();f.open();try{f.ready();assert.equal(f.logs.at(-1)?.code,code);}finally{f.close();}}
});
test('no selected proof, invalid inventory proof, changed native entity/model or identity suppress diagnostics',()=>{
 for(const mode of ['unselected','unverified','stowed','changed-handle','changed-identity','changed-player','changed-model','auth-reset']){
  const f=fixture();if(mode!=='unselected')f.select();f.open();try{
   if(mode==='changed-handle')f.p.handle++;
   if(mode==='changed-identity')f.select('2');
   if(mode==='changed-player')f.mp.players.local={...f.p};
   if(mode==='changed-model')f.p.model=456;
   if(mode==='auth-reset')f.emit('regal:auth:open');
   if(mode==='unverified')f.ready({canBackpack:false});else if(mode==='stowed')f.ready({backpack:{equipped:false,items:[]}});else f.ready();
   assert.equal(f.logs.length,0,mode);
  }finally{f.close();}
 }
});
test('diagnostics deduplicate and rate-limit across ready responses/reopen; no timer or mutation',()=>{
 const f=fixture();f.select();
 function cycle(){f.open();try{f.ready();}finally{f.close();}}
 cycle();f.advance(1500);cycle();assert.equal(f.logs.length,1);
 f.p.getDrawableVariation=()=>32;cycle();assert.equal(f.logs.length,1);
 f.advance(1000);cycle();assert.equal(f.logs.at(-1).code,'occupied');
 for(let i=0;i<30;i++){f.advance(1000);f.p.getDrawableVariation=()=>i%2?0:32;cycle();}
 assert.ok(f.logs.length<=8);
 f.advance(60001);cycle();assert.ok(f.logs.length<=9);
});
test('native entity change while reading tuple, unavailable console, and throwing getter cannot leak raw data',()=>{
 const a=fixture();a.select();a.open();try{
  a.p.getTextureVariation=()=>{a.p.handle++;return 0;};a.ready();assert.equal(a.logs.length,0);
 }finally{a.close();}
 const b=fixture();b.select();b.open();try{
  b.p.getDrawableVariation=()=>{throw Error('private error');};b.ready();
  assert.equal(b.logs.at(-1).code,'nativeUnavailable');assert.ok(!JSON.stringify(b.logs).includes('private error'));
 }finally{b.close();}
 const c=fixture();c.select();c.open();try{c.mp.console=undefined;c.ready();assert.equal(c.logs.length,0);assert.equal(c.delivered.length,1);}finally{c.close();}
});
