'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {createLifecycle}=require('../packages/rp/vehicles/lifecycle');

const owner='account-a';
const claim=(id='1')=>({owner,characterId:'7',id,session:{}});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function fixture(overrides={}){
  const handles=new Set();
  const calls={spawn:0,destroy:0};
  const store={query:async(sql,[id,account,key])=>({rows:id==='7'&&account===owner?
    [{id:key,model:'blista',label:'Blista'}]:[]})};
  const registry=createLifecycle(store,{
    isCurrent:()=>true,
    spawn:async vehicle=>{calls.spawn++; const handle={vehicle};handles.add(handle);return handle;},
    destroy:async handle=>{calls.destroy++;return handles.delete(handle);},
    ...overrides
  });
  return {registry,store,calls,handles};
}

test('spawns and returns only a vehicle owned by the selected character, never exposes entity handles',async()=>{
  const {registry:r,calls}=fixture();
  const c=claim();
  for(const other of [{...c,owner:'foreign'},{...c,characterId:'8'},{...c,id:'0'}]){
    assert.deepEqual(await r.spawn(other),{code:'denied'});
    assert.deepEqual(await r.returnVehicle(other),{code:'denied'});
  }
  assert.deepEqual(calls,{spawn:0,destroy:0});
  assert.deepEqual(await r.returnVehicle(c),{code:'stored'});
  assert.deepEqual(await r.spawn(c),{code:'spawned'});
  assert.deepEqual(await r.spawn(c),{code:'already_active'});
  assert.deepEqual(await r.returnVehicle(c),{code:'returned'});
  assert.deepEqual(await r.returnVehicle(c),{code:'stored'});
  assert.deepEqual(calls,{spawn:1,destroy:1});
});

test('one entry covers pending spawn and return when requests race',async()=>{
  const spawn=deferred(),destroy=deferred();
  let spawned=0,destroyed=0;
  const {registry:r}=fixture({
    spawn:()=>{spawned++;return spawn.promise;},
    destroy:()=>{destroyed++;return destroy.promise;}
  });
  const c=claim();
  const starting=r.spawn(c);
  assert.deepEqual(await r.spawn(c),{code:'busy'});
  assert.deepEqual(await r.returnVehicle(c),{code:'busy'});
  assert.equal(spawned,1);
  spawn.resolve({});
  assert.deepEqual(await starting,{code:'spawned'});
  const ending=r.returnVehicle(c);
  assert.deepEqual(await r.spawn(c),{code:'busy'});
  assert.deepEqual(await r.returnVehicle(c),{code:'busy'});
  assert.equal(destroyed,1);
  destroy.resolve(true);
  assert.deepEqual(await ending,{code:'returned'});
});

test('confirmed refusal leaves respawn safe; unsuccessful removal retains exact handle',async()=>{
  const handle={};
  let attempt=0,removal=0;
  const {registry:r}=fixture({
    spawn:()=>++attempt===1?null:handle,
    destroy:async h=>{assert.equal(h,handle);if(++removal===1)throw Error('native call');return removal===3;}
  });
  const c=claim();
  assert.deepEqual(await r.spawn(c),{code:'unavailable'});
  assert.deepEqual(await r.spawn(c),{code:'spawned'});
  for(let i=0;i<2;i++){
    assert.deepEqual(await r.returnVehicle(c),{code:'unavailable'});
    assert.deepEqual(await r.spawn(c),{code:'already_active'});
  }
  assert.deepEqual(await r.returnVehicle(c),{code:'returned'});
  assert.deepEqual(await r.spawn(c),{code:'spawned'});
});

test('ambiguous spawn stays quarantined and consumes bounded capacity',async()=>{
  let spawned=0;
  const {registry:r}=fixture({limit:1,spawn:()=>{spawned++;throw Error('native result unknown');}});
  assert.deepEqual(await r.spawn(claim()),{code:'unavailable'});
  assert.deepEqual(await r.spawn(claim()),{code:'unavailable'});
  assert.deepEqual(await r.returnVehicle(claim()),{code:'unavailable'});
  assert.deepEqual(await r.spawn(claim('2')),{code:'capacity'});
  assert.equal(spawned,1);
});

test('rechecks session after database wait, binds input snapshot, fails closed on store errors',async()=>{
  const barrier=deferred();
  const c=claim();
  const session=c.session;
  let active=true;
  const {registry:r,store,calls}=fixture({isCurrent:p=>active&&p.session===session&&p.owner===owner});
  store.query=()=>barrier.promise;
  const stale=r.spawn(c);
  c.owner='foreign';c.session={};active=false;
  barrier.resolve({rows:[{id:'1',model:'blista',label:'Blista'}]});
  assert.deepEqual(await stale,{code:'denied'});
  assert.equal(calls.spawn,0);
  active=true;c.owner=owner;c.session=session;
  store.query=()=>{throw Error('disconnected');};
  assert.deepEqual(await r.spawn(c),{code:'unavailable'});
  assert.deepEqual(await r.returnVehicle(c),{code:'unavailable'});
  assert.deepEqual(calls,{spawn:0,destroy:0});
});
