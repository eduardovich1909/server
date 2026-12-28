'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {options,install}=require('../packages/rp/vehicles/session');
const bay={dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90};
const env={REGAL_GARAGE_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify(bay),REGAL_TEST_DATABASE_URL:'postgresql://regal_fixture@127.0.0.1:35432/regal_test'};
const conf={bind:'127.0.0.1',announce:false};
const NS='regal:garage:';
function fixture({getStore,prepare}={}){
  const events=new Map(),outputs=[];
  let time=0,ctx={owner:'owner',characterId:'1'};
  const p={id:1,health:100,position:{...bay.kiosk},dimension:0,call:(name,args)=>outputs.push([name,...args])};
  let creations=0,removals=0,read=0,migrations=0,queries=0;
  const store={connection:{query:async(sql,[id,owner,key])=>{
    queries++;
    return {rows:id==='1'&&owner==='owner'&&key==='1'?[{id:'1',model:'blista',label:'Blista'}]:[]};
  }}};
  const adapter=(mp,{resolvePlayer})=>({
    spawn:(vehicle,claim)=>{assert.equal(resolvePlayer(claim),p);creations++;return {};},
    destroy:(handle,claim)=>{assert.equal(resolvePlayer(claim),p);removals++;return true;}
  });
  install({players:{at:id=>id===p.id?p:null,exists:x=>x===p||x===p.id},events:{add:(name,fn)=>events.set(name,fn)}},{
    bay,getContext:actor=>actor===p?ctx:null,getIdentity:actor=>actor===p?ctx:null,now:()=>time,createAdapter:adapter,
    getStore:getStore??(async()=>{read++;return store;}),
    prepare:prepare??(async()=>{migrations++;})
  });
  return {events,outputs,p,counts:()=>({creations,removals,read,migrations,queries}),
    select:v=>{ctx=v;},advance:()=>{time+=1001;}};
}
test('garage options require authorized opt-in profile, explicit numeric bay and a non-announced loopback config',()=>{
  assert.deepEqual(options(env,conf),bay);
  for(const [e,c] of [
    [{...env,REGAL_GARAGE_ENABLED:'0'},conf],
    [{...env,REGAL_AUTH_ENABLED:'0'},conf],
    [{...env,REGAL_QA_DATABASE_URL:'other'},conf],
    [{...env,REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL.replace('regal_test','postgres')},conf],
    [{...env,REGAL_GARAGE_BAY:''},conf],
    [{...env,REGAL_GARAGE_BAY:'oops'},conf],
    [{...env,REGAL_GARAGE_BAY:JSON.stringify({...bay,heading:'90'})},conf],
    [{...env,REGAL_GARAGE_BAY:JSON.stringify({...bay,slot:bay.kiosk})},conf],
    [env,{...conf,announce:true}],
    [env,{...conf,bind:'0.0.0.0'}]
  ])assert.equal(options(e,c),null);
});

test('server boot keeps the garage module unloaded when its manifest flag is off',()=>{
  const base=path.join(__dirname,'..','packages','rp');
  const required=[];
  const flags=require('../packages/rp/gameplay-flags.json');
  assert.equal(flags.REGAL_GARAGE_ENABLED,false);
  vm.runInNewContext(fs.readFileSync(path.join(base,'index.js'),'utf8'),{
    process:{env:{REGAL_GARAGE_ENABLED:'0'}},console,
    mp:{events:{add(){},addCommand(){}}},
    require:k=>{required.push(k);return require(path.join(base,k));}
  });
  assert.equal(required.some(k=>k.startsWith('./vehicles')),false);
});

test('only own vehicle may be spawned or returned, without reply or database for bad input or out of range',async()=>{
  const f=fixture(),{events,p,outputs}=f;
  const spawn=events.get(NS+'spawn'),back=events.get(NS+'return');
  await spawn(p,'request','0');
  await spawn(p,'request','1','extra');
  await spawn(p,'request','9223372036854775808');
  p.dimension=1;await spawn(p,'request','1');p.dimension=0;
  assert.equal(f.counts().read,0);
  f.select(null);await spawn(p,'request','1');assert.equal(f.counts().read,0);
  f.select({owner:'owner',characterId:'1'});
  await spawn(p,'request','2');
  assert.deepEqual(outputs.pop(),[NS+'result','request','denied']);
  await spawn(p,'spam','1');assert.equal(outputs.length,0);
  f.advance();
  await spawn(p,'retry','1');
  f.advance();
  await back(p,'return-it','1');
  assert.deepEqual(outputs,[[NS+'result','retry','spawned'],[NS+'result','return-it','returned']]);
  assert.deepEqual(f.counts(),{creations:1,removals:1,read:1,migrations:1,queries:3});
});

test('disconnect and duplicate in-flight calls do not act after the database wait',async()=>{
  let end;const pending=new Promise(r=>{end=r;});
  let rowReads=0;
  const f=fixture({getStore:()=>pending,prepare:async()=>{}});
  const spawn=f.events.get(NS+'spawn');
  const first=spawn(f.p,'request','1');
  await spawn(f.p,'duplicate','1');
  f.events.get('playerQuit')(f.p);
  end({connection:{query:async()=>{rowReads++;return {rows:[]};}}});
  await first;
  assert.equal(rowReads,0);
  assert.deepEqual(f.outputs,[]);
  assert.equal(f.counts().creations,0);
});

test('a failed initialization can retry without leaking error text or invoking native calls',async()=>{
  let tries=0;
  const f=fixture({prepare:async()=>{if(++tries===1)throw Error('fixture-internal');}});
  const spawn=f.events.get(NS+'spawn');
  await spawn(f.p,'bad','1');f.advance();
  await spawn(f.p,'again','1');
  assert.deepEqual(f.outputs,[[NS+'result','bad','unavailable'],[NS+'result','again','spawned']]);
  assert.equal(tries,2);
});

test('moving out of the bay while storage initializes prevents lifecycle calls',async()=>{
  let end;const pending=new Promise(r=>{end=r;});
  let rowReads=0;
  const f=fixture({getStore:()=>pending,prepare:async()=>{}});
  const first=f.events.get(NS+'spawn')(f.p,'request','1');
  f.p.position.x=30;
  end({connection:{query:async()=>{rowReads++;return {rows:[]};}}});
  await first;
  assert.equal(rowReads,0);
  assert.deepEqual(f.outputs,[]);
  assert.equal(f.counts().creations,0);
});

test('server boot installs the private adapter only after account setup and valid loopback options',()=>{
  const base=path.join(__dirname,'..','packages','rp');
  const source=fs.readFileSync(path.join(base,'index.js'),'utf8');
  function boot(config){
    let installed=0,warnings=0;
    vm.runInNewContext(source,{
      process:{env},console:{warn:()=>warnings++},
      mp:{events:{add(){},addCommand(){}}},
      require:k=>{
        if(k==='fs')return {readFileSync:()=>JSON.stringify(config)};
        if(k==='path')return path;
        if(k==='./characters/session')return {install:()=>({ready(){},selectedContext:()=>null})};
        if(k==='./accounts/store')return {loader:()=>({})};
        if(k==='./accounts/session')return {installAuth:()=>({ready(){}})};
        if(k==='./vehicles/session')return {
          options,install:(mp,config)=>{assert.deepEqual(config.bay,bay);assert.equal(typeof config.getContext,'function');installed++;}
        };
        throw Error('Unexpected boot path '+k);
      }
    });
    return {installed,warnings};
  }
  assert.deepEqual(boot(conf),{installed:1,warnings:0});
  assert.deepEqual(boot({...conf,announce:true}),{installed:0,warnings:1});
});
