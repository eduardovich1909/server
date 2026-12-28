'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {options,install}=require('../packages/rp/admin/test-tools');
const env={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},cfg={bind:'127.0.0.1',announce:false,port:22005};
test('explicit private operator profile enables only ordinary primary test account',()=>{
 const profile={version:1,owner:'account:7',login:'test'};
 assert.deepEqual(options(env,cfg,()=>profile),profile);
 for(const [e,c,raw] of [[env,{...cfg,port:22205},profile],[{...env,REGAL_QA_DATABASE_URL:'x'},cfg,profile],[env,cfg,{...profile,owner:'account:7\n'}],[env,cfg,{...profile,login:'other'}],[env,cfg,{...profile,extra:true}],[env,cfg,null]])assert.equal(options(e,c,()=>raw),null);
});
function f(){const handlers=new Map(),events=[],p={id:1,health:100,dimension:0,position:{x:1,y:2,z:5},call:(n,a)=>events.push([n,a])},other={...p,id:2,call:()=>assert.fail('foreign grant')};let t=1000,scope={owner:'account:7',characterId:'1'},busy=false;
 const mp={events:{add:(k,v)=>handlers.set(k,v)},players:{at:i=>i===1?p:i===2?other:null,exists:x=>x===p||x===other},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z})}}};
 const g=install(mp,{profile:{version:1,owner:'account:7',login:'test'},getIdentity:x=>x===p?scope:{owner:'account:8',characterId:'2'},approve:async()=>!busy,now:()=>t,schedule:()=>0,cancel:()=>{}});
 return {p,other,g,events,advance:n=>t+=n,busy:v=>busy=v,change:()=>scope={...scope},fire:(name,x,...args)=>handlers.get('regal:testTools:'+name)(x,...args),last:()=>events.at(-1)};
}
test('F4 only authenticated selected test owner, bounded coordinates, one exact token, no vehicle, no stale teleport',async()=>{
 const x=f();await x.fire('teleport',x.other,10,20);assert.equal(x.events.length,0);
 await x.fire('teleport',x.p,Infinity,20);assert.equal(x.events.length,0);
 x.busy(true);await x.fire('teleport',x.p,10,20);assert.notEqual(x.last()?.[0],'regal:testTools:probe');x.busy(false);x.advance(1200);
 await x.fire('teleport',x.p,10,20);const [event,[token,px,py]]=x.last();assert.equal(event,'regal:testTools:probe');assert.deepEqual([px,py],[10,20]);assert.equal(x.g.blocks(x.p),true);
 await x.fire('ground',x.p,'wrong',40);assert.deepEqual(x.p.position,{x:1,y:2,z:5});await x.fire('ground',x.p,token,40);assert.deepEqual({...x.p.position},{x:10,y:20,z:41});assert.equal(x.g.blocks(x.p),false);
 await x.fire('ground',x.p,token,50);assert.equal(x.p.position.z,41);
});
test('F8 server-authorized bounded movement, no other account, changed selection cannot inherit movement',async()=>{
 const x=f();await x.fire('flight',x.other);assert.equal(x.events.length,0);
 await x.fire('flight',x.p);assert.equal(x.last()[0],'regal:testTools:flight');const [token]=x.last()[1];assert.equal(x.g.blocks(x.p),true);
 x.advance(150);await x.fire('move',x.p,token,100,0,0,false);assert.equal(x.p.position.x,1);
 x.advance(150);await x.fire('move',x.p,token,1,0,0,false);assert.ok(x.p.position.x>1&&x.p.position.x<=7);
 const before={...x.p.position};x.change();x.advance(150);await x.fire('move',x.p,token,1,0,0,false);assert.deepEqual({...x.p.position},before);assert.equal(x.g.blocks(x.p),false);
});

test('client F4/F8 bind only after server capability; ground uses exact native waypoint and cleanup',()=>{
 const events=new Map(),keys=new Map(),remote=[],calls=[];let t=1000;
 const p={handle:1,vehicle:null,nativeHealth:200,getHealth(){return this.nativeHealth},isDead:()=>false,freezePosition:v=>calls.push(['freeze',v])};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...a)=>remote.push(a)},keys:{bind:(k,d,f)=>keys.set(k,f),isDown:k=>k===0x57},players:{local:p},gui:{cursor:{visible:false},chat:{active:false,push(){}}},game:{ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false,isWaypointActive:()=>true,getWaypointBlipEnumId:()=>8,getFirstBlipInfoId:()=>4,getBlipInfoIdCoord:()=>({x:10,y:20})},streaming:{setFocusPosAndVel:(...x)=>calls.push(['focus',...x]),newLoadSceneStartSphere(){},isNewLoadSceneLoaded:()=>true,newLoadSceneStop:()=>calls.push(['sceneStop']),clearFocus:()=>calls.push(['clearFocus']),requestCollisionAtCoord(){}},gameplay:{getGroundZFor3dCoord:()=>42},cam:{getGameplayCamRot:()=>({x:0,z:0})}}};
 const moving=require('../client_packages/regal/test-tools-client')(mp,{now:()=>t});const ns='regal:testTools:',tok='a'.repeat(32);
 keys.get(0x73)();keys.get(0x77)();assert.deepEqual(remote,[]);
 events.get(ns+'available')();keys.get(0x73)();assert.deepEqual(remote.at(-1),[ns+'teleport',10,20]);
 events.get(ns+'probe')(tok,10,20);events.get('render')();assert.deepEqual(remote.at(-1),[ns+'ground',tok,42]);assert.equal(moving(),true);
 events.get(ns+'stop')(tok);assert.equal(moving(),false);assert.deepEqual(calls.slice(-3),[['sceneStop'],['clearFocus'],['freeze',false]]);
 t+=1200;keys.get(0x77)();assert.deepEqual(remote.at(-1),[ns+'flight']);events.get(ns+'flight')(tok);t+=150;events.get('render')();assert.equal(remote.at(-1)[0],ns+'move');assert.equal(remote.at(-1)[1],tok);assert.equal(remote.at(-1)[3],1);
 events.get(ns+'stop')(tok);assert.equal(moving(),false);
});
