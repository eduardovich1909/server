'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {install}=require('../packages/rp/inventory');
test('backpack commands are opt-in, tied to the open owned character, and never trust client item or quantity',async()=>{
  let ctx={owner:'owner',characterId:'1'}, now=0;
  const make=(flag)=>{
    const prefix='regal:inventory:', events={},ops=[];
    const p={health:99,call(name,args){if(name===prefix+'state')this.view=JSON.parse(args[0]);}};
    const service={
      snapshot:async()=>({version:'3',items:[],backpack:{equipped:true,items:[],claimAvailable:false}}),
      claimBag:async(owner,id)=>{ops.push(['claim',owner,id]);return {code:'granted'};},
      bag:async(owner,id,action,key,v,args,active)=>{assert.ok(active());ops.push([owner,id,action,key,v,args]);return {code:'moved'};}
    };
    install({events:{add:(k,f)=>events[k]=f,addCommand(){}}},{
      getContext:()=>ctx,getInventory:async()=>service,allowBackpack:flag,now:()=>now
    });
    return {f:(name,...args)=>events[prefix+name]?.(p,...args),has:name=>Boolean(events[prefix+name]),ops,p};
  };
  const off=make(false);assert.equal(off.has('bagMove'),false);assert.equal(off.has('claimBag'),false);
  const a=make(true);
  await a.f('bagMove','try','3','personal',2,'backpack',1);
  assert.deepEqual(a.ops,[]);
  a.f('requestOpen');await a.f('read','read1');
  assert.equal(a.p.view.canBackpack,true);
  assert.equal(a.p.view.canMove,undefined);
  await a.f('bagMove','try','3','personal',2,'backpack',31);
  await a.f('claimBag','q','field_backpack',9);
  assert.deepEqual(a.ops,[]);
  await a.f('bagMove','m1','3','personal',2,'backpack',30);
  assert.deepEqual(a.ops,[['owner','1','bagMove','m1','3',['personal',2,'backpack',30]]]);
  assert.equal(a.p.view.outcome,'moved');
  await a.f('claimBag','c1');
  assert.deepEqual(a.ops.at(-1),['claim','owner','1']);
  now+=200;a.p.health=0;
  await a.f('stow','no','3',5);assert.equal(a.p.view.outcome,'unavailable');
  ctx={owner:'sibling',characterId:'2'};a.p.health=99;
  await a.f('wear','w1','3',3);assert.equal(a.ops.length,2);
});
