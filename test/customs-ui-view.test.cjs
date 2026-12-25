'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeSnapshot,normalizeQuote,selection}=require('../client_packages/regal/customs/view');
const categories=[['performance','Характеристики'],['body','Кузов'],['appearance','Внешний вид'],['lightsSound','Свет и звук']];
const tech=[['engine','Двигатель'],['turbo','Турбо'],['transmission','КПП'],['suspension','Подвеска'],['brakes','Тормоза']];
const engine={key:'engine',label:'Двигатель',available:true,installed:'stock',options:[
 {key:'stock',label:'Сток',available:true,price:'0',affordable:true,canEstimate:false},
 {key:'level1',label:'Уровень 1',available:true,price:'25',affordable:true,canEstimate:true},
 {key:'level2',label:'Уровень 2',available:true,price:null,affordable:null,canEstimate:false},
 {key:'level3',label:'Уровень 3',available:false,price:null,affordable:null,canEstimate:false}]};
const snapshot={code:'ready',catalogVersion:'fixture-v1',vehicle:{model:'fixture',label:'Модель · пример'},balance:'100',installEnabled:false,previewEnabled:false,categories:categories.map(([key,label])=>({key,label,slots:key==='performance'?tech.map(([s,l])=>s==='engine'?engine:{key:s,label:l,available:false,installed:null,options:[]}):[]}))};
const quote={code:'quoted',catalogVersion:'fixture-v1',slot:'engine',option:'level1',price:'25',installed:'stock',installEnabled:false,previewEnabled:false,remainingMs:24000};
if(require.main===module){
test('actual snapshot validates exact categories/engine levels and unknown/incompatible options; no authority flags',()=>{
 const s=normalizeSnapshot(snapshot);assert.ok(s);assert.equal(selection(s,'engine','level1').canEstimate,true);
 assert.equal(selection(s,'engine','level2').price,null);assert.equal(selection(s,'engine','level3'),null);
 assert.equal(normalizeSnapshot({...snapshot,installEnabled:true}),null);
 assert.equal(normalizeSnapshot({...snapshot,balance:'025'}),null);
 const changed=JSON.parse(JSON.stringify(snapshot));changed.categories[0].slots[0].options[3].price='25';assert.equal(normalizeSnapshot(changed),null);
});
test('quote exactly matches selected model catalog, installed and cost; no implicit purchase/preview',()=>{
 const s=normalizeSnapshot(snapshot);assert.deepEqual(normalizeQuote(s,quote),quote);
 for(const patch of [{price:'26'},{catalogVersion:'fixture-v2'},{installed:'level1'},{option:'level2'},{remainingMs:0},{previewEnabled:true}])assert.equal(normalizeQuote(s,{...quote,...patch}),null);
});
}
module.exports={snapshot,quote};
