'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {options,install}=require('../packages/rp/jobs/directory');
const office={x:1,y:2,z:3,dimension:0,heading:90};
const env={REGAL_DELIVERY_OFFICE_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1:35432/regal_test',REGAL_DELIVERY_OFFICE_POINT:JSON.stringify(office)};
const config={bind:'127.0.0.1',announce:false};
test('office directory requires closed authenticated profile, enabled flag and explicit valid office',()=>{
 assert.deepEqual(options(env,config),office);
 for(const [e,c] of [[{...env,REGAL_DELIVERY_OFFICE_ENABLED:'0'},config],[{...env,REGAL_AUTH_ENABLED:'0'},config],[{...env,REGAL_QA_DATABASE_URL:'bad'},config],[{...env,REGAL_TEST_DATABASE_URL:'postgresql://test@127.0.0.1/production'},config],[{...env,REGAL_DELIVERY_OFFICE_POINT:''},config],[{...env,REGAL_DELIVERY_OFFICE_POINT:'null'},config],[{...env,REGAL_DELIVERY_OFFICE_POINT:JSON.stringify({...office,heading:360})},config],[env,{...config,announce:true}]])assert.equal(options(e,c),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_OFFICE_ENABLED,false);
});
test('directory creates one real static dispatcher and returns only configured office to authenticated selected player',()=>{
 const events=new Map(),out=[],created=[],npc={};let context=null,exists=true,now=0;
 const p={health:100,dimension:0,call:(...args)=>out.push(args)};
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:n=>{assert.equal(n,'s_m_m_postal_01');return 5;},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},peds:{new:(...a)=>{created.push(a);return npc;},exists:n=>n===npc&&exists}};
 const api=install(mp,{office,getContext:actor=>actor===p?context:null,now:()=>now});
 assert.equal(created.length,1);assert.deepEqual({...created[0][1]},{x:1,y:2,z:3});assert.deepEqual(created[0][2],{dynamic:false,frozen:true,invincible:true,heading:90,dimension:0});
 api.announce(p);events.get('regal:jobs:request')(p,'id1');assert.equal(out.length,0);
 context={owner:'fixture',characterId:'1'};api.announce(p);assert.deepEqual(out.pop(),['regal:jobs:available',[]]);
 events.get('regal:jobs:request')(p,'bad key');events.get('regal:jobs:request')(p,'good','fake');assert.equal(out.length,0);
 events.get('regal:jobs:request')(p,'good');assert.equal(out[0][0],'regal:jobs:result');assert.equal(out[0][1][0],'good');assert.deepEqual(JSON.parse(out[0][1][1]),{status:'ready',jobs:[{id:'courier',office:{x:1,y:2,z:3,dimension:0}}]});
 events.get('regal:jobs:request')(p,'spam');assert.equal(out.length,1);now=1100;p.dimension=1;events.get('regal:jobs:request')(p,'far-dim');assert.equal(out.length,1);p.dimension=0;exists=false;api.announce(p);events.get('regal:jobs:request')(p,'npc-gone');assert.equal(out.length,1);
});
test('native dispatcher failure leaves no fake job directory handler',()=>{
 const events=new Map(),mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>1,Vector3:class{},peds:{new(){throw Error('native unavailable');}}};
 assert.throws(()=>install(mp,{office,getContext:()=>({owner:'a',characterId:'1'})}));assert.equal(events.size,0);
});

test('boot skips the directory without its flag and only announces a configured native dispatcher after selection',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');const source=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
 const go=(e,c)=>{const events=new Map(),output=[];let selected=false,spawn,installed=0,npcs=0;const p={id:1,health:100,dimension:0,spawn(){},outputChatBox(){},call:(...a)=>output.push(a)};
 const npc={};const mp={events:{add:(n,f)=>events.set(n,f),addCommand(){}},joaat:()=>1,Vector3:class{},peds:{new:()=>{npcs++;return npc;},exists:n=>n===npc}};
 vm.runInNewContext(source,{mp,process:{env:e},console:{warn(){}},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(c)};if(k==='path')return path;
  if(k==='./characters/session')return {install:(_mp,_store,cb)=>{spawn=cb;return {ready(){},selectedContext:actor=>selected&&actor===p?{owner:'fixture',characterId:'1'}:null};}};
  if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
  if(k==='./jobs/progression')return require('../packages/rp/jobs/progression');
  if(k==='./jobs/directory')return {options,install:(...args)=>{installed++;return install(...args);}};
  if(k==='./characters/spawns')return require('../packages/rp/characters/spawns');throw Error('unexpected '+k);
 }});
 return {events,output,installed,npcs,select:async()=>{spawn(p,{id:'1',firstName:'Анна',lastName:'Север'},{owner:'fixture',characterId:'1',spawnPoint:'airport'});selected=true;await Promise.resolve();}};};
 const off=go({...env,REGAL_DELIVERY_OFFICE_ENABLED:'0'},config);assert.equal(off.installed,0);assert.equal(off.events.has('regal:jobs:request'),false);
 const bad=go(env,{...config,announce:true});assert.equal(bad.installed,0);
 const on=go(env,config);assert.equal(on.installed,1);assert.equal(on.npcs,1);assert.equal(on.output.length,0);await on.select();assert.ok(on.output.some(([name])=>name==='regal:jobs:available'));
});
test('embedded coordinate map is released by default and explicit directory advertises only the capability',()=>{
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_EMBEDDED_MAP_ENABLED,true);
 const events=new Map(),output=[],npc={};const p={health:100,dimension:0,call:(...a)=>output.push(a)};
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>5,Vector3:class{},peds:{new:()=>npc,exists:q=>q===npc}};
 install(mp,{office,getContext:()=>({owner:'fixture',characterId:'1'}),embeddedMap:true});
 events.get('regal:jobs:request')(p,'id1');assert.deepEqual(JSON.parse(output[0][1][1]),{status:'ready',jobs:[{id:'courier',office:{x:1,y:2,z:3,dimension:0}}],embeddedMap:true});
});
test('road capability follows the embedded directory opt-in and is off by default',()=>{
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_ROAD_LAYER_ENABLED,false);
 const layer={width:800,height:600,minX:-400,maxX:400,minY:-300,maxY:300,attribution:'fixture',sha256:'a'.repeat(64)};
 for(const embeddedMap of [false,true]){
 const events=new Map(),output=[],npc={};const p={health:100,dimension:0,call:(...a)=>output.push(a)};
 const mp={events:{add:(n,f)=>events.set(n,f)},joaat:()=>5,Vector3:class{},peds:{new:()=>npc,exists:q=>q===npc}};
 install(mp,{office,getContext:()=>({owner:'fixture',characterId:'1'}),embeddedMap,roadLayer:layer});
 events.get('regal:jobs:request')(p,'id1');assert.deepEqual(JSON.parse(output[0][1][1]).roadLayer,embeddedMap?layer:undefined);
 }
});
test('installed trial courier exposes exact configured pickup only through fallback read-only listing',()=>{
 const {install:installCourier}=require('../packages/rp/jobs/session'),{installTrialListing}=require('../packages/rp/jobs/directory');
 const events=new Map(),out=[],p={id:1,health:100,dimension:0,call:(...a)=>out.push(a)};let context=null;
 const mp={events:{add:(n,f)=>{if(n==='regal:jobs:request')assert.equal(events.has(n),false);events.set(n,f);}},players:{at:id=>id===p.id?p:null,exists:q=>q===p}};
 const route={id:'fixture',pickup:{x:7,y:8,z:9,dimension:0},dropoff:{x:101,y:8,z:9,dimension:0},reward:'250',minSeconds:90,maxSeconds:2700};
 const getContext=q=>q===p?context:null,courier=installCourier(mp,{route,getStore:()=>{throw Error('must not read DB');},getIdentity:getContext});
 const directory=installTrialListing(mp,{courier,getContext,now:()=>1000});directory.announce(p);events.get('regal:jobs:request')(p,'one');assert.equal(out.length,0);
 context={owner:'fixture',characterId:'1'};directory.announce(p);assert.deepEqual(out.pop(),['regal:jobs:available',[]]);
 events.get('regal:jobs:request')(p,'two');assert.deepEqual(JSON.parse(out[0][1][1]),{status:'ready',jobs:[{id:'trial-courier',pickup:route.pickup}]});
 assert.equal(events.has('regal:jobs:officeOpen'),false);assert.equal(installTrialListing(mp,{courier,getContext}),null);
 p.dimension=1;assert.equal(courier.directory(p),null);p.dimension=0;p.health=0;assert.equal(courier.directory(p),null);
});

test('released trial listing can opt into a real coordinate map and never attaches an unverified road layer',()=>{
 const events=new Map(),output=[],pickup={x:7,y:8,z:9,dimension:0};const p={health:100,call:(...a)=>output.push(a)};
 const mp={events:{add:(n,f)=>events.set(n,f)}},courier={directory:()=>({id:'trial-courier',pickup})};
 const {installTrialListing}=require('../packages/rp/jobs/directory');
 installTrialListing(mp,{courier,getContext:()=>({owner:'fixture',characterId:'1'}),embeddedMap:true,roadLayer:{fixture:true}});
 events.get('regal:jobs:request')(p,'id1');assert.deepEqual(JSON.parse(output[0][1][1]),{status:'ready',jobs:[{id:'trial-courier',pickup}],embeddedMap:true});
});
