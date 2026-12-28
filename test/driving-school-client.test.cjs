'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const install=require('../client_packages/regal/driving-school-client');
const token='a'.repeat(32),next='b'.repeat(32),point={x:8,y:0,z:30,dimension:3};
function fixture(){
  const events=new Map(),blips=[];let time=1000;
  const local={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},dimension:3},mp={players:{local},events:{add:(k,v)=>events.set(k,v)},
    Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},blips:{exists:b=>blips.includes(b)&&!b.destroyed,new:(_,position)=>{
      const b={position,handle:1,route:false,destroyed:false,setRoute(v){this.route=v;},destroy(){this.destroyed=true;}};
      blips.push(b);return b;
    }}};
  const sample=install(mp,()=>time);
  const event=(code,attempt=token,seq=1,p=point)=>events.get('regal:school:state')(JSON.stringify({code,attempt,seq,point:p}));
  const select=()=>events.get('regal:characters:state')(JSON.stringify({status:'selected'}));
  return {mp,events,blips,local,sample,event,select,advance:ms=>{time+=ms;}};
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

test('checkpoint replacement waits for the exact old blip to disappear after a throwing native destroy',()=>{
 const f=fixture();f.select();f.event('ready');f.sample();
 const old=f.blips[0],destroy=old.destroy;
 let tries=0;old.destroy=function(){if(++tries===1)throw Error('native destroy failed');destroy.call(this);};
 f.event('active',token,2,{...point,x:33});f.sample();
 assert.equal(old.route,false);assert.equal(old.destroyed,false);assert.equal(f.blips.length,1);
 f.advance(250);f.sample();assert.equal(tries,2);assert.equal(old.destroyed,true);
 assert.equal(f.blips.length,2);assert.equal(f.blips[1].position.x,33);assert.equal(f.blips[1].route,true);
});

test('native no-op retirement remains fenced through reset; bounded writes and foreign marker untouched',()=>{
 const f=fixture();f.select();f.event('ready');f.sample();
 const old=f.blips[0];let tries=0;old.destroy=()=>{tries++;};
 const foreign=f.mp.blips.new(1,{x:888,y:888,z:888});foreign.setRoute(true);
 f.events.get('regal:auth:open')();f.select();f.event('ready',next,1,{...point,x:33});f.sample();
 assert.equal(f.blips.length,2);assert.equal(old.route,false);
 for(let i=0;i<6;i++){f.advance(250);f.sample();}
 assert.equal(tries,3);assert.equal(f.blips.length,2);assert.equal(foreign.destroyed,false);assert.equal(foreign.route,true);
 old.destroyed=true;f.advance(1000);f.sample();
 assert.equal(f.blips.length,3);assert.equal(f.blips[2].route,true);
});

test('cleanup ticks without a present exam and never toggles a not-yet-loaded blip',()=>{
 const f=fixture();f.select();f.event('ready');f.sample();
 const old=f.blips[0];old.handle=0;let toggles=0,tries=0;
 old.setRoute=()=>{toggles++;};old.destroy=function(){if(++tries===1)throw Error('destroy pending');this.destroyed=true;};
 f.event('clear',token,2);assert.equal(toggles,0);assert.equal(old.destroyed,false);
 f.advance(250);f.sample();assert.equal(old.destroyed,true);assert.equal(toggles,0);assert.equal(f.blips.length,1);
});

test('no school route created when exact pool presence cannot be verified',()=>{
 const f=fixture();f.select();f.mp.blips.exists=undefined;f.event('ready');f.sample();assert.equal(f.blips.length,0);
});

test('uncertain pool read defers native writes, then reconciles a destroy that succeeded before throwing',()=>{
 const f=fixture();f.select();f.event('ready');f.sample();
 const old=f.blips[0],exists=f.mp.blips.exists;
 let uncertain=true,writes=0;
 f.mp.blips.exists=b=>{if(uncertain)throw Error('pool unavailable');return exists(b);};
 old.destroy=function(){writes++;this.destroyed=true;throw Error('late native failure');};
 f.event('active',token,2,{...point,x:33});f.sample();
 assert.equal(writes,0);assert.equal(f.blips.length,1);
 uncertain=false;f.advance(250);f.sample();assert.equal(writes,1);
 assert.equal(old.destroyed,true);assert.equal(f.blips.length,2);assert.equal(f.blips[1].route,true);
});
