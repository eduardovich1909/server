'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFleecaClientOwner}=require('../client_packages/regal/fleeca/native-client');
const UI='regal:fleecaUI:',gen='a'.repeat(32),other='b'.repeat(32);
function fixture(){
 let time=1000,selection={},availability={},modal=null,paused=false,alive=true,serial=0,clockHook=()=>{};
 const browsers=[],calls=[],cursor={visible:false,show(_,v){this.visible=v;}};
 const p={getHealth:()=>alive?200:0,isDead:()=>!alive,vehicle:null,isTypingInTextChat:false};
 const mp={players:{local:p},game:{ui:{isPauseMenuActive:()=>paused}},gui:{cursor},browsers:{new(url){
 const b={url,calls:[],call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 const options={clientUiAccepted:true,focusMenu:(name,on)=>{modal=on?name:null;},isMenuOpen:()=>modal!==null,ownsFocus:()=>modal==='fleeca',
 getSelectedGeneration:()=>selection,getAvailability:()=>availability,nextNonce:()=>String(++serial).padStart(32,'0'),
 requestAdmission:(nonce)=>{calls.push(['request',nonce]);return true;},forwardReady:(...a)=>{calls.push(['ready',...a]);return true;},
 forwardCommand:(...a)=>{calls.push(['command',...a]);return true;},onRetire:(...a)=>calls.push(['retire',...a]),now:()=>{clockHook();return time;}};
 const owner=createFleecaClientOwner(mp,options);
 return {mp,owner,options,p,browsers,calls,cursor,advance:n=>time+=n,availability:v=>availability=v,selection:v=>selection=v,
 modal:v=>modal=v,paused:v=>paused=v,alive:v=>alive=v,clockHook:v=>clockHook=v};
}
function admit(f,g=gen){const request=f.owner.interact(f.owner.interaction());assert.ok(request);const a=f.owner.admit(request.nonce,g);assert.ok(a);return a;}
function ready(f,a,g=gen){assert.equal(f.owner.browserDomReady(a.browser),true);assert.equal(f.owner.ready(a.lease,a.browser,g),true);}
function frame(revision,extra={}){return JSON.stringify({kind:'unavailable',balance:'0',payable:false,revision,...extra});}
test('explicit availability plus exact pending nonce; stale response cannot create browser or claim focus',()=>{
 const f=fixture();f.availability(null);assert.equal(f.owner.interact(null),null);f.availability({});
 const proof=f.owner.interaction();assert.equal(f.owner.interact({}),null);
 const a=f.owner.interact(proof);assert.ok(a);assert.equal(f.browsers.length,0);
 assert.equal(f.owner.admit(other,gen),null);f.advance(15000);assert.equal(f.owner.pulse(),false);
 const b=f.owner.interact(f.owner.interaction());assert.ok(b);assert.notEqual(a.nonce,b.nonce);
 assert.equal(f.owner.admit(a.nonce,gen),null);assert.equal(f.browsers.length,0);
 assert.ok(f.owner.admit(b.nonce,other));assert.equal(f.browsers.length,1);
});
test('actual browser reference and DOM confirmation gate bind, ready, monotonic allowed state and read-only command',()=>{
 const f=fixture(),a=admit(f);assert.equal(a.browser.url,'http://package/regal/fleeca/index.html');
 assert.equal(f.owner.browserDomReady({}),false);assert.equal(a.browser.calls.length,0);
 assert.equal(f.owner.ready(a.lease,a.browser,gen),false);
 ready(f,a);assert.deepEqual(a.browser.calls[0],[UI+'bind',gen]);
 assert.equal(f.owner.ready(a.lease,a.browser,gen),false);
 assert.equal(f.owner.deliver(a.lease,{},UI+'state',gen,frame(1)),false);
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(1)),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'pay',1),false);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),false);
 const unknown=frame(2,{kind:'unknown',balance:null,canRecover:true});
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,unknown),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',2),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',2),false);
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(3,{payable:true})),false);
 assert.equal(a.browser.destroyed,true);assert.equal(f.cursor.visible,false);
});
test('focus replacement, native health/pause, loading failure and exact close release only own browser/cursor',()=>{
 for(const revoke of [f=>f.paused(true),f=>f.alive(false),f=>f.selection({}),f=>f.availability(null),f=>{f.p.vehicle={};},f=>f.modal('inventory')]){
 const f=fixture(),a=admit(f);ready(f,a);revoke(f);assert.equal(f.owner.pulse(),false);assert.equal(a.browser.destroyed,true);
 }
 const f=fixture(),a=admit(f);ready(f,a);f.modal('inventory');f.owner.pulse();assert.equal(f.cursor.visible,true);
 const h=fixture(),b=admit(h);assert.equal(h.owner.browserLoadingFailed({}),false);assert.equal(h.owner.browserLoadingFailed(b.browser),true);
 assert.equal(b.browser.destroyed,true);assert.equal(h.cursor.visible,false);
 const j=fixture(),c=admit(j);ready(j,c);assert.equal(j.owner.command(c.lease,c.browser,gen,'close',0),true);
 assert.equal(c.browser.destroyed,true);assert.equal(j.owner.deliver(c.lease,c.browser,UI+'state',gen,frame(1)),false);
});
test('exact refusal, delayed native getters, first-state deadline and disposal remain fail closed',()=>{
 const f=fixture(),pending=f.owner.interact(f.owner.interaction());
 assert.equal(f.owner.refuse(other),false);assert.equal(f.owner.refuse(pending.nonce),true);
 assert.equal(f.owner.admit(pending.nonce,gen),null);assert.equal(f.browsers.length,0);
 const a=admit(f);a.browser.inputEnabled=false;
 // Native confirmation was already observed at admission; loss closes instead of waiting again.
 assert.equal(f.owner.browserDomReady(a.browser),false);assert.equal(a.browser.destroyed,true);
 const g=fixture(),b=admit(g);ready(g,b);g.advance(15000);assert.equal(g.owner.pulse(),false);
 assert.equal(b.browser.destroyed,true);
 const h=fixture(),c=admit(h);
 assert.equal(h.owner.dispose(),true);assert.equal(h.owner.dispose(),false);assert.equal(c.browser.destroyed,true);
 assert.equal(h.owner.interact(h.owner.interaction()),null);
});
test('state gaps and stale generations not admitted, invalid receipt or transport failure retire exact owner',()=>{
 const f=fixture(),a=admit(f);ready(f,a);
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',other,frame(1)),false);
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(2)),false);assert.equal(a.browser.destroyed,true);
 const h=fixture(),b=admit(h);ready(h,b);
 const receipt=frame(1,{kind:'receipt',balance:null,amount:'10',fee:'1',total:'11',account:'8',recipient:'Тест'});
 assert.equal(h.owner.deliver(b.lease,b.browser,UI+'state',gen,receipt),true);
 assert.equal(h.owner.command(b.lease,b.browser,gen,'refresh',1),true);
 assert.equal(h.owner.deliver(b.lease,b.browser,UI+'state',gen,frame(2,{kind:'receipt',balance:null,amount:'10',fee:'1',total:'10',account:'8',recipient:'Тест'})),false);
 assert.equal(b.browser.destroyed,true);
});
test('DOM-ready may precede native cursor confirmation, but bind waits for both and times out safely',()=>{
 const f=fixture();f.cursor.show=()=>{};
 const a=admit(f);assert.equal(f.owner.browserDomReady(a.browser),true);assert.equal(a.browser.calls.length,0);
 f.cursor.visible=true;assert.equal(f.owner.pulse(),true);assert.deepEqual(a.browser.calls[0],[UI+'bind',gen]);
 const g=fixture();g.cursor.show=()=>{};const b=admit(g);g.owner.browserDomReady(b.browser);
 g.advance(2000);assert.equal(g.owner.pulse(),false);assert.equal(b.browser.destroyed,true);
});

test('first positive native readiness observed after the deadline never binds or forwards ready',()=>{
 const f=fixture();f.cursor.show=()=>{};
 const a=admit(f);assert.equal(f.owner.browserDomReady(a.browser),true);
 f.advance(2001);f.cursor.visible=true;
 assert.equal(f.owner.pulse(),false);assert.equal(a.browser.destroyed,true);
 assert.equal(a.browser.calls.some(x=>x[0]===UI+'bind'),false);
 assert.equal(f.owner.ready(a.lease,a.browser,gen),false);
});

test('read command waits for server interval from preceding state, sends once, and never retries a lost reply',()=>{
 const f=fixture(),a=admit(f);ready(f,a);
 const unknown=rev=>frame(rev,{kind:'unknown',balance:null,canRecover:true});
 const sent=()=>f.calls.filter(x=>x[0]==='command');
 assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,unknown(1)),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),true);
 assert.equal(sent().length,0,'immediate CEF click must not send into rate limit');
 f.advance(999);assert.equal(f.owner.pulse(),true);assert.equal(sent().length,0);
 f.advance(1);assert.equal(f.owner.pulse(),true);assert.deepEqual(sent(),[['command',f.calls[0][1],gen,'recover',1]]);
 assert.equal(f.owner.pulse(),true);assert.equal(sent().length,1);
 f.advance(10);assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,unknown(2)),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',2),true);
 assert.equal(sent().length,1);
 f.advance(999);assert.equal(f.owner.pulse(),true);assert.equal(sent().length,1);
 f.advance(1);assert.equal(f.owner.pulse(),true);assert.equal(sent().length,2);
 f.advance(14999);assert.equal(f.owner.pulse(),true);
 f.advance(1);assert.equal(f.owner.pulse(),false,'missing response must release unusable UI');
 assert.equal(a.browser.destroyed,true);assert.equal(f.cursor.visible,false);assert.equal(sent().length,2);
});
test('queued read cannot escape exact focus/selection and closing remains immediate',()=>{
 for(const lose of [f=>f.modal('inventory'),f=>f.selection({}),f=>f.alive(false)]){
  const f=fixture(),a=admit(f);ready(f,a);
  assert.equal(f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(1,{kind:'unknown',balance:null,canRecover:true})),true);
  assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),true);lose(f);f.advance(1000);
  assert.equal(f.owner.pulse(),false);assert.equal(a.browser.destroyed,true);
  assert.equal(f.calls.some(x=>x[0]==='command'),false);
 }
 const f=fixture(),a=admit(f);ready(f,a);
 f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(1,{kind:'unknown',balance:null,canRecover:true}));
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),true);
 assert.equal(f.owner.command(a.lease,a.browser,gen,'close',1),true);
 f.advance(1000);assert.equal(f.owner.pulse(),false);
 assert.deepEqual(f.calls.filter(x=>x[0]==='command').map(x=>x[3]),['close']);
});
test('expired queued read cannot be dispatched after long render stall',()=>{
 const f=fixture(),a=admit(f);ready(f,a);
 f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(1,{kind:'unknown',balance:null,canRecover:true}));
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),true);
 f.advance(15000);assert.equal(f.owner.pulse(),false);
 assert.equal(f.calls.some(x=>x[0]==='command'),false);assert.equal(a.browser.destroyed,true);
});

test('last clock callback must not dispatch queued read after exact selection changes',()=>{
 const f=fixture(),a=admit(f);ready(f,a);
 f.owner.deliver(a.lease,a.browser,UI+'state',gen,frame(1,{kind:'unknown',balance:null,canRecover:true}));
 assert.equal(f.owner.command(a.lease,a.browser,gen,'recover',1),true);
 f.advance(1000);let clocks=0;f.clockHook(()=>{if(++clocks===3)f.selection({});});
 assert.equal(f.owner.pulse(),false);assert.equal(a.browser.destroyed,true);
 assert.equal(f.calls.some(x=>x[0]==='command'),false,'final clock changed selection before dispatch');
});
