'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createDealerView}=require('../client_packages/regal/dealer/view');
const offer={kind:'offers',dealerId:'premium',balance:'1000',remainingMs:27000,offers:[{model:'blista',label:'Blista',price:'100'},{model:'futo',label:'Futo',price:'200'}],near:false};
const receipt={vehicle:{id:'3',model:'blista',label:'Blista'},price:'100',balanceAfter:'900'};
function setup(){let now=1000;const commands=[];const v=createDealerView({now:()=>now,emit:(...a)=>commands.push(a)});return {v,commands,draw:d=>v.update(JSON.stringify(d)),advance:ms=>{now+=ms;return v.sample();}};}
test('showroom displays only validated authoritative offers, locally selects and confirms before emitting model only',()=>{
 const f=setup();assert.equal(f.v.sample().kind,'hidden');f.draw(offer);assert.equal(f.v.sample().kind,'offer');assert.equal(f.v.sample().model.label,'Blista');assert.equal(f.v.sample().price,'100');assert.equal(f.v.move(1),true);assert.equal(f.v.sample().model.label,'Futo');assert.equal(f.v.begin(),true);assert.equal(f.v.sample().kind,'confirm');assert.equal(f.v.move(-1),false);assert.equal(f.commands.length,0);
 assert.equal(f.v.confirm(),true);assert.deepEqual(f.commands,[['command','1','choose','futo']]);assert.equal(f.v.confirm(),false);f.draw({...offer,remainingMs:26000});assert.equal(f.v.sample().kind,'buying');assert.equal(f.v.confirm(),false);f.draw({kind:'buying'});f.draw({kind:'purchased',receipt});assert.equal(f.v.sample().kind,'purchased');assert.equal(f.v.sample().receipt.balanceAfter,'900');assert.equal(f.commands.length,1);
});
test('confirmation freezes terms, local deadline never extends and invalid snapshot cannot authorize anything',()=>{
 const f=setup();f.draw(offer);f.v.begin();f.draw({...offer,offers:[{...offer.offers[0],price:'120'},offer.offers[1]]});assert.equal(f.v.sample().kind,'offer');assert.equal(f.v.confirm(),false);assert.equal(f.v.sample().price,'120');f.v.begin();f.advance(28000);assert.equal(f.v.sample().kind,'error');assert.equal(f.v.confirm(),false);assert.equal(f.commands.length,0);
 const b=setup();b.draw(offer);b.advance(26000);b.draw(offer);b.advance(1001);assert.equal(b.v.sample().kind,'error');b.draw({...offer,offers:[...offer.offers,offer.offers[0]]});assert.equal(b.v.sample().kind,'error');assert.equal(b.v.begin(),false);
});
test('empty, unaffordable, unknown and receipt states never offer unsupported actions',()=>{
 const f=setup();f.draw({...offer,offers:[]});assert.equal(f.v.sample().kind,'empty');assert.equal(f.v.begin(),false);f.draw({...offer,balance:'50'});assert.equal(f.v.sample().kind,'insufficient');assert.equal(f.v.begin(),false);
 f.draw({kind:'unknown'});assert.equal(f.v.retry(),true);assert.deepEqual(f.commands.at(-1),['command','1','retrySettlement']);assert.equal(f.v.retry(),false);
 f.draw({kind:'settling'});f.draw({kind:'purchased',receipt});assert.equal(f.v.acknowledge(),true);assert.deepEqual(f.commands.at(-1),['command','2','acknowledge']);assert.equal(f.v.acknowledge(),false);
 f.draw({kind:'acknowledging',receipt});f.draw({kind:'recovering',receipt});assert.equal(f.v.sample().receipt.price,'100');assert.equal(f.v.acknowledge(),false);f.draw({kind:'recoveryUnknown',receipt});assert.equal(f.v.retry(),true);assert.deepEqual(f.commands.at(-1),['command','3','retryRecovery']);assert.equal(f.v.retry(),false);
});
test('only exact native not-sent rejection unlocks a pending action; close never acknowledges',()=>{
 const f=setup();f.draw(offer);f.v.begin();f.v.confirm();assert.equal(f.v.rejected('old'),false);assert.equal(f.v.confirm(),false);assert.equal(f.v.rejected('1'),true);assert.equal(f.v.sample().kind,'confirm');assert.equal(f.v.confirm(),true);assert.deepEqual(f.commands.at(-1),['command','2','choose','blista']);
 f.draw({kind:'purchased',receipt});f.v.close();f.v.close();assert.equal(f.v.sample().kind,'hidden');assert.equal(f.v.acknowledge(),false);assert.deepEqual(f.commands.at(-1),['close']);assert.equal(f.commands.filter(c=>c[0]==='close').length,1);f.draw({kind:'purchased',receipt});assert.equal(f.v.sample().kind,'hidden');
});
test('malformed receipt or offer fail closed, do not release pending on malformed state or expose tokens',()=>{
 const f=setup();f.draw({...offer,offers:[{...offer.offers[0],price:'0'}]});assert.equal(f.v.sample().kind,'error');assert.equal(f.v.begin(),false);
 f.draw({...offer,offers:offer.offers.map(o=>({...o,quoteId:'hidden'}))});assert.equal(JSON.stringify(f.v.sample()).includes('hidden'),false);f.v.begin();f.v.confirm();f.draw({kind:'purchased',receipt:{...receipt,price:'0'}});assert.equal(f.v.sample().kind,'error');f.draw(offer);assert.equal(f.v.sample().kind,'buying');assert.equal(f.v.confirm(),false);
 f.draw({kind:'purchased',receipt:{...receipt,quoteId:'secret'}});assert.equal(f.v.sample().kind,'purchased');assert.equal(JSON.stringify(f.v.sample()).includes('secret'),false);
});
test('presentation emits only displayed row changes, independently from mutation sequence',()=>{
 const f=setup();assert.equal(f.v.present(),false);f.draw(offer);assert.equal(f.commands.length,0);
 assert.equal(f.v.present(),true);assert.deepEqual(f.commands,[['preview','1','blista']]);
 f.advance(1000);f.draw({...offer,remainingMs:25000});assert.equal(f.v.present(),false);
 f.v.move(1);assert.equal(f.v.present(),true);assert.deepEqual(f.commands.at(-1),['preview','2','futo']);
 f.v.begin();assert.equal(f.v.present(),false);f.v.confirm();assert.deepEqual(f.commands.at(-1),['command','1','choose','futo']);
 assert.equal(f.v.present(),false);f.v.rejected('1');f.v.cancel();assert.equal(f.v.present(),false);
 f.v.move(-1);assert.equal(f.v.present(),true);assert.deepEqual(f.commands.at(-1),['preview','3','blista']);
 f.v.close();assert.equal(f.v.present(),false);
});
test('only native active status for the current painted selection enables camera controls',()=>{
 const f=setup();f.draw(offer);f.v.present();assert.equal(f.v.controls(),null);assert.equal(f.v.control('right'),false);
 assert.equal(f.v.previewStatus(JSON.stringify({selectionId:'2',model:'blista',zoom:50})),false);
 assert.equal(f.v.previewStatus(JSON.stringify({selectionId:'1',model:'blista',zoom:50})),true);
 assert.equal(f.v.controls().zoom,50);assert.ok(f.v.control('right'));assert.deepEqual(f.commands.at(-1),['control','1','1','blista','right']);
 f.v.begin();assert.equal(f.v.controls(),null);assert.equal(f.v.control('in'),false);f.v.cancel();
 f.v.move(1);f.v.present();assert.equal(f.v.controls(),null);assert.equal(f.v.previewStatus(JSON.stringify({selectionId:'1',model:'blista',zoom:50})),false);
 assert.ok(f.v.previewStatus(JSON.stringify({selectionId:'2',model:'futo',zoom:100})));assert.equal(f.v.control('in'),false);assert.ok(f.v.control('out'));assert.deepEqual(f.commands.at(-1),['control','1','2','futo','out']);
 assert.equal(f.v.previewStatus(JSON.stringify({selectionId:'2',model:'futo',zoom:101})),false);assert.equal(f.v.controls(),null);f.v.previewStatus('null');assert.equal(f.v.controls(),null);f.v.close();assert.equal(f.v.control('left'),false);
});
