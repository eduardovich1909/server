'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const pricing=require('../packages/rp/jobs/pricing');
const rates={documents:{base:90,per100m:5,complexity:10},food:{base:100,per100m:5,complexity:10},parcel:{base:170,per100m:8,complexity:30},fragile:{base:170,per100m:8,complexity:100},batch:{base:200,per100m:8,complexity:80}};
const point=(x,y=0)=>({x,y,z:30,dimension:0});
const route=(id,type,x,y=0)=>({id,type,pickup:point(0),dropoff:point(x,y),xp:5,minSeconds:30,maxSeconds:900});
test('closed pricing uses base plus 100m round-trip proxy plus complexity, not player speed or claimed route distance',()=>{
 const cfg=pricing.normalizeRates(rates);assert.deepEqual(cfg,rates);assert.ok(Object.isFrozen(cfg.parcel));
 const docs=pricing.quoteSingle(route('docs','documents',100),cfg);assert.deepEqual(docs,{reward:'110',distanceMeters:200});
 assert.equal(pricing.quoteSingle(route('parcel','parcel',750),cfg).reward,'320');
 assert.equal(pricing.quoteSingle({...route('fragile','fragile',750),reward:'99999',speed:999,distance:0},cfg).reward,'390');
 assert.equal(pricing.quoteSingle(route('parcel','parcel',750.01),cfg).reward,'328');
 assert.equal(pricing.quoteSingle(route('too-far','parcel',8001),cfg),null);
 assert.equal(pricing.quoteSingle({...route('bad','parcel',100),dropoff:{...point(100),dimension:1}},cfg),null);
});
test('batch quotes a whole shortest straight-line loop once, allocates positive fixed per-address credits regardless of order',()=>{
 const cfg=pricing.normalizeRates(rates),items=[route('a','parcel',100),route('b','parcel',200),route('c','parcel',300)];
 const q=pricing.quoteBatch(items,cfg);assert.equal(q.distanceMeters,600);assert.equal(q.reward,'488');
 assert.deepEqual(q.lines,[{id:'a',reward:'163'},{id:'b',reward:'163'},{id:'c',reward:'162'}]);
 const reversed=pricing.quoteBatch([...items].reverse(),cfg);assert.deepEqual(reversed,q);
 assert.equal(pricing.quoteBatch([items[0],items[0],items[2]],cfg),null);
 assert.equal(pricing.quoteBatch([items[0],{...items[1],type:'fragile'},items[2]],cfg),null);
 assert.equal(pricing.quoteBatch(items.slice(0,2),cfg),null);
 assert.equal(pricing.quoteBatch([items[0],{...items[1],dropoff:items[0].dropoff},items[2]],cfg),null);
 const five=[...items,route('d','parcel',400),route('e','parcel',500)];const q5=pricing.quoteBatch(five,cfg);assert.equal(q5.reward,'680');assert.equal(q5.lines.length,5);assert.equal(q5.lines.reduce((a,x)=>a+Number(x.reward),0),Number(q5.reward));
});
test('invalid or extreme economy inputs fail closed, no implicit defaults',()=>{
 for(const bad of [{...rates,unknown:rates.parcel},{...rates,food:undefined},{...rates,parcel:{...rates.parcel,base:-1}},{...rates,batch:{...rates.batch,per100m:'8'}},{...rates,batch:{...rates.batch,per100m:1000000}}])assert.equal(pricing.normalizeRates(bad),null);
 const high=pricing.normalizeRates({...rates,batch:{base:100000,per100m:1000,complexity:100000}});
 const huge=[route('a','parcel',8000),route('b','parcel',-8000),route('c','parcel',0,8000),route('d','parcel',0,-8000),route('e','parcel',5000,5000)];
 assert.equal(pricing.quoteBatch(huge,high),null);
});
