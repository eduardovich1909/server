'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');

test('client shows the pickup only near a valid point with free controls; one E sends no grant parameters',()=>{
  const install=require('../client_packages/regal/welcome-client');
  const ev={},out=[];
  let key,time=0;
  const local={position:{x:1,y:2,z:3},vehicle:null,dimension:0};
  const mp={events:{add:(k,f)=>ev[k]=f,callRemote:(...v)=>out.push(v)},players:{local},
    gui:{cursor:{visible:false},chat:{active:false}},game:{ui:{isPauseMenuActive:()=>false}},
    keys:{bind:(k,down,f)=>{assert.equal(k,0x45);assert.equal(down,false);key=f;}}};
  const nearby=install(mp,()=>time);
  assert.equal(nearby(),false);
  ev['regal:welcome:point']('{"x":1,"y":2,"z":3}');assert.equal(nearby(),true);
  mp.gui.cursor.visible=true;key();assert.equal(nearby(),false);assert.deepEqual(out,[]);
  mp.gui.cursor.visible=false;
  local.position.z=10;key();assert.deepEqual(out,[]);local.position.z=3;
  key();key();assert.deepEqual(out,[['regal:welcome:claim']]);
  time+=1200; mp.gui.chat.active=true;key();assert.equal(out.length,1);
  mp.gui.chat.active=false;
  ev['regal:welcome:point']('null');assert.equal(nearby(),false);key();
  assert.equal(out.length,1);
  ev['regal:welcome:point']('{"x":1,"y":2,"z":3}');
  ev['regal:characters:open']();assert.equal(nearby(),false);
});
