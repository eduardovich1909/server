'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto'),{PGlite}=require('@electric-sql/pglite');
const root=path.join(__dirname,'../packages/rp'),NS='regal:fleeca:',UI='regal:fleecaUI:';
const point=(x,y,z=30)=>({x,y,z,dimension:0});
const config={bind:'127.0.0.1',announce:false,port:22205};
const hash=s=>createHash('sha256').update(s).digest('hex');
function profile(){return {locations:[{id:'fixture-branch',kind:'branch',point:point(2500,1000),radius:3,npc:{role:'bank-clerk',model:'fixture_clerk',heading:90}},{id:'fixture-atm',kind:'atm',point:point(2515,1000),radius:2}],reservations:[]};}
function env(){const text=JSON.stringify(profile());return {REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_AUTH_ENABLED:'1',REGAL_FLEECA_READ_ENABLED:'1',REGAL_PRIVATE_FLEECA_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_FLEECA_UI_ACCEPTED:'1',REGAL_PRIVATE_FLEECA_PROFILE_JSON:text,REGAL_PRIVATE_FLEECA_PROFILE_SHA256:hash(text)};}
function boot(e,conf=config,store=null){
 const events=new Map(),warnings=[],out=[],peds=new Map(),intervals=[],p={id:1,health:100,armour:0,dimension:0,position:point(0,0),vehicle:null,call(name,args){out.push([name,...args]);client?.emit(name,...args);},spawn(position){this.position=position;},outputChatBox(){}};
 let identity=null,spawn,client=null,access=0,serial=0,serverTime=1000;
 const pool=m=>({toArray:()=>[...m.values()],at:i=>m.get(i),exists:x=>m.get(x?.id)===x});
 const mp={world:{time:{hour:10,minute:0}},events:{add(n,f){events.set(n,[...(events.get(n)||[]),f]);},remove(n,f){const a=(events.get(n)||[]).filter(x=>x!==f);if(a.length)events.set(n,a);else events.delete(n);},addCommand(){}},players:{...pool(new Map([[1,p]])),length:1},peds:{...pool(peds),new(model,position,opts){const ped={id:++serial,model,position,heading:opts.heading,dimension:opts.dimension,destroy(){peds.delete(ped.id);}};peds.set(ped.id,ped);return ped;}},Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},joaat:()=>101};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env:e},console:{warn:m=>warnings.push(m),error:m=>warnings.push(m)},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/session')return {install:(_m,_s,fn)=>{spawn=fn;return {ready(){},selectedContext:q=>q===p&&identity?{...identity}:null,selectedIdentity:q=>q===p?identity:null};}};
  if(k==='./accounts/store')return {loader:()=>({})};if(k==='./accounts/session')return {installAuth:()=>({owner:()=>identity?.owner})};
  if(k==='./economy/fleeca-private-boot'){const real=require(path.join(root,k));return {...real,install:(m,o)=>real.install(m,{...o,now:()=>serverTime})};}
  if(k==='./characters/database')return {connect:()=>{access++;assert.ok(store);return {store:async()=>store};}};
  return require(path.join(root,k));
 },setInterval:(fn,delay)=>{intervals.push({fn,delay});return intervals.length;},clearInterval(){}});
 return {events,warnings,out,p,peds,mp,intervals,advance:n=>serverTime+=n,access:()=>access,connect:c=>client=c,async select(id){spawn(p,{id,firstName:'Анна',lastName:'Север'},{owner:'fixture'});identity=Object.freeze({owner:'fixture',characterId:id});client?.emit('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));await Promise.resolve();},tick(){intervals.filter(x=>x.delay===250).forEach(x=>x.fn());},async fire(n,...a){let r;for(const fn of events.get(n)||[])r=await fn(p,...a);return r;}};
}
test('ordinary boot registers read-only branch only in isolated pinned pilot; no database read or NPC otherwise',()=>{
 const good=boot(env());assert.equal(good.events.get(NS+'interact')?.length,1);assert.equal(good.events.get(NS+'refreshAvailability')?.length,1);assert.equal(good.peds.size,1);assert.equal(good.access(),0);
 for(const [patch,conf] of [[{REGAL_FLEECA_READ_ENABLED:'0'},config],[{REGAL_PRIVATE_FLEECA_PROFILE_SHA256:'0'.repeat(64)},config],[{REGAL_PRIVATE_FLEECA_NATIVE_ACCEPTED:'0'},config],[{REGAL_PRIVATE_FLEECA_UI_ACCEPTED:'0'},config],[{REGAL_PRIVATE_REFUEL_ENABLED:'1'},config],[{REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED:'1'},config],[{REGAL_INVENTORY_ENABLED:'1'},config],[{REGAL_PHONE_PREVIEW_ENABLED:'1'},config],[{}, {...config,port:22005}],[{}, {...config,announce:true}]]){
  const f=boot({...env(),...patch},conf);assert.equal(f.events.has(NS+'interact'),false,JSON.stringify(patch));assert.equal(f.events.has(NS+'refreshAvailability'),false);assert.equal(f.peds.size,0);assert.equal(f.access(),0);
 }
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_FLEECA_READ_ENABLED,false);
});
test('native clock, branch ped and walk-in discovery open only read-only banking via actual boot, not ATM, and revoke on closure',async t=>{
 const db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};
 const {Store,migrate}=require('../packages/rp/characters/store'),bank=require('../packages/rp/economy/fleeca'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 await migrate(c);await bank.prepareOpeningIntents(c);const store=new Store(c),a={owner:'fixture',characterId:(await store.create('fixture','fleeca','Анна','Север')).id};
 await applyCash(c,{...a,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
 assert.equal((await bank.openWithCard(c,policy,{...a,branchId:'fixture-branch',operationKey:'bank:open:paid',...bank.quoteOpening(policy,'standard')})).code,'opened');
 const f=boot(env(),config,store);await f.select(a.characterId);f.tick();assert.equal(f.out.some(x=>x[0]===NS+'availability'),false);assert.equal(f.access(),0);
 f.p.position=profile().locations[1].point;f.tick();assert.equal(f.out.some(x=>x[0]===NS+'availability'),false);
 f.p.position=profile().locations[0].point;f.tick();assert.equal(JSON.parse(f.out.at(-1)[1]).available,true);
 const nonce='1'.repeat(32);assert.equal(await f.fire(NS+'interact',nonce),true);const g=f.out.at(-1)[2];
 assert.equal(await f.fire(NS+'ready',nonce,g),true);assert.equal(await f.fire(NS+'refreshAvailability',1),false,'a live branch menu may not be rotated by a global hint request');const view=JSON.parse(f.out.at(-1)[3]);assert.equal(view.payable,false);assert.equal(view.balance,'0');
 assert.equal(await f.fire(NS+'command',nonce,g,'pay',view.revision),false);assert.equal(await readCash(c,a.owner,a.characterId),'90');
 f.mp.world.time.hour=13;f.tick();assert.ok(f.out.some(x=>x[0]===NS+'invalidate'&&x[1]===nonce));assert.equal(await f.fire(NS+'ready',nonce,g),false);
 assert.equal(JSON.parse(f.out.filter(x=>x[0]===NS+'availability').at(-1)[1]).available,false);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_cash_ledger')).rows[0].n,2);
});
test('generated client has sole E, exact fresh branch hint and read-only real CEF; unrelated DOM and stale wire cannot open or pay',async t=>{
 const db=new PGlite(),c={query:(...args)=>db.query(...args),tx:fn=>db.transaction(fn)};t.after(()=>db.close());
 const {Store,migrate}=require('../packages/rp/characters/store'),bank=require('../packages/rp/economy/fleeca'),{applyCash,readCash}=require('../packages/rp/economy/cash');
 await migrate(c);await bank.prepareOpeningIntents(c);const store=new Store(c),a={owner:'fixture',characterId:(await store.create('fixture','fleeca-client','Анна','Север')).id};
 await applyCash(c,{...a,operationKey:'fixture:cash',source:'fixture:credit',delta:'100'});
 const policy=bank.createOpeningPolicy({version:'fixture-v1',fees:{standard:'10',premium:'20',luxury:'30'}});
 await bank.openWithCard(c,policy,{...a,branchId:'fixture-branch',operationKey:'bank:open:paid',...bank.quoteOpening(policy,'standard')});
 const f=boot(env(),config,store),events=new Map(),keys=new Map(),remote=[],sent=[],browsers=[],timers=[];let clock=1000,paused=false,loseCancel=false,loseClose=false;
 const emit=(n,...args)=>{for(const cb of events.get(n)||[])cb(...args);};class Clock extends Date{static now(){return clock;}}
 const local={id:1,handle:1,dimension:0,get position(){return f.p.position;},get vehicle(){return f.p.vehicle;},getHealth:()=>100,isDead:()=>false,isTypingInTextChat:false};
 const gui={cursor:{visible:false,show(a,b){this.visible=a&&b;}},chat:{active:false,push(){},activate(){},show(){}}};
 const client={players:{local},gui,game:{vehicle:{getModelNumberOfSeats:()=>4},ui:{isPauseMenuActive:()=>paused,isTextChatActive:()=>false}},events:{add(n,fn){events.set(n,[...(events.get(n)||[]),fn]);},callRemote(n,...args){remote.push([n,...args]);sent.push([n,...args]);}},keys:{bind(n,up,fn){keys.set(n,[...(keys.get(n)||[]),fn]);}},browsers:{new(url){
  const b={url,calls:[],destroyed:false,destroy(){this.destroyed=true;},call(...args){this.calls.push(args);}};browsers.push(b);
  if(url.includes('/fleeca/')){
   const elements={},cefEvents={};const element=()=>({listeners:{},style:{setProperty(){}},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}});
   const document={getElementById(i){return elements[i]||(elements[i]=element());}};document.getElementById('stage').hidden=true;
   const cefMp={events:{add:(k,v)=>cefEvents[k]=v},trigger:emit};vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/fleeca/app.js'),'utf8'),{window:{mp:cefMp},mp:cefMp,document,innerWidth:1920,innerHeight:1080,addEventListener(){}});
   b.elements=elements;b.call=(n,...args)=>{b.calls.push([n,...args]);cefEvents[n]?.(...args);};
  }return b;
 }}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp:client,Date:Clock,setTimeout:()=>1,clearTimeout(){},setInterval(fn){timers.push(fn);return timers.length;},clearInterval(){}});
 f.connect({emit});const drain=async()=>{let n=0;while(remote.length){assert.ok(++n<30);const [event,...args]=remote.shift();if(loseCancel&&event===NS+'cancel'){loseCancel=false;continue;}if(loseClose&&event===NS+'command'&&args[2]==='close'){loseClose=false;continue;}await f.fire(event,...args);await Promise.resolve();}};
 const tick=async()=>{clock+=100;f.tick();emit('render');timers.forEach(fn=>fn());await drain();};const press=async()=>{assert.equal(keys.get(0x45).length,1);keys.get(0x45)[0]();await drain();};
 await f.select(a.characterId);const hud=browsers.find(b=>b.url.includes('/hud/'));assert.ok(hud);emit('browserDomReady',hud);await tick();
 const context=()=>JSON.parse(hud.calls.findLast(a=>a[0]==='regal:hud:context')[1]);assert.equal(context().fleeca,undefined);
 await press();assert.equal(browsers.filter(b=>b.url.includes('/fleeca/')).length,0);
 f.p.position=profile().locations[0].point;await tick();assert.equal(context().fleeca,true);
 paused=true;f.advance(500);await tick();assert.equal(context().fleeca,undefined);
 paused=false;await tick();assert.equal(context().fleeca,undefined);assert.equal(sent.filter(x=>x[0]===NS+'refreshAvailability').length,0);
 f.advance(500);await tick();assert.deepEqual(sent.filter(x=>x[0]===NS+'refreshAvailability'),[[NS+'refreshAvailability',1]]);
 assert.equal(browsers.filter(b=>b.url.includes('/fleeca/')).length,0,'fresh hint must not open automatically');
 await tick();assert.equal(context().fleeca,true);assert.equal(JSON.parse(f.out.filter(x=>x[0]===NS+'availability').at(-1)[1]).generation,2);
 await press();
 const b=browsers.find(b=>b.url.includes('/fleeca/'));assert.ok(b);assert.equal(gui.cursor.visible,true);assert.equal(hud.active,false);
 const [_,nonce,g]=f.out.findLast(x=>x[0]===NS+'admitted');emit('browserDomReady',{});emit(UI+'ready',g);await drain();assert.equal(f.out.some(x=>x[0]===NS+'state'),false);
 emit('browserDomReady',b);await drain();assert.equal(b.elements.stage.hidden,false);assert.equal(b.elements.balance.textContent,'Личный счёт · баланс $0');
 emit(UI+'command',g,'pay',1);await drain();assert.equal(await readCash(c,a.owner,a.characterId),'90');
 // A lost exact close while GTA pause steals local focus must not strand
 // the old read-only server session and its prompt forever.
 loseCancel=true;paused=true;f.advance(500);await tick();assert.equal(b.destroyed,true);
 assert.equal(loseCancel,false);assert.equal(gui.cursor.visible,false);await tick();assert.equal(hud.active,true);
 paused=false;f.advance(500);await tick();await tick();assert.equal(context().fleeca,true,'rearm must retire old exact nonce before asking for a fresh hint');
 assert.equal(browsers.filter(b=>b.url.includes('/fleeca/')).length,1);await press();
 const replacement=browsers.filter(b=>b.url.includes('/fleeca/')).at(-1);assert.notEqual(replacement,b);
 const [__,nextNonce,nextGen]=f.out.findLast(x=>x[0]===NS+'admitted');assert.notEqual(nextNonce,nonce);assert.notEqual(nextGen,g);
 emit('browserDomReady',replacement);await drain();assert.equal(replacement.elements.balance.textContent,'Личный счёт · баланс $0');
 emit(NS+'state',nonce,g,JSON.stringify({kind:'unavailable',balance:'999',payable:false,revision:2}));assert.equal(replacement.elements.balance.textContent,'Личный счёт · баланс $0');
 loseClose=true;loseCancel=true;replacement.elements.back.click();await drain();await tick();assert.equal(replacement.destroyed,true);assert.equal(gui.cursor.visible,false);assert.equal(hud.active,true);
 assert.equal(loseClose,false);assert.equal(loseCancel,false);f.advance(1000);await tick();assert.equal(context().fleeca,true);
 await press();const third=browsers.filter(b=>b.url.includes('/fleeca/')).at(-1);assert.notEqual(third,replacement,'an explicit new E must retire the previous exact lost close before admission');
 emit('browserDomReady',third);await drain();assert.equal(third.elements.balance.textContent,'Личный счёт · баланс $0');
 third.elements.back.click();await drain();await tick();
 f.mp.world.time.hour=13;await tick();assert.equal(context().fleeca,undefined);
});
test('closed pilot must not reallocate branch NPC on a duplicate install',()=>{
 const f=boot(env());assert.equal(f.peds.size,1);let newCalls=0;const create=f.mp.peds.new;f.mp.peds.new=(...args)=>{newCalls++;return create(...args);};
 const {install}=require('../packages/rp/economy/fleeca-private-boot');assert.equal(install(f.mp,{env:env(),config,getStore:()=>assert.fail('DB'),getIdentity:()=>null,schedule:()=>1,cancel(){}}),null);assert.equal(newCalls,0);assert.equal(f.peds.size,1);
});
test('closed pilot cannot trust a torn hour read across closing boundary',async()=>{
 const f=boot(env());await f.select('1');f.p.position=profile().locations[0].point;
 Object.defineProperty(f.mp.world,'time',{get(){let after=false;return {get hour(){return after?13:12;},get minute(){after=true;return 0;}};}});
 f.tick();assert.equal(f.out.some(x=>x[0]===NS+'availability'&&JSON.parse(x[1]).available),false,'a sample straddling closing hour is not an open branch');
});
