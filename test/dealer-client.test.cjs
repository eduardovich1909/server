'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/dealer-client');
const NS='regal:dealer:',point={x:0,y:0,z:30,dimension:0},locations=[{id:'premium',point}],sessionId='a'.repeat(32),quoteId='b'.repeat(32);
const offers={code:'offers',dealerId:'premium',sessionId,expiresAt:1700000000000,balance:'1000',offers:[{model:'blista',label:'Blista',price:'100',quoteId}]};
const receipt={vehicle:{id:'3',model:'blista',label:'Blista'},price:'100',balanceAfter:'900'};
function setup(){
 let time=100000,blocked=false,owned=false,fail=null;const handlers=new Map(),requests=[];
 const p={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},position:point,dimension:0,vehicle:null,isTypingInTextChat:false};
 const mp={players:{local:p},events:{add(n,f){handlers.set(n,f)},callRemote(...a){requests.push(a);if(a[0]===NS+fail)throw Error('lost send');}},gui:{cursor:{visible:false},chat:{active:false}},game:{ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}}};
 const s=install(mp,{isMenuOpen:()=>blocked,ownsFocus:()=>owned,now:()=>time});
 const fire=(n,...a)=>handlers.get(n)?.(...a),advance=ms=>{time+=ms;return s.sample()},reply=(data,key=requests.at(-1)?.[1])=>fire(NS+'result',key,JSON.stringify(data));
 const select=(id='1')=>fire('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));
 const announce=(rows=locations)=>fire(NS+'points',JSON.stringify(rows));
 select();announce();return {s,p,mp,requests,fire,advance,reply,select,announce,focus:(v)=>{owned=v;blocked=v;mp.gui.cursor.visible=v;},blocked:v=>{blocked=v;},fail:v=>{fail=v;}};
}
function opened(f){assert.equal(f.s.interact('premium'),true);f.reply(offers);assert.equal(f.s.sample().kind,'offers');f.focus(true);f.advance(1150);}
test('closed native bridge accepts only selected configured point and one confirmed offer, no CEF terms',()=>{
 const f=setup(),{s,requests,p}=f;assert.equal(s.interaction(),'premium');f.blocked(true);assert.equal(s.interact('premium'),false);f.blocked(false);p.vehicle={};assert.equal(s.interact('premium'),false);p.vehicle=null;
 assert.equal(s.interact('fake'),false);assert.equal(s.interact('premium'),true);const open=requests.at(-1);assert.deepEqual(open.slice(2),['premium']);f.reply(offers,'old');assert.equal(s.sample().kind,'opening');f.reply(offers);const snap=s.sample();assert.equal(snap.kind,'offers');assert.deepEqual(snap.offers,[{model:'blista',label:'Blista',price:'100'}]);assert.equal(snap.balance,'1000');assert.equal(s.choose('blista'),false);f.focus(true);f.advance(1150);assert.equal(s.choose('bad'),false);assert.equal(s.choose('blista','wrong'),false);assert.equal(s.choose('blista'),true);assert.deepEqual(requests.at(-1).slice(2),[sessionId,quoteId]);assert.equal(s.choose('blista'),false);
 f.reply({code:'purchased',receipt});assert.equal(s.sample().kind,'purchased');assert.deepEqual(s.sample().receipt,receipt);assert.equal(requests.filter(a=>a[0]===NS+'buy').length,1);assert.ok(requests.some(a=>a[0]===NS+'close'&&a[1]===open[1]));
});
test('lost buy response is exact settlement only, with bounded attempts and no new offer',()=>{
 const f=setup();opened(f);assert.equal(f.s.choose('blista'),true);const buy=f.requests.at(-1)[1];f.advance(8100);assert.equal(f.requests.at(-1)[0],NS+'settle');assert.deepEqual(f.requests.at(-1).slice(2),[quoteId]);f.reply({code:'purchased',receipt},buy);assert.notEqual(f.s.sample().kind,'purchased');
 for(let i=0;i<3;i++){f.reply({code:'unknown'});f.advance(1300);}assert.equal(f.s.sample().kind,'unknown');assert.equal(f.requests.filter(a=>a[0]===NS+'settle').length,3);f.focus(false);f.advance(10000);assert.equal(f.s.interact('premium'),false);assert.equal(f.s.retrySettlement(),true);f.reply({code:'settled',receipt});assert.equal(f.s.sample().kind,'purchased');assert.equal(f.requests.filter(a=>a[0]===NS+'buy').length,1);
});
test('malformed or mismatched receipt remains unknown; closing or leaving preserves exact read',()=>{
 const f=setup();opened(f);f.s.choose('blista');f.reply({code:'purchased',receipt:{...receipt,price:'1'}});f.focus(false);f.p.position={...point,x:100};f.advance(1300);assert.equal(f.requests.at(-1)[0],NS+'settle');f.reply({code:'settled',receipt:{...receipt,vehicle:{...receipt.vehicle,model:'other'}}});assert.notEqual(f.s.sample().kind,'purchased');f.advance(1300);f.reply({code:'settled',receipt});assert.equal(f.s.sample().kind,'purchased');
});
test('auth reset never exposes another character receipt or late offer; exact same character may reconcile',()=>{
 const f=setup();opened(f);f.s.choose('blista');const old=f.requests.at(-1)[1];f.fire('regal:auth:open');f.focus(false);f.reply({code:'purchased',receipt},old);assert.equal(f.s.sample(),undefined);f.select('2');f.announce();assert.equal(f.s.interaction(),'premium');assert.notEqual(f.s.sample().kind,'unknown');f.select('1');f.announce();f.advance(1300);assert.equal(f.requests.at(-1)[0],NS+'settle');f.reply({code:'settled',receipt});assert.equal(f.s.sample().kind,'purchased');
});
test('expiry, invalid points, stale open, death and other focus fail closed',()=>{
 const f=setup();f.announce([...locations,{id:'another',point:{...point,x:7}}]);assert.equal(f.s.interaction(),null);f.announce();assert.equal(f.s.interact(),true);const key=f.requests.at(-1)[1];f.advance(8100);f.reply(offers,key);assert.notEqual(f.s.sample().kind,'offers');f.advance(1300);assert.equal(f.s.interact(),true);f.reply(offers);f.focus(true);f.advance(31000);assert.equal(f.s.choose('blista'),false);f.focus(false);f.advance(1300);assert.equal(f.s.interact(),true);f.blocked(true);f.reply(offers);assert.notEqual(f.s.sample().kind,'offers');f.blocked(false);f.advance(1300);assert.equal(f.s.interact(),true);f.fire('playerDeath');f.reply(offers);assert.notEqual(f.s.sample()?.kind,'offers');
});
test('unknown send exception and explicit close never repeat buy; valid denial is not a debit',()=>{
 const f=setup();opened(f);f.fail('buy');f.s.choose('blista');f.fail(null);f.s.close();f.focus(false);f.advance(1300);assert.equal(f.requests.at(-1)[0],NS+'settle');f.reply({code:'settled',receipt});assert.equal(f.s.sample().kind,'purchased');assert.equal(f.requests.filter(a=>a[0]===NS+'buy').length,1);
 const g=setup();opened(g);g.s.choose('blista');g.reply({code:'priceChanged'});assert.equal(g.s.sample().kind,'error');assert.equal(g.s.sample().code,'priceChanged');g.advance(10000);assert.equal(g.requests.filter(a=>a[0]===NS+'settle').length,0);
});
test('native position accessors and focus loss after ownership; invalid selected state resets',()=>{
 const f=setup();class Vector{get x(){return 0;}get y(){return 0;}get z(){return 30;}}f.p.position=new Vector();assert.equal(f.s.interaction(),'premium');opened(f);f.focus(false);assert.notEqual(f.s.sample().kind,'offers');assert.ok(f.requests.some(r=>r[0]===NS+'close'));f.advance(1300);assert.equal(f.s.interact(),true);f.reply(offers);f.fire('regal:characters:state','{"status":"selected"}');assert.equal(f.s.sample(),undefined);
});
test('invalid offers cannot expose data or send a purchase even before next render',()=>{
 for(const invalid of [{...offers,dealerId:'other'},{...offers,expiresAt:0},{...offers,balance:'9007199254740992'},{...offers,offers:[...offers.offers,...offers.offers]},{...offers,offers:[{...offers.offers[0],price:'0'}]}]){
  const f=setup();assert.equal(f.s.interact(),true);f.reply(invalid);f.focus(true);f.advance(1300);assert.equal(f.s.choose('blista'),false);assert.equal(f.requests.filter(r=>r[0]===NS+'buy').length,0);
 }
});
test('restart discovers old receipt on explicit showroom entry; only focused acknowledgement clears it',()=>{
 const f=setup();assert.equal(f.s.interact(),true);f.reply({code:'recoveryRequired'});assert.equal(f.s.sample().kind,'recovering');f.advance(1150);assert.deepEqual(f.requests.at(-1).slice(0,1),[NS+'recover']);assert.equal(f.requests.at(-1).length,2);
 f.reply({code:'pendingReceipt',quoteId,receipt});assert.deepEqual(f.s.sample(),{kind:'purchased',receipt,near:false});
 f.s.close();f.s.dismiss();f.advance(1150);assert.equal(f.s.sample().kind,'purchased');assert.equal(f.s.interact(),false);assert.equal(f.s.acknowledge(),false);f.focus(true);
 assert.equal(f.s.acknowledge('fake'),false);assert.equal(f.s.acknowledge(),true);assert.deepEqual(f.requests.at(-1).slice(2),[quoteId]);assert.equal(f.s.sample().kind,'acknowledging');assert.equal(f.s.acknowledge(),false);
 f.reply({code:'acknowledged'});assert.equal(f.s.sample().kind,'idle');assert.equal(f.requests.filter(r=>r[0]===NS+'ack').length,1);assert.equal(f.requests.filter(r=>r[0]===NS+'buy').length,0);
 f.focus(false);f.advance(1150);assert.equal(f.s.interact(),true);
});
test('lost acknowledgement is read-only recovery, late replies and invalid data never clear confirmation',()=>{
 const f=setup();opened(f);f.s.choose('blista');f.reply({code:'purchased',receipt});f.advance(1150);assert.equal(f.s.acknowledge(),true);const ack=f.requests.at(-1)[1];
 f.s.close();f.focus(false);f.advance(8100);assert.equal(f.requests.at(-1)[0],NS+'recover');f.reply({code:'acknowledged'},ack);
 for(let i=0;i<3;i++){f.reply({code:'pendingReceipt',quoteId,receipt:{...receipt,price:'0'}});f.advance(1150);}
 assert.equal(f.s.sample().kind,'recoveryUnknown');assert.deepEqual(f.s.sample().receipt,receipt);assert.equal(f.s.interact(),false);
 assert.equal(f.s.retryRecovery(),true);f.reply({code:'pendingReceipt',quoteId,receipt});assert.equal(f.s.sample().kind,'purchased');assert.equal(f.requests.filter(r=>r[0]===NS+'ack').length,1);
 f.focus(true);f.advance(1150);assert.equal(f.s.acknowledge(),true);f.reply({code:'unknown'});f.advance(1150);f.reply({code:'none'});assert.equal(f.s.sample().kind,'idle');assert.equal(f.requests.filter(r=>r[0]===NS+'buy').length,1);
});
test('recoveryRequired on buy is a denial of that intent and discovers the prior independent receipt',()=>{
 const f=setup();opened(f);f.s.choose('blista');f.reply({code:'recoveryRequired'});f.advance(1150);
 const old='d'.repeat(32),previous={vehicle:{id:'9',model:'futo',label:'Futo'},price:'200',balanceAfter:'800'};
 assert.equal(f.requests.at(-1)[0],NS+'recover');f.reply({code:'pendingReceipt',quoteId:old,receipt:previous});assert.equal(f.s.sample().kind,'purchased');assert.deepEqual(f.s.sample().receipt,previous);f.advance(1150);assert.equal(f.s.acknowledge(),true);assert.deepEqual(f.requests.at(-1).slice(2),[old]);assert.equal(f.requests.filter(r=>r[0]===NS+'settle').length,0);
});
test('late discovery or acknowledgement cannot reveal or clear another selected character state',()=>{
 const f=setup();f.s.interact();f.reply({code:'recoveryRequired'});f.advance(1150);const key=f.requests.at(-1)[1];f.select('2');f.announce();f.reply({code:'pendingReceipt',quoteId,receipt},key);assert.equal(f.s.sample().kind,'idle');assert.equal(f.s.acknowledge(),false);
 f.select('1');f.announce();f.s.interact();f.reply({code:'recoveryRequired'});f.advance(1150);f.reply({code:'pendingReceipt',quoteId,receipt});f.focus(true);f.advance(1150);f.s.acknowledge();const ack=f.requests.at(-1)[1];f.select('2');f.focus(false);f.announce();f.reply({code:'acknowledged'},ack);assert.equal(f.s.sample().kind,'idle');assert.equal(f.s.sample().receipt,undefined);
});
test('failed ack transport keeps the receipt until an authenticated recovery, never repeats a write',()=>{
 const f=setup();opened(f);f.s.choose('blista');f.reply({code:'purchased',receipt});f.advance(1150);f.fail('ack');assert.equal(f.s.acknowledge(),true);f.fail(null);f.advance(1150);assert.equal(f.requests.at(-1)[0],NS+'recover');f.reply({code:'pendingReceipt',quoteId,receipt});assert.equal(f.s.sample().kind,'purchased');
 f.p.health=0;f.advance(1150);assert.equal(f.s.acknowledge(),false);f.p.health=100;f.focus(false);assert.equal(f.s.acknowledge(),false);assert.equal(f.requests.filter(r=>r[0]===NS+'ack').length,1);
});
test('discovery cannot equate missing schema or malformed token with no pending receipt',()=>{
 const f=setup();f.s.interact();f.reply({code:'recoveryRequired'});f.advance(1150);f.reply({code:'unknown'});f.advance(1150);f.reply({code:'pendingReceipt',quoteId:'bad',receipt});f.advance(1150);f.reply({code:'denied'});f.advance(1150);
 assert.equal(f.s.sample().kind,'recoveryUnknown');assert.equal(f.s.interact(),false);assert.equal(f.s.acknowledge(),false);assert.equal(f.s.retryRecovery(),true);
 f.reply({code:'none'});assert.equal(f.s.sample().kind,'idle');assert.equal(f.requests.filter(r=>r[0]===NS+'open').length,1);assert.equal(f.requests.filter(r=>r[0]===NS+'ack').length,0);
});
test('native-only scene context is scoped to the current focused offer and confirmed model list',()=>{
 const f=setup(),scene={id:'premium',preview:{x:10,y:0,z:30,dimension:0,heading:90},camera:{x:10,y:8,z:33,dimension:0,fov:40},target:{x:10,y:0,z:31,dimension:0}};
 assert.equal(f.s.previewContext(),null);assert.ok(f.s.interact('premium'));f.reply({...offers,scene});assert.equal(f.s.previewContext(),null);
 f.focus(true);f.advance(1150);const ctx=f.s.previewContext();assert.deepEqual(ctx,{dealerId:'premium',point,scene,models:['blista']});assert.ok(Object.isFrozen(ctx.scene));assert.equal(f.s.sample().scene,undefined);assert.equal(f.s.sample().sessionId,undefined);
 assert.ok(f.s.choose('blista'));assert.equal(f.s.previewContext(),null);
 const g=setup();g.s.interact('premium');g.reply({...offers,scene:{...scene,id:'other'}});g.focus(true);g.advance(1150);assert.equal(g.s.previewContext(),null);assert.equal(g.s.sample().kind,'offers');
 const h=setup();h.s.interact('premium');h.reply({...offers,scene});h.focus(true);h.advance(1150);assert.ok(h.s.previewContext());h.p.position={...point,x:5};assert.equal(h.s.previewContext(),null);
});
test('method-only native showroom E and focused offer; absent/dead native proof denies purchase',()=>{
 const f=setup();delete f.p.health;f.p.getHealth=()=>100;f.p.isDead=()=>false;
 assert.equal(f.s.interaction(),'premium');opened(f);f.p.isDead=()=>true;assert.equal(f.s.choose('blista'),false);
 f.p.isDead=undefined;assert.equal(f.s.interaction(),null);assert.equal(f.requests.filter(r=>r[0]===NS+'buy').length,0);
});
