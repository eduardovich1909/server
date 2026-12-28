'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {installRefuelBrowserOwner}=require('../client_packages/regal/refuel-browser-owner');
const NS='regal:refuelUI:',g='a'.repeat(32),g2='b'.repeat(32),flush=()=>new Promise(r=>setImmediate(r));
function fixture(){let time=100,focus=null,connects=[],commands=[],browsers=[],handlers=new Map(),leaseSerial=0;
 const fire=(n,...a)=>{for(const cb of handlers.get(n)||[])cb(...a);};
 const mp={events:{add(n,f){handlers.set(n,[...(handlers.get(n)||[]),f]);}},gui:{cursor:{visible:false,show(a,b){this.visible=a&&b;}}},browsers:{new(url){const b={url,calls:[],destroyed:false,call(...a){this.calls.push(a);},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 const owner=installRefuelBrowserOwner(mp,{now:()=>time,acquireFocus:()=>focus?null:focus={id:++leaseSerial},isCurrent:lease=>focus===lease,releaseFocus:lease=>{if(focus===lease)focus=null;},connect:input=>{
  const c={input,closed:false,ready:async token=>{commands.push(['ready',token]);return true;},command:async(...a)=>{commands.push(['command',...a]);return true;},close(){this.closed=true;}};connects.push(c);input.receive(NS+'bind',connects.length===1?g:g2);return c;
 }});return {mp,owner,fire,browsers,commands,connects,replace:()=>focus={foreign:true},focus:()=>focus,advance:n=>{time+=n;fire('render');}};
}
test('private owner only connects actual DOM endpoint and forwards scoped ready and actions',async()=>{
 const f=fixture();assert.equal(f.owner.open({}),true);const b=f.browsers[0];assert.equal(b.url,'http://package/regal/refuel/index.html');
 f.fire('browserDomReady',{});assert.equal(f.connects.length,0);f.fire('browserDomReady',b);await flush();assert.equal(f.connects.length,1);
 assert.equal(f.connects[0].input.endpoint,b);assert.deepEqual(b.calls,[[NS+'bind',g]]);
 f.fire(NS+'command',g,'quote','Regular',1000);assert.equal(f.commands.length,0);
 f.fire(NS+'ready',g2);f.fire(NS+'ready',g);await flush();assert.deepEqual(f.commands,[['ready',g]]);
 assert.equal(f.connects[0].input.receive(NS+'state',g,JSON.stringify({kind:'ready'})),true);
 assert.equal(f.connects[0].input.receive(NS+'state',g2,'{}'),false);
 f.fire(NS+'command',g,'quote','Regular',1000,'bad');f.fire(NS+'command',g,'quote','Regular',1000);await flush();
 assert.deepEqual(f.commands,[['ready',g],['command',g,'quote','Regular',1000]]);
 f.fire(NS+'command',g,'close');assert.equal(b.destroyed,true);assert.equal(f.connects[0].closed,true);assert.equal(f.mp.gui.cursor.visible,false);
});
test('focus loss and stale endpoint cannot release replacement cursor or send payment',async()=>{
 const f=fixture();f.owner.open({});const b=f.browsers[0];f.fire('browserDomReady',b);await flush();f.fire(NS+'ready',g);await flush();
 f.replace();f.fire(NS+'command',g,'pay','1');assert.equal(b.destroyed,true);assert.equal(f.connects[0].closed,true);
 assert.equal(f.mp.gui.cursor.visible,true);assert.deepEqual(f.focus(),{foreign:true});assert.deepEqual(f.commands,[['ready',g]]);
 assert.equal(f.connects[0].input.receive(NS+'state',g,'{}'),false);
});
test('timeout and actual browser failure retire only owned browser; rejected foreign lifecycle is inert',async()=>{
 const f=fixture();f.owner.open({});f.fire('browserLoadingFailed',{});assert.equal(f.browsers[0].destroyed,false);f.advance(10000);assert.equal(f.browsers[0].destroyed,true);
 f.owner.open({});const b=f.browsers[1];f.fire('browserDomReady',b);await flush();f.fire('browserLoadingFailed',b);assert.equal(b.destroyed,true);assert.equal(f.connects[0].closed,true);
});
