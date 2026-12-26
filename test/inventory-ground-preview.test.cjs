'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readNearbyPreview,validateNearbyPreview}=require('../packages/rp/inventory/ground-preview');
const owner='fixture-owner',id='123',point={x:100,y:20,z:18,dimension:0};
const unavailable={mode:'preview',status:'unavailable'};
const ready=items=>({mode:'preview',status:'ready',items});
const row=(n,extra={})=>({characterId:id,dropId:String(n),x:100,y:20,z:18,dimension:'0',item:'water',label:'Вода',quantity:2,...extra});
const sentinel={characterId:id,dropId:null,x:null,y:null,z:null,dimension:null,item:null,label:null,quantity:null};
function fixture(rows){
 let queryCount=0,args;
 const c={query:async(sql,p)=>{
  queryCount++;args=p;
  assert.match(sql,/^SELECT /);
  assert.match(sql,/FROM regal_characters ch/);
  assert.match(sql,/LEFT JOIN regal_ground_items g ON g.character_id=ch.id AND g.dimension=\$3/);
  assert.match(sql,/WHERE ch.id=\$1 AND ch.owner_id=\$2/);
  assert.match(sql,/regal_migrations/);assert.match(sql,/version=45/);
  assert.match(sql,/ORDER BY g.id LIMIT 31/);
  return {rows};
 },tx(){assert.fail('preview must never initialize or write');}};
 return {c,calls:()=>queryCount,args:()=>args};
}
test('owner sentinel proves empty; missing owner, migration or SQL failure is unavailable, never empty',async()=>{
 const f=fixture([sentinel]);
 assert.deepEqual(await readNearbyPreview(f.c,owner,id,()=>point),ready([]));assert.deepEqual(f.args(),[id,owner,0]);
 assert.deepEqual(await readNearbyPreview(fixture([]).c,owner,id,()=>point),unavailable);
 const failed={query:()=>Promise.reject(Error('private SQL detail')),tx(){assert.fail('no migration');}};
 assert.deepEqual(await readNearbyPreview(failed,owner,id,()=>point),unavailable);
 assert.deepEqual(await readNearbyPreview(f.c,owner,id,()=>null),unavailable);assert.equal(f.calls(),1);
});
test('snapshot filters all selected owner/dimension stacks by actual final 3D position, strips durable identifiers and coordinates',async()=>{
 const f=fixture([row(1,{x:106}),row(2,{x:101}),row(3,{x:103,z:22}),row(4,{x:103}),row(5,{x:100})]);
 let samples=0;const sample=()=>++samples===1?point:{...point,x:103};
 const result=await readNearbyPreview(f.c,owner,id,sample);
 assert.deepEqual(result,ready([
  {viewSlot:1,item:'water',label:'Вода',quantity:2},
  {viewSlot:2,item:'water',label:'Вода',quantity:2},
  {viewSlot:3,item:'water',label:'Вода',quantity:2},
  {viewSlot:4,item:'water',label:'Вода',quantity:2}
 ]));assert.equal(f.calls(),1);
 assert.equal(JSON.stringify(result).includes('dropId'),false);assert.equal(JSON.stringify(result).includes('characterId'),false);
 assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.items)&&result.items.every(Object.isFrozen));
});
test('lost native scope or changed dimension across SQL never returns a stale or empty result',async()=>{
 for(const final of [null,{...point,dimension:1},{...point,x:NaN}]){
  let reads=0;const f=fixture([row(1)]);
  assert.deepEqual(await readNearbyPreview(f.c,owner,id,()=>++reads===1?point:final),unavailable);
 }
 const f=fixture([sentinel]);assert.deepEqual(await readNearbyPreview(f.c,owner,id,()=>({...point,dimension:4294967296})),unavailable);
 assert.equal(f.calls(),0);
});
test('malformed owner sentinel, foreign-character row, invalid stack, duplicate or overflow fail closed',async()=>{
 for(const rows of [
  [row(1,{characterId:'456'})],[{...sentinel,quantity:1}],[sentinel,row(1)],
  [row(1,{dimension:'1'})],[row(1,{quantity:0})],[row(1,{label:'bad\nlabel'})],
  [row(1,{x:NaN})],[row(1,{item:'delivery_parcel'})],[row(1),row(1)],
  Array.from({length:31},(_,i)=>row(i+1))
 ])assert.deepEqual(await readNearbyPreview(fixture(rows).c,owner,id,()=>point),unavailable);
 const max=await readNearbyPreview(fixture(Array.from({length:30},(_,i)=>row(i+1))).c,owner,id,()=>point);
 assert.equal(max.items.length,30);assert.equal(max.items[29].viewSlot,30);
});
test('pure DTO validator rejects hidden authority, private fields, noncanonical rows and fake unavailable-empty',()=>{
 const value=ready([{viewSlot:1,item:'water',label:'Вода',quantity:1}]);
 assert.deepEqual(validateNearbyPreview(value),value);assert.deepEqual(validateNearbyPreview(unavailable),unavailable);
 for(const bad of [
  {...unavailable,items:[]},{...value,canTransfer:true},{...value,mode:'transfer'},
  ready([{...value.items[0],dropId:'1'}]),ready([{...value.items[0],x:1}]),
  ready([{...value.items[0],viewSlot:2}]),ready([{...value.items[0],quantity:10000}]),
  ready([{...value.items[0],label:'bad\u0000label'}]),ready(Array.from({length:31},(_,i)=>({...value.items[0],viewSlot:i+1})))
 ])assert.equal(validateNearbyPreview(bad),null);
});
test('noncanonical identifier or item text cannot enter SQL or the read-only wire',async()=>{
 const f=fixture([sentinel]);assert.deepEqual(await readNearbyPreview(f.c,owner,id+'\n',()=>point),unavailable);assert.equal(f.calls(),0);
 assert.deepEqual(await readNearbyPreview(fixture([row(1,{dropId:'1\n'})]).c,owner,id,()=>point),unavailable);
 assert.equal(validateNearbyPreview(ready([{viewSlot:1,item:'water\n',label:'Вода',quantity:1}])),null);
});
