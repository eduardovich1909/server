'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { install }=require('../packages/rp/characters/session');
const id='15';
test('enabled spawn choice advertises labels only and maps a validated choice server-side',async()=>{
  const events=new Map(), spawns=[], notices=[];
  const selected={ id, slot:1, firstName:'Анна', lastName:'Север' };
  const mp={events:{add:(k,f)=>events.set(k,f)}};
  const store={list:async()=>[selected],select:async(owner,key)=>{
    assert.equal(owner,'6062'); assert.equal(key,id); return selected;
  }};
  const p={id:3,rgscId:'6062',call:(name,args)=>{if(args.length)notices.push(JSON.parse(args[0]));}};
  const flow=install(mp,()=>store,(p,character,context)=>spawns.push([character,context]),()=>0,undefined,{spawnSelection:true});
  flow.ready(p);
  await events.get('regal:characters:list')(p);
  assert.deepEqual(notices.at(-1).spawnPoints.map(x=>x.id),['airport','legion']);
  assert.deepEqual(Object.keys(notices.at(-1).spawnPoints[0]),['id','label','hint']);
  await events.get('regal:characters:select')(p,'wrong',id,'not-a-location');
  assert.equal(notices.at(-1).status,'error');
  assert.deepEqual(spawns,[]);
  await events.get('regal:characters:select')(p,'ok',id,'legion');
  assert.equal(notices.at(-1).status,'selected');
  assert.deepEqual(spawns,[[selected,{owner:'6062',spawnPoint:'legion'}]]);
  assert.equal(p.dimension,0);
  await events.get('regal:characters:select')(p,'repeat',id,'airport');
  assert.equal(spawns.length,1);
});
