'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const client=require('../client_packages/regal/inventory-client');
const {install}=require('../packages/rp/inventory');

test('I toggles only the owned inventory and never requests it while typing or in another menu',()=>{
 const events={},out=[],seen=[];
 let key,visible=false,other=false,t=0;
 const local={isTypingInTextChat:false};
 const mp={events:{add:(k,f)=>events[k]=f,callRemote:(...v)=>out.push(v)},keys:{bind(n,down,f){assert.equal(n,0x49);assert.equal(down,false);key=f;}},
  game:{ui:{isPauseMenuActive:()=>false}},players:{local},gui:{cursor:{get visible(){return visible;},show(_,v){visible=v;}}},
  browsers:{new(){const b={destroyed:false,destroy(){this.destroyed=true;}};seen.push(b);return b;}}};
 client(mp,()=>{},()=>other,()=>t);
 local.isTypingInTextChat=true;key();local.isTypingInTextChat=false;
 other=true;key();other=false;
 visible=true;key();visible=false;
 assert.deepEqual(out,[]);
 key();key();assert.deepEqual(out,[['regal:inventory:requestOpen']]);
 events['regal:inventory:open']();
 assert.equal(visible,true);assert.equal(seen.length,1);
 assert.equal(out[1][0],'regal:inventory:read');
 key();assert.equal(seen[0].destroyed,true);assert.equal(visible,false);
 t+=600;key();assert.deepEqual(out[2],['regal:inventory:requestOpen']);assert.equal(out.length,3);
});
test('inventory open hotkey uses the existing selected ownership and a bounded server open',()=>{
 const events={},cmd={},results=[];
 const p={call:(...v)=>results.push(v)},mp={events:{add:(k,f)=>events[k]=f,addCommand:(k,f)=>cmd[k]=f}};
 let ctx=null,t=0,hint=0;
 install(mp,{getContext:()=>ctx,getInventory:async()=>({}),now:()=>t,onNotSelected:()=>hint++});
 const key=events['regal:inventory:requestOpen'];
 key(p);assert.equal(hint,1);assert.deepEqual(results,[]);
 ctx={owner:'mine',characterId:'4'};
 key(p,55);assert.deepEqual(results,[]);
 key(p);key(p);assert.deepEqual(results,[['regal:inventory:open',[]]]);
 assert.equal(cmd.inv,undefined);t+=900;key(p);assert.equal(results.length,2);
});
