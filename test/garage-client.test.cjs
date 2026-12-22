'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const install=require('../client_packages/regal/garage-client');
const P='regal:garage:',U='regal:garageUI:';
function fixture(){
  const ev=new Map(),keys=new Map(),sent=[],views=[],timers=new Map(),locks=[];
  let now=1000,id=0,open=false;
  const local={health:100,vehicle:null,dimension:0,position:{x:1,y:2,z:3},isTypingInTextChat:false};
  const mp={events:{add:(k,v)=>ev.set(k,v),callRemote:(...a)=>sent.push(a)},keys:{bind:(k,down,f)=>keys.set(k,f)},players:{local},
    game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor:{visible:false,show(a){this.visible=a;}}},
    browsers:{new(url){const view={url,calls:[],destroyed:false,call:(...a)=>view.calls.push(a),destroy:()=>{view.destroyed=true;}};views.push(view);return view;}}};
  const near=install(mp,(name,yes)=>{locks.push([name,yes]);},()=>open,()=>now,{
    set:(cb,ms)=>{timers.set(++id,{cb,ms});return id;},clear:id=>timers.delete(id)
  });
  const fire=(k,...a)=>ev.get(k)?.(...a),step=(ms)=>{now+=ms;for(const [id,t] of [...timers])if(t.ms<=ms&&timers.has(id)){timers.delete(id);t.cb();}};
  return {fire,key:()=>keys.get(0x47)(),near,local,views,locks,sent,step,mp,lock:x=>{open=x;}};
}
const point=JSON.stringify({x:1,y:2,z:3,dimension:0});
const page=JSON.stringify({status:'ready',vehicles:[{id:'4',model:'blista',label:'Blista',state:'stored'}],nextCursor:null});
test('does not open or send without a same-dimension server point and native open confirmation',()=>{
  const f=fixture();f.key();assert.deepEqual(f.sent,[]);
  f.fire(P+'point',point);assert.equal(f.near(),true);
  f.local.dimension=1;f.key();assert.deepEqual(f.sent,[]);
  f.local.dimension=0;f.lock(true);f.key();assert.deepEqual(f.sent,[]);
  f.lock(false);f.key();assert.deepEqual(f.sent,[[P+'requestOpen']]);assert.equal(f.views.length,0);
  f.fire(P+'open');assert.equal(f.views.length,1);assert.equal(f.views[0].url,'http://package/regal/garage/index.html');
});
test('buffers snapshot until CEF ready, rejects stale responses and sends actions only for server rows',()=>{
  const f=fixture();f.fire(P+'point',point);f.key();f.fire(P+'open');
  const list=f.sent[1];assert.equal(list[0],P+'list');
  f.fire(P+'snapshot','wrong',page);assert.equal(f.views[0].calls.length,0);
  f.fire(P+'snapshot',list[1],page);assert.equal(f.views[0].calls.length,0);
  f.fire(U+'ready');assert.equal(f.views[0].calls[0][0],U+'state');
  f.fire(U+'action','spawn','5','0');assert.equal(f.sent.length,2);
  f.fire(U+'action','spawn','4','0');f.step(1200);
  const action=f.sent[2];assert.equal(action[0],P+'spawn');assert.equal(action[2],'4');
  f.fire(P+'result',action[1],'spawned');f.step(1200);
  assert.equal(f.sent[3][0],P+'list');
  f.fire(U+'close');const v=f.views[0];assert.equal(v.destroyed,true);
  f.fire(P+'snapshot',f.sent[3][1],page);assert.equal(v.calls.length,1);
  assert.deepEqual(f.locks,[['garage',true],['garage',false]]);
});
test('loading failure and replacement modal clear focus, and point is cleared at login',()=>{
  const f=fixture();f.fire(P+'point',point);f.key();f.fire(P+'open');
  f.fire('browserLoadingFailed',f.views[0]);assert.equal(f.mp.gui.cursor.visible,false);
  f.fire('regal:auth:open');assert.equal(f.near(),false);
});
