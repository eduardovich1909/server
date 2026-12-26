'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const install=require('../client_packages/regal/dealer-ui-client');
const {createDealerView}=require('../client_packages/regal/dealer/view');
const NS='regal:dealer:',UI='regal:dealerUI:',point={x:0,y:0,z:30,dimension:0};
const quoteId='b'.repeat(32),sessionId='a'.repeat(32);
const offers={code:'offers',dealerId:'premium',sessionId,expiresAt:1700000000000,balance:'1000',offers:[{model:'blista',label:'Blista',price:'100',quoteId}]};
const receipt={vehicle:{id:'3',model:'blista',label:'Blista'},price:'100',balanceAfter:'900'};
function setup(createPreview){
 let time=100000,fail=null,gen=0;const handlers=new Map(),requests=[],browsers=[],menus=new Set();
 const p={health:100,getHealth(){return this.health;},isDead(){return this.health<=0;},position:point,dimension:0,vehicle:null,isTypingInTextChat:false};
 const fire=(n,...args)=>{for(const f of handlers.get(n)||[])f(...args);};
 const cursor={visible:false,show(a,b){this.visible=a&&b;}};
 const mp={players:{local:p},events:{add(n,f){handlers.set(n,[...(handlers.get(n)||[]),f]);},callRemote(...a){requests.push(a);if(fail==='remote:'+a[0])throw Error('transport');}},
  gui:{cursor,chat:{active:false}},game:{ui:{isPauseMenuActive:()=>false,isTextChatActive:()=>false}},
  browsers:{new(url){if(fail==='create')throw Error('create');const calls=[],b={url,calls,destroyed:false,destroy(){this.destroyed=true;},call(name,...args){calls.push([name,...args]);if(fail==='call')throw Error('call');if(name===UI+'bind')fire(UI+'ready',args[0]);if(name===UI+'state')view.update(args[1]);if(name===UI+'rejected')view.rejected(args[1]);}};
   let generation;const view=createDealerView({now:()=>time,emit:(name,...args)=>fire(UI+name,generation,...args)});b.view=view;b.bind=()=>{fire('browserDomReady',b);generation=calls.find(x=>x[0]===UI+'bind')?.[1];return generation;};browsers.push(b);return b;}}};
 const s=install(mp,{focusMenu:(n,o)=>o?menus.add(n):menus.delete(n),isMenuOpen:()=>menus.size>0,ownsFocus:()=>menus.size===1&&menus.has('dealer'),...(createPreview?{createPreview}:{}),now:()=>time,nextGeneration:()=>String(++gen).padStart(32,'0')});
 const select=(id='1')=>fire('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));
 const announce=()=>fire(NS+'points',JSON.stringify([{id:'premium',point}]));
 select();announce();
 return {s,p,mp,menus,requests,browsers,fire,select,announce,fail:v=>fail=v,advance:ms=>{time+=ms;fire('render');},reply:(d,key=requests.at(-1)?.[1])=>fire(NS+'result',key,JSON.stringify(d))};
}
function open(f){assert.equal(f.s.interaction(),'premium');assert.equal(f.s.interact('premium'),true);const b=f.browsers.at(-1),g=b.bind();f.reply(offers);f.advance(1150);assert.equal(b.view.sample().kind,'offer');return {b,g};}
const count=(f,a)=>f.requests.filter(r=>r[0]===NS+a).length;
test('exact browser handshake, stale generation and strict command, actual CEF presenter buys and acknowledges once',()=>{
 const f=setup();assert.equal(f.s.interact('wrong'),false);assert.equal(f.s.interact('premium'),true);
 const b=f.browsers[0];f.fire('browserDomReady',{});f.fire(UI+'ready','1'.repeat(32));assert.equal(b.calls.length,0);
 f.fire(UI+'command','1'.repeat(32),'1','choose','blista');assert.equal(count(f,'buy'),0);
 const g=b.bind();f.reply(offers);f.advance(1150);assert.equal(b.view.sample().kind,'offer');assert.ok(!JSON.stringify(b.calls).includes(quoteId));assert.ok(!JSON.stringify(b.calls).includes(sessionId));
 f.fire(UI+'command',g,'2','choose','blista');f.fire(UI+'command','2'.repeat(32),'1','choose','blista');assert.equal(count(f,'buy'),0);
 assert.ok(b.view.begin());assert.ok(b.view.confirm());assert.equal(count(f,'buy'),1);f.fire(UI+'command',g,'1','choose','blista');assert.equal(count(f,'buy'),1);
 f.reply({code:'purchased',receipt});f.advance(1150);assert.equal(b.view.sample().kind,'purchased');assert.ok(b.view.acknowledge());assert.equal(count(f,'ack'),1);f.reply({code:'acknowledged'});f.advance(200);assert.equal(b.destroyed,true);assert.equal(f.menus.size,0);assert.equal(f.mp.gui.cursor.visible,false);
});
test('failed known send is exactly rejected; lost send does not unlock or repeat; close and explicit reopen recovery',()=>{
 const f=setup();const {b,g}=open(f);f.fire(UI+'command',g,'1','choose','bad');assert.ok(b.calls.some(c=>c[0]===UI+'rejected'&&c[2]==='1'));assert.equal(count(f,'buy'),0);
 f.fail('remote:'+NS+'buy');f.fire(UI+'command',g,'2','choose','blista');assert.equal(count(f,'buy'),1);assert.ok(!b.calls.some(c=>c[0]===UI+'rejected'&&c[2]==='2'));
 f.fail(null);f.fire(UI+'close',g);assert.ok(b.destroyed);f.advance(1300);assert.equal(count(f,'settle'),1);f.reply({code:'settled',receipt});f.advance(1300);assert.equal(f.browsers.length,1);assert.equal(f.s.interaction(),'premium');assert.equal(f.s.interact('premium'),true);const b2=f.browsers[1],g2=b2.bind();assert.notEqual(g,g2);assert.equal(b2.view.sample().kind,'purchased');f.fire(UI+'close',g);f.fire(UI+'command',g,'1','acknowledge');assert.equal(b2.destroyed,false);assert.equal(count(f,'ack'),0);b2.view.acknowledge();assert.equal(count(f,'ack'),1);
});
test('create/call/timeout failures revoke session and release only own modal',()=>{
 for(const failure of ['create','call','timeout']){const f=setup();f.fail(failure);assert.equal(f.s.interact('premium'),failure!=='create');if(failure==='call')f.browsers[0].bind();f.advance(10100);assert.equal(f.menus.size,0);assert.equal(f.mp.gui.cursor.visible,false);assert.ok(count(f,'close')>=1);assert.equal(count(f,'buy'),0);}
 const f=setup(),{b,g}=open(f);f.menus.add('inventory');f.fire(UI+'command',g,'1','choose','blista');assert.equal(count(f,'buy'),0);assert.equal(b.destroyed,true);assert.deepEqual([...f.menus],['inventory']);assert.ok(f.mp.gui.cursor.visible);
});
test('death, leaving point, chat, identity change and appearance revoke browser without ack',()=>{
 for(const stop of [f=>f.fire('playerDeath'),f=>{f.p.position={...point,x:5};},f=>{f.p.isTypingInTextChat=true;},f=>f.select('2'),f=>f.fire('regal:appearance:open')]){
  const f=setup(),{b,g}=open(f);stop(f);f.fire(UI+'command',g,'1','choose','blista');f.advance(200);assert.equal(b.destroyed,true);assert.equal(count(f,'buy'),0);assert.equal(count(f,'ack'),0);
 }
});
test('ack lost after closing restores only through explicit user interaction, never automatically reopens',()=>{
 const f=setup(),{b,g}=open(f);b.view.begin();b.view.confirm();f.reply({code:'purchased',receipt});f.advance(1150);b.view.acknowledge();f.fire(UI+'close',g);f.advance(8100);assert.equal(count(f,'recover'),1);f.reply({code:'none'});f.advance(1300);assert.equal(f.browsers.length,1);assert.equal(count(f,'ack'),1);assert.equal(count(f,'buy'),1);assert.equal(f.s.interaction(),'premium');
});
test('a command between native result and next displayed frame cannot act on unseen receipt',()=>{
 const f=setup(),{b,g}=open(f);b.view.begin();b.view.confirm();f.reply({code:'purchased',receipt});
 f.fire(UI+'command',g,'2','acknowledge');assert.equal(count(f,'ack'),0);assert.equal(b.destroyed,true);
 f.advance(1300);assert.equal(f.s.interaction(),'premium');assert.equal(f.s.interact('premium'),true);const b2=f.browsers[1];b2.bind();assert.equal(b2.view.sample().kind,'purchased');
});
test('a foreign DOM-ready/loading failure and duplicate bind do not release current window',()=>{
 const f=setup(),{b,g}=open(f);f.fire('browserDomReady',b);f.fire('browserLoadingFailed',{});f.fire(UI+'ready',g);assert.equal(b.calls.filter(c=>c[0]===UI+'bind').length,1);assert.equal(b.destroyed,false);
 f.fire('browserLoadingFailed',b);assert.equal(b.destroyed,true);assert.equal(count(f,'buy'),0);
});

test('presentation is scoped to visible offers, separate from purchase, and cleanup keeps ticking after close',()=>{
 const seen=[];let context,instances=0;
 const f=setup((_mp,o)=>{instances++;context=o.getContext;return {select(m){seen.push(['select',m,context()]);},stop(){seen.push(['stop']);},tick(){seen.push(['tick']);}};});
 assert.ok(f.s.interact('premium'));const b=f.browsers[0];const g=b.bind();
 f.fire(UI+'preview',g,'1','blista');assert.equal(seen.filter(x=>x[0]==='select').length,0);
 f.reply({...offers,offers:[...offers.offers,{...offers.offers[0],model:'futo',label:'Futo',quoteId:'c'.repeat(32)}]});f.advance(1150);
 f.fire(UI+'preview',g,'2','futo');f.fire(UI+'preview',g,'1','bad');f.fire(UI+'preview',g,'1','blista','extra');
 assert.ok(b.view.present());assert.deepEqual(seen.filter(x=>x[0]==='select'),[['select','blista',null]]);
 f.fire(UI+'preview',g,'1','futo');assert.ok(b.view.move(1));assert.ok(b.view.present());
 assert.deepEqual(seen.filter(x=>x[0]==='select'),[['select','blista',null],['select','futo',null]]);
 assert.equal(count(f,'buy'),0);assert.equal(context(),null);assert.equal(instances,1);
 b.view.close();assert.ok(b.destroyed);assert.equal(seen.at(-1)[0],'stop');f.advance(200);assert.equal(seen.at(-1)[0],'tick');
 f.fire(UI+'preview',g,'3','blista');assert.equal(seen.filter(x=>x[0]==='select').length,2);
});
