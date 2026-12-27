'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const install=require('../client_packages/regal/driving-school-client');
const token='a'.repeat(32),next='b'.repeat(32),point={x:8,y:0,z:30,dimension:3};
function fixture(){
  const events=new Map(),blips=[];let time=1000;
  const local={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},dimension:3},mp={players:{local},events:{add:(k,v)=>events.set(k,v)},
    Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},blips:{new:(_,position)=>{
      const b={position,handle:1,route:false,destroyed:false,setRoute(v){this.route=v;},destroy(){this.destroyed=true;}};
      blips.push(b);return b;
    }}};
  const sample=install(mp,()=>time);
  const event=(code,attempt=token,seq=1,p=point)=>events.get('regal:school:state')(JSON.stringify({code,attempt,seq,point:p}));
  const select=()=>events.get('regal:characters:state')(JSON.stringify({status:'selected'}));
  return {events,blips,local,sample,event,select,advance:ms=>{time+=ms;}};
}
test('only authenticated confirmed native points get a route; checkpoint replaces old blip and stale clear cannot remove a newer route',()=>{
  const f=fixture();f.event('ready');f.sample();assert.equal(f.blips.length,0);
  f.select();f.event('ready');f.sample();assert.equal(f.blips[0].route,true);assert.equal(f.blips[0].position.x,8);
  f.event('active',token,2,{...point,x:33});f.sample();
  assert.equal(f.blips[0].destroyed,true);assert.equal(f.blips[1].position.x,33);
  f.event('ready',next,3,{...point,x:58});f.sample();
  f.event('clear',token,4);f.sample();assert.equal(f.blips[2].destroyed,false);
  f.event('clear',next,5);f.sample();assert.equal(f.blips[2].destroyed,true);
  f.event('active',next,4);f.sample();assert.equal(f.blips.length,3);
});
test('native route is removed on lost heartbeat, dimension/death or auth reset; invalid coordinates never create a route',()=>{
  const f=fixture();f.select();
  f.event('ready',token,1,{...point,x:Infinity});f.sample();assert.equal(f.blips.length,0);
  f.event('ready',token,2);f.sample();assert.equal(f.blips.length,1);
  f.advance(6001);f.sample();assert.equal(f.blips[0].destroyed,true);
  f.event('ready',next,3);f.sample();f.local.dimension=4;f.sample();assert.equal(f.blips[1].destroyed,true);
  f.local.dimension=3;f.event('ready',next,4);f.sample();f.local.health=0;f.sample();assert.equal(f.blips[2].destroyed,true);
  f.local.health=100;f.event('ready',next,5);f.sample();f.events.get('regal:auth:open')();assert.equal(f.blips[3].destroyed,true);
});
test('method-only live native route; dead and missing native proof remove exact owned blip',()=>{
 const f=fixture();delete f.local.health;f.local.getHealth=()=>100;f.local.isDead=()=>false;
 f.select();f.event('ready');f.sample();assert.equal(f.blips[0]?.route,true);
 f.local.isDead=()=>true;f.sample();assert.equal(f.blips[0].destroyed,true);
 f.local.isDead=undefined;f.event('ready',next,2);f.sample();assert.equal(f.blips.length,1);
});

test('death or respawn clears the live school route immediately and ignores delayed ready for the retired attempt',()=>{
 for(const name of ['playerDeath','playerSpawn']){
  const f=fixture();f.select();f.event('ready');f.sample();
  assert.equal(f.blips[0].route,true);
  f.events.get(name)?.({health:0});assert.equal(f.blips[0].destroyed,false,'foreign lifecycle does not own route');
  // A fast death/respawn can retain live-looking health between render ticks.
  f.events.get(name)?.(f.local);assert.equal(f.blips[0].destroyed,true);
  f.event('ready',token,2);f.sample();assert.equal(f.blips.length,1);
  f.event('clear',token,3);f.sample();
  f.event('ready',next,4);f.sample();assert.equal(f.blips.length,2);assert.equal(f.blips[1].route,true);
 }
});

test('clear arriving before the first ready fences delayed route, but a foreign clear cannot retire a current attempt',()=>{
 const f=fixture();f.select();
 f.events.get('playerSpawn')(f.local);
 f.event('clear',token,2);f.event('ready',token,1);f.sample();
 assert.equal(f.blips.length,0,'server cleared an unseen attempt before its old ready arrived');
 f.event('ready',token,3);f.sample();assert.equal(f.blips.length,0,'retired attempt cannot revive through delayed heartbeat');
 f.event('ready',next,4);f.sample();assert.equal(f.blips.length,1);
 f.event('clear',token,5);f.sample();assert.equal(f.blips[0].destroyed,false);
 f.event('active',next,6,{...point,x:33});f.sample();assert.equal(f.blips[1].position.x,33);
 f.event('clear',next,7);assert.equal(f.blips[1].destroyed,true);
 f.events.get('regal:characters:open')();f.select();
 f.event('ready',token,1);f.sample();assert.equal(f.blips.length,3,'new generation may start fresh sequence');
});
