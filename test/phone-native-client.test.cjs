'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const NS='regal:phoneUI:',G='a'.repeat(32);
function fixture(){
 const modals=new Set(),calls=[],destroyed=[],ready=[],retired=[],forwarded=[],paths=[];
 let locked=false,now=100,selection={},paused=false,eligible=true,forward=true,failCreate=false,failCall=false;
 const player={getHealth:()=>200,isDead:()=>false},cursor={visible:false,show:(visible,locked)=>{cursor.visible=visible;calls.push(['cursor',visible,locked]);}};
 const mp={players:{local:player},game:{ui:{isPauseMenuActive:()=>paused}},gui:{cursor},browsers:{new:path=>{
   paths.push(path);if(failCreate)throw Error('failed create');
   return {inputEnabled:false,mouseInputEnabled:false,call(event,...args){if(failCall)throw Error('CEF call failed');calls.push([this,event,...args]);},destroy(){destroyed.push(this);}};
 }}};
 // Exact shared index.js focus contract: named claims, unlock on next render.
 const focusMenu=(name,open)=>{if(!open){modals.delete(name);return;}modals.add(name);locked=true;};
 const config={clientUiAccepted:true,focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),
   getSelectedGeneration:()=>selection,canUsePhone:()=>eligible,now:()=>now,onReady:(lease,b)=>{ready.push({lease,b});return true;},
   forwardCommand:(lease,b,...args)=>{forwarded.push({lease,b,args});return forward;},onRetire:(lease,b)=>retired.push({lease,b})};
 const make=extra=>require('../client_packages/regal/phone/native-client').createPhoneClientOwner(mp,{...config,...extra});
 return {mp,player,cursor,calls,destroyed,ready,retired,forwarded,paths,modals,focusMenu,make,render:()=>{if(!modals.size)locked=false;},tick:n=>now+=n,switchSelection:()=>selection={},pause:v=>paused=v,eligible:v=>eligible=v,forward:v=>forward=v,failCreate:v=>failCreate=v,failCall:v=>failCall=v};
}
test('actual phone browser owner acquires shared focus, exact DOM readiness, local CEF bind/state and trusted endpoint command',()=>{
 const f=fixture();assert.throws(()=>f.make({clientUiAccepted:false}));const ui=f.make();
 const opened=ui.open();assert.ok(opened);const {lease,endpoint}=opened;
 assert.deepEqual(f.paths,['http://package/regal/phone/index.html']);assert.equal(endpoint.inputEnabled,true);assert.equal(endpoint.mouseInputEnabled,true);assert.equal(f.cursor.visible,true);assert.deepEqual([...f.modals],['phone']);
 assert.equal(ui.endpoint(lease),null);assert.equal(ui.browserDomReady({}),false);assert.equal(ui.deliver(lease,endpoint,NS+'bind',G),false);
 assert.equal(ui.browserDomReady(endpoint),true);assert.equal(ui.endpoint(lease),endpoint);assert.deepEqual(f.ready,[{lease,b:endpoint}]);
 assert.equal(ui.deliver(lease,endpoint,NS+'bind',G),true);assert.equal(ui.deliver(lease,endpoint,NS+'state',G,JSON.stringify({kind:'lock',seq:1})),true);
 assert.equal(ui.command(lease,{},G,1,'unlock'),false);assert.equal(ui.command(lease,endpoint,G,2,'unlock'),false);assert.equal(ui.command(lease,endpoint,G,1,'acknowledgeDialogue'),false);
 assert.equal(ui.command(lease,endpoint,G,1,'unlock'),true);assert.equal(ui.command(lease,endpoint,G,1,'unlock'),false);
 assert.deepEqual(f.forwarded,[{lease,b:endpoint,args:[G,1,'unlock']}]);assert.equal(ui.deliver(lease,endpoint,NS+'state',G,JSON.stringify({kind:'home',seq:2})),true);
 assert.equal(ui.deliver(lease,endpoint,NS+'hide',G),true);assert.deepEqual(f.destroyed,[endpoint]);assert.equal(f.cursor.visible,false);assert.equal(f.modals.size,0);assert.deepEqual(f.retired,[{lease,b:endpoint}]);assert.equal(ui.pulse(),false);
});
test('actual stale browser/lease cannot release replacement; competing focus never loses its cursor',()=>{
 const f=fixture(),ui=f.make(),a=ui.open();ui.browserDomReady(a.endpoint);ui.deliver(a.lease,a.endpoint,NS+'bind',G);
 f.focusMenu('inventory',true);assert.equal(ui.pulse(),false);assert.deepEqual([...f.modals],['inventory']);assert.equal(f.cursor.visible,true);assert.deepEqual(f.destroyed,[a.endpoint]);
 f.focusMenu('inventory',false);f.cursor.show(false,false);f.render();const b=ui.open();assert.ok(b);assert.notEqual(b.lease,a.lease);assert.equal(ui.browserLoadingFailed(a.endpoint),false);assert.equal(ui.close(a.lease,a.endpoint),false);assert.equal(ui.pulse(),true);assert.deepEqual([...f.modals],['phone']);
 f.switchSelection();assert.equal(ui.pulse(),false);assert.deepEqual(f.destroyed,[a.endpoint,b.endpoint]);assert.equal(f.retired.length,2);
});

test('actual native browser creation/loading/forward failure and pause retire exact owned resources, no replay',()=>{
 const f=fixture(),ui=f.make();f.failCreate(true);assert.equal(ui.open(),null);assert.equal(f.modals.size,0);assert.equal(f.cursor.visible,false);f.failCreate(false);f.render();
 const a=ui.open();f.tick(15000);assert.equal(ui.browserDomReady(a.endpoint),false);assert.deepEqual(f.destroyed,[a.endpoint]);assert.equal(f.cursor.visible,false);
 f.render();const b=ui.open();assert.equal(ui.browserLoadingFailed(b.endpoint),true);assert.equal(ui.browserLoadingFailed(a.endpoint),false);assert.equal(f.modals.size,0);
 f.render();const c=ui.open();ui.browserDomReady(c.endpoint);ui.deliver(c.lease,c.endpoint,NS+'bind',G);ui.deliver(c.lease,c.endpoint,NS+'state',G,JSON.stringify({kind:'lock',seq:1}));f.forward(false);
 assert.equal(ui.command(c.lease,c.endpoint,G,1,'unlock'),false);assert.equal(ui.command(c.lease,c.endpoint,G,1,'unlock'),false);assert.equal(f.forwarded.length,1);assert.equal(f.cursor.visible,false);
 f.render();const d=ui.open();f.pause(true);assert.equal(ui.pulse(),false);assert.deepEqual(f.destroyed,[a.endpoint,b.endpoint,c.endpoint,d.endpoint]);
});
test('actual local phone browser owner and existing server private binding exchange approved CEF wire in isolated loopback, no public event or fake proof',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{issueIdentity}=require('../packages/rp/phone/identity'),{prepareMessageReads}=require('../packages/rp/phone/message-read'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership'),{sendMessage,listHistory}=require('../packages/rp/phone/messages');
 await migrate(c);await prepareMessageReads(c);await prepareOwnership(c);const store=new Store(c);
 const a={owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id},b={owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id};
 const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:1',model:'blista'});await sendMessage(c,{...b,recipientPhoneId:id(1),operationKey:'message:12345678-9abc-4def-8abc-000000000001',text:'Existing'});
 const player={id:1,health:100},listeners=new Map(),serverMp={players:{at:n=>n===1?player:null,exists:p=>p===player},events:{add:(n,f)=>listeners.set(n,f),remove:n=>listeners.delete(n)}};
 let correlation=null,binding=null,pending=null,now=100;
 const host=require('../packages/rp/phone/native-host').createNativePhoneHost(serverMp,{db:c,nativeReadAccepted:true,getIdentity:()=>a,getFocusLease:()=>correlation?.serverLease,canUsePhone:()=>!!correlation,hasPresented:()=>false,now:()=>now});t.after(()=>host.dispose());
 const f=fixture(),ui=f.make({
   onReady:(lease,browser)=>{
     const serverLease={},proxy={call(event,...args){if(!ui.deliver(lease,browser,event,...args))throw Error('Rejected exact local frame');}};
     correlation={lease,browser,serverLease,proxy};
     const transport=require('../packages/rp/phone/ui-transport').createPhoneUiTransport({transportAccepted:true,
       getEndpoint:(p,s)=>p===player&&s===correlation?.serverLease&&ui.endpoint(lease)===browser?proxy:null,
       isReady:(p,s,end)=>p===player&&s===serverLease&&end===proxy&&ui.isReady(lease,browser),retireEndpoint:()=>ui.close(lease,browser)});
     binding=require('../packages/rp/phone/ui-binding').createPhoneUiBinding({host,player,focusLease:serverLease,endpoint:proxy,transport,uiAccepted:true,now:()=>now});return true;
   },
   forwardCommand:(lease,browser,...args)=>{if(lease!==correlation?.lease||browser!==correlation.browser)return false;pending=binding.command(correlation.proxy,...args);return true;},
   onRetire:(lease,browser)=>{if(lease===correlation?.lease&&browser===correlation.browser){host.invalidateFocus(player,correlation.serverLease);correlation=null;}}
 });
 const opened=ui.open();assert.ok(opened);assert.equal(ui.browserDomReady(opened.endpoint),true);assert.equal(await binding.open(),true);
 const latest=()=>{const frame=f.calls.filter(x=>x[1]===NS+'state').at(-1);return {g:frame[2],...JSON.parse(frame[3])};};
 async function act(name,...args){const s=latest();assert.equal(ui.command(opened.lease,opened.endpoint,s.g,s.seq,name,...args),true);assert.equal(await pending,true);now+=1000;f.tick(1000);}
 assert.equal(latest().kind,'lock');await act('unlock');await act('garage');assert.deepEqual(latest().vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);await act('home');
 await act('messages');assert.equal(latest().threads[0].text,'Existing');await act('thread',0);await act('sendMessage','Точный текст');
 assert.equal((await listHistory(c,b,id(1))).messages[0].text,'Точный текст');assert.equal(latest().kind,'dialogue');
 await act('close');assert.deepEqual(f.destroyed,[opened.endpoint]);assert.equal(f.cursor.visible,false);assert.equal(f.modals.size,0);assert.equal(correlation,null);
});

test('client state sequence gap, revoked input or malformed frame fail closed; one owner per actual native client',()=>{
 const f=fixture(),ui=f.make();assert.throws(()=>f.make());const a=ui.open();ui.browserDomReady(a.endpoint);ui.deliver(a.lease,a.endpoint,NS+'bind',G);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,JSON.stringify({kind:'lock',seq:2})),false);assert.deepEqual(f.destroyed,[a.endpoint]);
 f.render();const b=ui.open();b.endpoint.inputEnabled=false;assert.equal(ui.pulse(),false);assert.deepEqual(f.destroyed,[a.endpoint,b.endpoint]);
 f.render();const c=ui.open();ui.browserDomReady(c.endpoint);ui.deliver(c.lease,c.endpoint,NS+'bind',G);assert.equal(ui.deliver(c.lease,c.endpoint,NS+'state',G,'not json'),false);assert.deepEqual(f.destroyed,[a.endpoint,b.endpoint,c.endpoint]);
 assert.equal(ui.dispose(),true);assert.equal(ui.open(),null);f.render();const next=f.make();assert.ok(next.open());assert.equal(next.dispose(),true);
});

// Load the actual scripts in their HTML order. Only the native DOM boundary
// is doubled; the real CEF state/event handlers and rendering code execute.
function cefFixture(){
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),root=path.resolve(__dirname,'../client_packages/regal/phone');
 const elements=new Map(),events=new Map(),keys=new Map(),commands=[],timers=new Map();let timerId=0;
 function node(){return {hidden:true,children:[],style:{setProperty(){}},classList:{toggle(){}},replaceChildren(...x){this.children=x;},append(...x){this.children.push(...x);},setAttribute(){},removeAttribute(){},toggleAttribute(){},addEventListener(n,f){this['on'+n]=f;}};}
 function get(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);}
 const sandbox={document:{getElementById:get,querySelector:get,createElement:node,addEventListener:(n,f)=>keys.set(n,f)},mp:{events:{add:(n,f)=>events.set(n,f)},trigger:(...args)=>commands.push(args)},innerWidth:1920,innerHeight:1080,addEventListener(){},setTimeout(f,ms){timers.set(++timerId,{f,ms});return timerId;},clearTimeout(id){timers.delete(id);},TextEncoder};
 sandbox.window=sandbox;vm.createContext(sandbox);
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 for(const [,src] of html.matchAll(/<script[^>]+src="([^"]+)"/g))vm.runInContext(fs.readFileSync(path.join(root,src),'utf8'),sandbox,{filename:src});
 return {call:(event,...args)=>events.get(event)(...args),visible:()=>!get('phone').hidden,text:id=>get(id).textContent,filter:id=>get(id).style.filter,hidden:id=>get(id).hidden,children:id=>get(id).children,scroll:(id,v)=>{if(v!==undefined)get(id).scrollTop=v;return get(id).scrollTop;},disabled:id=>get(id).disabled,click:id=>get(id).onclick(),change:(id,v)=>{get(id).value=v;get(id).onchange();},input:(id,v)=>{get(id).value=v;get(id).oninput();},expireWorld:()=>{for(const [id,t] of timers)if(t.ms===2500){timers.delete(id);t.f();}},escape:()=>keys.get('keydown')({key:'Escape',preventDefault(){}}),commands};
}
test('malformed exact-generation initial or subsequent state retires owner before CEF can hide and strand focus',()=>{
 const bad=[{kind:'list'}, {kind:'detail',vehicle:null,remainingMs:100}, {kind:'threads',threads:[{}],remainingMs:100,hasOlder:false}, {kind:'dialogueUnknown',nickname:'Анна',messages:[],draft:'',remainingMs:100}, {kind:'contacts',contacts:[''],remainingMs:100}, {kind:'home',contactsEnabled:false},{kind:'home',weatherEnabled:false},{kind:'weather',temperature:20}];
 for(const prior of [false,true])for(const frame of bad){
   const cef=cefFixture();cef.call(NS+'bind',G);if(prior)cef.call(NS+'state',G,JSON.stringify({kind:'lock',seq:1}));
   const raw=JSON.stringify({...frame,seq:prior?2:1});
   cef.call(NS+'state',G,raw);assert.equal(cef.visible(),false);cef.escape();assert.equal(cef.commands.length,0);
   const f=fixture(),ui=f.make(),a=ui.open();ui.browserDomReady(a.endpoint);ui.deliver(a.lease,a.endpoint,NS+'bind',G);
   if(prior)assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,JSON.stringify({kind:'lock',seq:1})),true);
   assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,raw),false,frame.kind);
   assert.equal(f.calls.some(x=>x[1]===NS+'state'&&x[3]===raw),false);
   assert.equal(ui.pulse(),false);assert.deepEqual(f.destroyed,[a.endpoint]);assert.deepEqual(f.retired,[{lease:a.lease,b:a.endpoint}]);assert.equal(f.modals.size,0);assert.equal(f.cursor.visible,false);
   f.render();assert.ok(ui.open());ui.dispose();
 }
});
test('native owner and actual CEF accept each supported state kind with contiguous sequence and unchanged close',()=>{
 const vehicle={model:'blista',label:'Blista',registryState:'unknown'},m={direction:'incoming',text:'Привет',timestamp:'2026-12-26T00:00:00.000Z'},ttl={remainingMs:100};
 const frames=[...['lock','home','weather','calendar','loading','error','messagesError','messagesLoading','contactsLoading','contactsError','contactPending','contactUnavailable','contactNoTarget'].map(kind=>({kind})),{kind:'list',vehicles:[vehicle],hasMore:false,...ttl},{kind:'detail',vehicle,...ttl},{kind:'routePending',vehicle,...ttl},{kind:'routeUnknown',vehicle:null,...ttl},{kind:'threads',threads:[{...m,nickname:'Анна',unread:true}],hasOlder:false,...ttl},{kind:'dialogue',nickname:'Анна',messages:[m],hasOlder:false,sendEnabled:true,...ttl},{kind:'compose',nickname:'Анна',sendEnabled:true,...ttl},{kind:'dialoguePending',nickname:'Анна',messages:[],draft:'🙂\nПривет',...ttl},{kind:'dialogueUnknown',nickname:'Анна',messages:[],draft:'Привет',...ttl},{kind:'contacts',contacts:['Анна'],...ttl},{kind:'contactConfirm',contacts:['Анна'],nickname:'Анна',operation:'remove',...ttl},{kind:'contactRecovery',contacts:['Анна'],reason:'unknown',...ttl}];
 const f=fixture(),ui=f.make(),a=ui.open(),cef=cefFixture();ui.browserDomReady(a.endpoint);
 const nativeCall=a.endpoint.call;a.endpoint.call=function(...args){nativeCall.apply(this,args);cef.call(...args);};
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'bind',G),true);
 for(const [i,s] of frames.entries()){const raw=JSON.stringify({...s,seq:i+1});assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,raw),true,s.kind);assert.equal(cef.visible(),true,s.kind);assert.equal(ui.pulse(),true);}
 cef.escape();assert.deepEqual(cef.commands,[[NS+'action',G,frames.length,'close']]);assert.equal(ui.command(a.lease,a.endpoint,G,frames.length,'close'),true);assert.equal(cef.visible(),false);assert.equal(f.cursor.visible,false);assert.equal(f.modals.size,0);
});

test('native creation permits bounded delayed cursor/input confirmation, never delivers before actual DOM and native readiness',()=>{
 const f=fixture(),created=f.mp.browsers.new;let confirmed=false,requestedCursor=false;
 f.cursor.show=(freeze,visible)=>{requestedCursor=visible;};
 Object.defineProperty(f.cursor,'visible',{get:()=>confirmed&&requestedCursor});
 f.mp.browsers.new=url=>{const b=created(url);for(const key of ['inputEnabled','mouseInputEnabled'])Object.defineProperty(b,key,{get:()=>confirmed,set(){}});return b;};
 const ui=f.make(),a=ui.open();assert.ok(a);assert.equal(ui.browserDomReady(a.endpoint),true);
 assert.equal(ui.endpoint(a.lease),null);assert.equal(ui.deliver(a.lease,a.endpoint,NS+'bind',G),false);assert.equal(f.ready.length,0);
 f.tick(100);assert.equal(ui.pulse(),true);confirmed=true;assert.equal(ui.pulse(),true);
 assert.equal(ui.endpoint(a.lease),a.endpoint);assert.equal(f.ready.length,1);assert.equal(ui.deliver(a.lease,a.endpoint,NS+'bind',G),true);
 ui.close(a.lease,a.endpoint);assert.equal(requestedCursor,false);
});
test('pending native confirmation times out safely or loses exclusive focus without hiding competitor cursor',()=>{
 for(const competing of [false,true]){
  const f=fixture(),reasons=[];let showCalls=[];
  f.cursor.show=(_,visible)=>showCalls.push(visible);
  const ui=f.make({onRetire:(_,__,reason)=>reasons.push(reason)}),a=ui.open();assert.ok(a);
  if(competing)f.focusMenu('inventory',true);else f.tick(2000);
  assert.equal(ui.pulse(),false);assert.deepEqual(f.destroyed,[a.endpoint]);assert.equal(f.ready.length,0);
  assert.deepEqual(showCalls,competing?[true]:[true,false]);assert.deepEqual(reasons,[competing?'focus':'native-cursor']);
 }
});

test('native timeout identifies first unconfirmed fixed stage without leaking values or exception text',()=>{
 for(const [stage,mutate] of [
  ['native-input',b=>Object.defineProperty(b,'inputEnabled',{get:()=> 'private-value',set(){}})],
  ['native-mouse',b=>Object.defineProperty(b,'mouseInputEnabled',{get:()=>false,set(){}})],
  ['native-inactive',b=>Object.defineProperty(b,'active',{get:()=>false})],
  ['native-cursor',(_,f)=>{f.cursor.show=()=>{};}],
  ['native-getter',b=>Object.defineProperty(b,'inputEnabled',{get(){throw Error('private-native-error');},set(){}})],
  ['native-getter',b=>Object.defineProperty(b,'mouseInputEnabled',{get:()=>undefined,set(){}})]
 ]){
  const f=fixture(),create=f.mp.browsers.new,reasons=[];
  f.mp.browsers.new=url=>{const b=create(url);mutate(b,f);return b;};
  const ui=f.make({onRetire:(_,__,reason)=>reasons.push(reason)}),a=ui.open();assert.ok(a);
  f.tick(2000);assert.equal(ui.pulse(),false);assert.deepEqual(reasons,[stage]);assert.equal(f.ready.length,0);assert.deepEqual(f.destroyed,[a.endpoint]);
 }
});


test('local world frame is generation-scoped, display only, and clears unknown fields in actual CEF',()=>{
 const f=fixture(),ui=f.make(),a=ui.open(),cef=cefFixture();ui.browserDomReady(a.endpoint);
 const call=a.endpoint.call;a.endpoint.call=function(...args){call.apply(this,args);cef.call(...args);};
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'bind',G),true);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world',G,'{"clock":"08:05"}'),false);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"lock","seq":1}'),true);
 const raw=JSON.stringify({clock:'08:05',weather:'rain',date:'26.12.2013'});
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world','b'.repeat(32),raw),false);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world',G,raw),true);
 assert.equal(cef.text('world-lock-clock'),'08:05');assert.equal(cef.text('world-home-weather'),'Дождь');assert.equal(cef.text('world-lock-date'),'26.12.2013');
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world',G,'{"clock":"24:00"}'),false);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world',G,'{"unknown":"secret"}'),false);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":2}'),true);
 assert.equal(cef.text('world-home-clock'),'08:05');assert.equal(cef.text('calendar-day'),'ДЕК');assert.equal(cef.text('calendar-number'),'26');
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'world',G,'{}'),true);assert.equal(cef.text('world-lock-clock'),'—:—');assert.equal(cef.text('world-home-weather'),'—');assert.equal(cef.text('calendar-day'),'—');assert.equal(cef.text('calendar-number'),'—');
 assert.equal(cef.commands.length,0);ui.close(a.lease,a.endpoint);
});


test('actual Weather CEF opens only via home capability, displays independent fields and expires without fake data',()=>{
 const cef=cefFixture(),send=(kind,seq,extra={})=>cef.call(NS+'state',G,JSON.stringify({kind,seq,...extra}));
 cef.call(NS+'bind',G);send('home',1);assert.equal(cef.disabled('open-weather'),true);
 send('home',2,{weatherEnabled:true});assert.equal(cef.disabled('open-weather'),false);cef.click('open-weather');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'weather']);
 send('weather',3);assert.equal(cef.hidden('weather-app'),false);assert.equal(cef.hidden('garage'),true);
 cef.call(NS+'world',G,JSON.stringify({weather:'changing',clock:'08:05',date:'26.12.2013'}));
 assert.equal(cef.text('weather-condition'),'Смена погоды');assert.equal(cef.text('weather-time'),'08:05');assert.equal(cef.text('weather-date'),'26.12.2013');
 cef.call(NS+'world','b'.repeat(32),JSON.stringify({weather:'clear'}));assert.equal(cef.text('weather-condition'),'Смена погоды');
 cef.call(NS+'world',G,JSON.stringify({clock:'08:06'}));assert.equal(cef.text('weather-condition'),'Погода недоступна');assert.equal(cef.text('weather-time'),'08:06');assert.equal(cef.text('weather-date'),'Дата неизвестна');
 cef.call(NS+'world',G,JSON.stringify({date:'27.12.2013',weather:'rain'}));assert.equal(cef.text('weather-condition'),'Дождь');assert.equal(cef.text('weather-time'),'—:—');assert.equal(cef.text('weather-date'),'27.12.2013');
 cef.expireWorld();assert.equal(cef.text('weather-date'),'Дата неизвестна');assert.equal(cef.text('weather-condition'),'Погода недоступна');
 cef.click('weather-back');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,3,'back']);send('home',4,{weatherEnabled:true});assert.equal(cef.hidden('weather-app'),true);
});

test('accepted Settings binding uses actual native lease and readback, no false storage acknowledgement or foreign actions',()=>{
 const {createSettingsBinding}=require('../client_packages/regal/phone/settings-binding');
 const f=fixture(),ui=f.make({settingsAccepted:true}),a=ui.open(),cef=cefFixture();ui.browserDomReady(a.endpoint);
 const call=a.endpoint.call;a.endpoint.call=function(...args){call.apply(this,args);cef.call(...args);};
 ui.deliver(a.lease,a.endpoint,NS+'bind',G);ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":1,"settingsEnabled":true}');
 let flushes=0;const storage={data:{},flush(){flushes++;}};
 assert.equal(createSettingsBinding({accepted:false,owner:ui,storage,lease:a.lease,endpoint:a.endpoint,generation:G,seq:1}),null);
 const binding=createSettingsBinding({accepted:true,owner:ui,storage,lease:a.lease,endpoint:a.endpoint,generation:G,seq:1});
 assert.ok(binding);assert.equal(cef.text('settings-value'),'100%');
 assert.equal(binding.change({},a.endpoint,1,75),false);assert.equal(binding.change(a.lease,{},1,75),false);assert.equal(binding.change(a.lease,a.endpoint,2,75),false);
 assert.deepEqual(binding.change(a.lease,a.endpoint,1,75),{status:'observed',brightness:75});
 assert.equal(flushes,1);assert.equal(cef.text('settings-value'),'75%');assert.equal(cef.filter('screen'),'brightness(0.75)');assert.equal(cef.filter('phone'),undefined);
 assert.equal(binding.change(a.lease,a.endpoint,1,75),false);
 f.focusMenu('inventory',true);assert.equal(binding.change(a.lease,a.endpoint,3,80),false);assert.equal(flushes,1);assert.equal(f.cursor.visible,true);
});


test('Settings channel defaults closed, unknown flush blocks repeats and stale channel cannot close replacement',()=>{
 const {createSettingsBinding}=require('../client_packages/regal/phone/settings-binding');
 const f0=fixture(),off=f0.make(),o=off.open();off.browserDomReady(o.endpoint);off.deliver(o.lease,o.endpoint,NS+'bind',G);off.deliver(o.lease,o.endpoint,NS+'state',G,'{"kind":"home","seq":1}');
 assert.equal(createSettingsBinding({accepted:true,owner:off,storage:{data:{},flush(){assert.fail('disabled');}},lease:o.lease,endpoint:o.endpoint,generation:G,seq:1}),null);
 const f=fixture(),ui=f.make({settingsAccepted:true}),a=ui.open(),cef=cefFixture();ui.browserDomReady(a.endpoint);
 const call=a.endpoint.call;a.endpoint.call=function(...args){call.apply(this,args);cef.call(...args);};
 ui.deliver(a.lease,a.endpoint,NS+'bind',G);ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":1,"settingsEnabled":true}');
 let flushes=0;const storage={data:{},flush(){flushes++;throw Error('do not expose');}};
 const binding=createSettingsBinding({accepted:true,owner:ui,storage,lease:a.lease,endpoint:a.endpoint,generation:G,seq:1});
 assert.deepEqual(binding.change(a.lease,a.endpoint,1,60),{status:'unknown'});
 assert.equal(flushes,1);assert.equal(cef.text('settings-value'),'—');assert.equal(cef.filter('screen'),'');
 assert.equal(binding.change(a.lease,a.endpoint,3,70),false);assert.equal(flushes,1);
 assert.equal(binding.close(a.lease,a.endpoint),true);assert.equal(cef.hidden('settings-app'),true);
 const b=createSettingsBinding({accepted:true,owner:ui,storage,lease:a.lease,endpoint:a.endpoint,generation:G,seq:1});
 assert.ok(b);assert.equal(cef.text('settings-value'),'60%');assert.equal(binding.close(a.lease,a.endpoint),false);assert.equal(cef.hidden('settings-app'),false);
 ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"weather","seq":2}');
 assert.equal(b.change(a.lease,a.endpoint,1,90),false);assert.equal(flushes,1);assert.equal(cef.hidden('settings-app'),true);
});


test('QA Settings CEF produces only correlated hints and close, never a confirmation event',()=>{
 const cef=cefFixture();cef.call(NS+'bind',G);cef.call(NS+'state',G,'{"kind":"home","seq":1}');
 assert.equal(cef.disabled('open-settings'),true);
 cef.call(NS+'settingsFrame',G,1,1,'{"kind":"ready","seq":1,"brightness":50}');assert.equal(cef.hidden('settings-app'),true);assert.equal(cef.filter('screen')||'','');
 cef.call(NS+'state',G,'{"kind":"home","seq":2,"settingsEnabled":true}');cef.click('open-settings');
 assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'settings']);
 cef.call(NS+'settingsFrame',G,2,1,'{"kind":"ready","seq":1,"brightness":100}');assert.equal(cef.disabled('settings-range'),false);
 cef.change('settings-range','75');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'settingsHint',1,1,75]);assert.equal(cef.filter('screen'),'brightness(1)');
 cef.call(NS+'settingsFrame',G,2,1,'{"kind":"pending","seq":2,"brightness":75}');assert.equal(cef.disabled('settings-range'),true);
 const n=cef.commands.length;cef.change('settings-range','50');assert.equal(cef.commands.length,n);
 cef.click('settings-back');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'settingsClose',1]);
});

test('native Settings owner also requires current exact Home capability, rather than accepted factory alone',()=>{
 const f=fixture(),ui=f.make({settingsAccepted:true}),a=ui.open();ui.browserDomReady(a.endpoint);ui.deliver(a.lease,a.endpoint,NS+'bind',G);
 ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":1}');assert.equal(ui.openSettingsChannel(a.lease,a.endpoint,G,1),null);
 ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":2,"settingsEnabled":true}');const c=ui.openSettingsChannel(a.lease,a.endpoint,G,2);assert.ok(c);
 ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":3}');assert.equal(c.current(),false);assert.equal(ui.openSettingsChannel(a.lease,a.endpoint,G,3),null);
});


test('actual Calendar CEF derives current date, rollover and independent stale clearing, no reminder or day action',()=>{
 const cef=cefFixture(),send=(kind,seq,extra={})=>cef.call(NS+'state',G,JSON.stringify({kind,seq,...extra}));
 cef.call(NS+'bind',G);send('home',1);assert.equal(cef.disabled('calendar-preview'),true);
 send('home',2,{calendarEnabled:true});assert.equal(cef.disabled('calendar-preview'),false);cef.click('calendar-preview');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'calendar']);
 send('calendar',3);assert.equal(cef.hidden('calendar-app'),false);assert.equal(cef.hidden('garage'),true);assert.equal(cef.hidden('weather-app'),true);
 cef.call(NS+'world',G,JSON.stringify({date:'26.12.2013'}));assert.equal(cef.text('calendar-month-title'),'Декабрь 2013');assert.equal(cef.text('calendar-today-title'),'Сегодня, 26 декабря');
 assert.equal(cef.children('calendar-grid').length,42);assert.equal(cef.children('calendar-grid').filter(c=>c.className.includes(' current')).length,1);
 assert.equal(cef.children('calendar-grid')[31].textContent,'26');
 cef.call(NS+'world','b'.repeat(32),JSON.stringify({date:'01.01.2014'}));assert.equal(cef.text('calendar-month-title'),'Декабрь 2013');
 cef.call(NS+'world',G,JSON.stringify({date:'01.01.2014'}));assert.equal(cef.text('calendar-today-title'),'Сегодня, 1 января');assert.equal(cef.children('calendar-grid').length,35);
 cef.call(NS+'world',G,JSON.stringify({date:'29.02.2000'}));assert.equal(cef.text('calendar-today-date'),'29.02.2000');
 cef.call(NS+'world',G,JSON.stringify({date:'31.02.2000'}));assert.equal(cef.hidden('calendar-grid'),true);assert.equal(cef.children('calendar-grid').length,0);assert.equal(cef.text('calendar-today-title'),'Игровая дата недоступна');assert.equal(cef.text('calendar-number'),'—');
 cef.call(NS+'world',G,JSON.stringify({date:'29.02.2000'}));cef.expireWorld();assert.equal(cef.hidden('calendar-grid'),true);assert.equal(cef.children('calendar-grid').length,0);
 cef.click('calendar-back');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,3,'back']);send('home',4,{calendarEnabled:true});assert.equal(cef.hidden('calendar-app'),true);
});

test('active preview loopback drives real CEF Weather Calendar Garage controls, exact scoped read and modal release (synthetic native/DOM fixture)',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a=Object.freeze({owner:'fixture-a',characterId:(await store.create('fixture-a','a','Анна','Зорина')).id});
 const b=Object.freeze({owner:'fixture-b',characterId:(await store.create('fixture-b','b','Борис','Денисов')).id});
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:own',model:'blista'});await recordAcquisition(c,{...b,acquisitionKey:'fixture:foreign',model:'sultan'});
 const P='regal:phonePreview:',se=new Map(),ce=new Map(),keys=new Map(),modals=new Set(),remotes=[],pending=[],browsers=[];
 let now=1000,locked=false,minute=5,day=31,month=11,year=2013,unknown=false,scope=a,heldOpen=null,holdOpen=false,upDown=false;
 const player={id:1,health:100,call:(n,args)=>{if(holdOpen&&n===P+'opened'){heldOpen=args;return;}ce.get(n)?.(...args);}};
 const sv={events:{add:(n,f)=>se.set(n,f)},players:{at:id=>id===1?player:null,exists:p=>p===player}};
 require('../packages/rp/phone/preview-session').install(sv,{env:{REGAL_AUTH_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},config:{bind:'127.0.0.1',announce:false,port:22005},getStore:()=>store,getIdentity:()=>scope,now:()=>now});
 const cursor={visible:false,show:v=>{cursor.visible=v;}},focusMenu=(n,on)=>{if(on){modals.add(n);locked=true;}else modals.delete(n);};
 const read=v=>{if(unknown)throw Error('fixture unavailable');return v;};
 const mp={events:{add:(n,f)=>ce.set(n,f),callRemote:(n,...args)=>{remotes.push([n,...args]);pending.push(Promise.resolve(se.get(n)?.(player,...args)));}},
  keys:{bind:(k,d,f)=>keys.set(k,f),isDown:()=>upDown},players:{local:{getHealth:()=>200,isDead:()=>false}},gui:{cursor},
  game:{ui:{isPauseMenuActive:()=>false},clock:{getHours:()=>read(8),getMinutes:()=>read(minute),getDayOfMonth:()=>read(day),getMonth:()=>read(month),getYear:()=>read(year)},gameplay:{getPrevWeatherTypeHashName:()=>read(0x54A69840),getNextWeatherTypeHashName:()=>read(0x54A69840)}},
  browsers:{new:()=>{const cef=cefFixture(),browser={cef,inputEnabled:false,mouseInputEnabled:false,call:(...args)=>cef.call(...args),destroy(){this.destroyed=true;}};browsers.push(browser);return browser;}}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const drain=async()=>{while(pending.length)await Promise.all(pending.splice(0));};
 const tick=()=>{now+=1000;if(!modals.size)locked=false;ce.get('render')();};
 const open=async()=>{keys.get(0x26)();await drain();const browser=browsers.at(-1);ce.get('browserDomReady')(browser);return browser;};
 const dispatch=async browser=>{const commands=browser.cef.commands;while(commands.length){const [n,...args]=commands.shift();ce.get(n)(...args);await drain();}};
 const click=async(browser,id)=>{browser.cef.click(id);await dispatch(browser);};
 focusMenu('inventory',true);cursor.show(true);keys.get(0x26)();await drain();assert.equal(browsers.length,0);assert.equal(remotes.length,0);
 focusMenu('inventory',false);cursor.show(false);tick();
 const first=await open(),cef=first.cef;
 assert.equal(cef.visible(),true);assert.equal(cef.hidden('lock'),false);assert.equal(cef.text('world-lock-clock'),'08:05');
 await click(first,'unlock');assert.equal(cef.hidden('home'),false);assert.equal(cef.disabled('open-weather'),false);assert.equal(cef.disabled('calendar-preview'),false);
 // Home indicator on Home is a harmless no-op; a dropped command must
 // never latch CEF pending and prevent the next actual app button.
 cef.click('home-button');assert.equal(cef.commands.length,0);await dispatch(first);
 await click(first,'open-weather');assert.equal(cef.hidden('weather-app'),false,'Home indicator must not strand CEF pending');
 assert.equal(cef.disabled('home-button'),false);await click(first,'home-button');assert.equal(cef.hidden('home'),false);assert.equal(cef.disabled('home-button'),true);
 assert.equal(cef.disabled('open-messages'),true);assert.equal(cef.disabled('open-contacts'),true);
 await click(first,'open-weather');assert.equal(cef.hidden('weather-app'),false);assert.equal(cef.text('weather-condition'),'Дождь');assert.equal(cef.text('weather-time'),'08:05');
 minute=6;tick();assert.equal(cef.text('weather-time'),'08:06');await click(first,'weather-back');
 await click(first,'calendar-preview');assert.equal(cef.hidden('calendar-app'),false);assert.equal(cef.text('calendar-month-title'),'Декабрь 2013');
 day=1;month=0;year=2014;tick();assert.equal(cef.text('calendar-month-title'),'Январь 2014');assert.equal(cef.text('calendar-today-date'),'01.01.2014');
 unknown=true;tick();assert.equal(cef.hidden('calendar-grid'),true);assert.equal(cef.text('calendar-today-title'),'Игровая дата недоступна');
 await click(first,'calendar-back');assert.equal(remotes.length,1);
 await click(first,'open-garage');assert.equal(cef.hidden('garage'),false);assert.equal(cef.children('rows').length,1);
 const row=cef.children('rows')[0];assert.equal(row.children[1].textContent,'Blista');row.onclick();await dispatch(first);
 assert.equal(cef.hidden('detail'),false);assert.match(cef.text('detail-copy'),/Маршрут не построен/);
 await click(first,'close-detail');assert.equal(cef.children('rows').length,1);
 // A quick second read must not be sent into the server's 250 ms rate
 // window (where it would be silently dropped and close the handset).
 const beforeRefresh=remotes.length;await click(first,'refresh');
 assert.equal(remotes.length,beforeRefresh,'refresh must wait for read cooldown');
 assert.match(cef.text('message-title'),/Загрузка/);
 now+=249;ce.get('render')();await drain();assert.equal(remotes.length,beforeRefresh);
 now++;ce.get('render')();await drain();assert.equal(remotes.length,beforeRefresh+1);
 assert.equal(cef.children('rows').length,1);
 const beforeCancelled=remotes.length;await click(first,'refresh');
 assert.equal(remotes.length,beforeCancelled);cef.escape();await dispatch(first);
 now+=250;ce.get('render')();await drain();assert.equal(remotes.length,beforeCancelled,'queued read cannot survive close');
 assert.equal(first.destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);assert.equal(cef.visible(),false);
 tick();scope=b;const second=await open();await click(second,'unlock');await click(second,'open-garage');assert.equal(second.cef.children('rows')[0].children[1].textContent,'Sultan');
 // Native lifecycle can synchronously retire the exact lease while health
 // is sampled immediately before a deferred read.
 const beforeDeath=remotes.length;await click(second,'refresh');assert.equal(remotes.length,beforeDeath);
 let healthSamples=0;mp.players.local.getHealth=()=>{if(++healthSamples===5)ce.get('playerDeath')(mp.players.local);return 200;};
 now+=250;ce.get('render')();await drain();
 assert.equal(second.destroyed,true);assert.equal(remotes.length,beforeDeath,'retired lease cannot dispatch queued read');
 mp.players.local.getHealth=()=>200;tick();const third=await open();await click(third,'unlock');await click(third,'open-garage');
 const beforeFocus=remotes.length;await click(third,'refresh');
 focusMenu('inventory',true);tick();assert.equal(remotes.length,beforeFocus);assert.equal(third.destroyed,true);assert.deepEqual([...modals],['inventory']);assert.equal(cursor.visible,true);assert.equal(third.cef.visible(),false);
 focusMenu('inventory',false);cursor.show(false);tick();
 const fourth=await open();await click(fourth,'unlock');await click(fourth,'open-garage');
 const beforeExpiry=remotes.length;await click(fourth,'refresh');now+=60000;ce.get('render')();await drain();
 assert.equal(fourth.destroyed,true);assert.equal(remotes.length,beforeExpiry);
 tick();const fifth=await open();await click(fifth,'unlock');await click(fifth,'open-garage');
 const beforeRollback=remotes.length;await click(fifth,'refresh');now--;ce.get('render')();await drain();
 assert.equal(fifth.destroyed,true);assert.equal(remotes.length,beforeRollback);
 // While the real server's open reply is in transit, a second intentional
 // Up press cancels it; the late reply must not seize focus after that.
 tick();holdOpen=true;const beforePending=browsers.length;keys.get(0x26)();await drain();
 assert.ok(heldOpen);assert.equal(browsers.length,beforePending);
 const beforeCancelOpen=remotes.length;now+=250;keys.get(0x26)();await drain();holdOpen=false;
 assert.equal(remotes.length,beforeCancelOpen,'cancel must not send another remote');
 ce.get(P+'opened')(...heldOpen);assert.equal(browsers.length,beforePending,'cancelled open reply must not open phone');
 assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 // A native health getter can emit death synchronously while an accepted
 // reply is being checked. No stale reply may acquire a new browser.
 tick();holdOpen=true;keys.get(0x26)();await drain();holdOpen=false;
 const beforeDeathReply=browsers.length;
 mp.players.local.getHealth=()=>{mp.players.local.getHealth=()=>200;ce.get('playerDeath')(mp.players.local);return 200;};
 ce.get(P+'opened')(...heldOpen);
 assert.equal(browsers.length,beforeDeathReply,'death during open validation must cancel original reply');
 assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 mp.players.local.getHealth=()=>200;
 // During validation, a second Up cancels and a third starts a new
 // correlation. The old reply must not consume it or create a browser.
 tick();holdOpen=true;keys.get(0x26)();await drain();const oldReply=heldOpen;
 mp.players.local.getHealth=()=>{mp.players.local.getHealth=()=>200;now+=250;keys.get(0x26)();now+=250;keys.get(0x26)();return 200;};
 ce.get(P+'opened')(...oldReply);await drain();holdOpen=false;
 assert.equal(browsers.length,beforeDeathReply,'old reply must not consume replacement intention');
 assert.notEqual(heldOpen[0],oldReply[0]);
 ce.get(P+'opened')(...heldOpen);const sixth=browsers.at(-1);ce.get('browserDomReady')(sixth);
 assert.equal(sixth.cef.hidden('lock'),false);sixth.cef.escape();await dispatch(sixth);
 // A lifecycle event during actual browser creation retires only that
 // resource. The next real opening must remain usable.
 tick();const makeBrowser=mp.browsers.new;mp.browsers.new=()=>{const browser=makeBrowser();ce.get('playerDeath')(mp.players.local);return browser;};
 keys.get(0x26)();await drain();const aborted=browsers.at(-1);assert.equal(aborted.destroyed,true);
 assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 mp.browsers.new=makeBrowser;tick();const seventh=await open();
 assert.equal(seventh.cef.hidden('lock'),false);seventh.cef.escape();await dispatch(seventh);
 // A pending response that exceeds the deadline does not acquire focus.
 tick();holdOpen=true;keys.get(0x26)();await drain();holdOpen=false;
 const beforeExpired=browsers.length;now+=8000;ce.get(P+'opened')(...heldOpen);
 assert.equal(browsers.length,beforeExpired);assert.equal(cursor.visible,false);
 // A press begun to close the handset must not open a new one if Esc
 // has already closed it while Up is still physically held.
 tick();const eighth=await open();await click(eighth,'unlock');await click(eighth,'open-weather');
 upDown=true;tick();eighth.cef.escape();await dispatch(eighth);assert.equal(eighth.destroyed,true);
 const beforeRelease=remotes.length;upDown=false;tick();await drain();
 assert.equal(remotes.length,beforeRelease,'release from retired handset must not reopen');
 keys.get(0x26)();await drain();assert.equal(remotes.length,beforeRelease,'late native keyup must coalesce with ignored polled release');
 assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 // A new, complete physical press remains a genuine open intention.
 upDown=true;tick();upDown=false;tick();await drain();const ninth=browsers.at(-1);ce.get('browserDomReady')(ninth);
 assert.equal(ninth.cef.hidden('lock'),false);
 upDown=true;tick();upDown=false;tick();await drain();assert.equal(ninth.destroyed,true,'ordinary held close remains active');keys.get(0x26)();
 // A pending open that succeeds during a held Up retains the same
 // intention, so releasing the key can still close that exact handset.
 tick();holdOpen=true;const beforeTenth=browsers.length;keys.get(0x26)();await drain();upDown=true;tick();holdOpen=false;
 ce.get(P+'opened')(...heldOpen);const tenth=browsers.at(-1);assert.equal(browsers.length,beforeTenth+1);ce.get('browserDomReady')(tenth);
 assert.equal(tenth.cef.hidden('lock'),false);upDown=false;tick();await drain();
 assert.equal(tenth.destroyed,true);assert.equal(cursor.visible,false);keys.get(0x26)();
 // Real owner-scoped keyset page, deep card and identical list return.
 for(let i=0;i<25;i++)await recordAcquisition(c,{...b,acquisitionKey:'fixture:page'+i,model:'futo'});
 tick();const eleventh=await open();await click(eleventh,'unlock');await click(eleventh,'open-garage');
 assert.equal(eleventh.cef.children('rows').length,25);assert.equal(eleventh.cef.hidden('next'),false);
 eleventh.cef.scroll('rows',1500);eleventh.cef.children('rows')[15].onclick();await dispatch(eleventh);
 assert.equal(eleventh.cef.hidden('detail'),false);eleventh.cef.scroll('rows',0);await click(eleventh,'close-detail');
 assert.equal(eleventh.cef.scroll('rows'),1500);
 tick();await click(eleventh,'next');assert.equal(eleventh.cef.children('rows').length,1);
 assert.equal(eleventh.cef.scroll('rows'),0);assert.equal(eleventh.cef.hidden('next'),true);
 eleventh.cef.escape();await dispatch(eleventh);tick();scope=a;
 const twelfth=await open();await click(twelfth,'unlock');await click(twelfth,'open-garage');
 assert.equal(twelfth.cef.children('rows').length,1);assert.equal(twelfth.cef.children('rows')[0].children[1].textContent,'Blista');
 assert.equal(twelfth.cef.scroll('rows'),0);twelfth.cef.escape();await dispatch(twelfth);
 assert.ok(remotes.every(([n])=>n===P+'open'||n===P+'read'));
 assert.equal((await db.query('SELECT count(*)::int AS n FROM regal_owned_vehicles')).rows[0].n,27);
});

test('accepted fresh lock brightness is display-only across the handset; ordinary, malformed and stale frames cannot apply it',()=>{
 const {parse}=require('../client_packages/regal/phone/state-wire');
 const lock=JSON.stringify({kind:'lock',seq:1,appearanceBrightness:75});
 for(const v of [49,101,'75',null,75.5])assert.equal(parse(JSON.stringify({kind:'lock',seq:1,appearanceBrightness:v})),null);
 assert.equal(parse(JSON.stringify({kind:'lock',seq:2,appearanceBrightness:75})),null);
 const off=fixture(),ordinary=off.make(),o=ordinary.open();
 ordinary.browserDomReady(o.endpoint);ordinary.deliver(o.lease,o.endpoint,NS+'bind',G);
 assert.equal(ordinary.deliver(o.lease,o.endpoint,NS+'state',G,lock),false);
 const f=fixture(),ui=f.make({settingsAccepted:true}),a=ui.open(),cef=cefFixture();
 ui.browserDomReady(a.endpoint);a.endpoint.call=(...args)=>cef.call(...args);
 ui.deliver(a.lease,a.endpoint,NS+'bind',G);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,lock),true);
 assert.equal(cef.filter('screen'),'brightness(0.75)');assert.equal(cef.filter('phone'),undefined);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"home","seq":2,"weatherEnabled":true}'),true);
 assert.equal(ui.deliver(a.lease,a.endpoint,NS+'state',G,'{"kind":"weather","seq":3}'),true);
 cef.call(NS+'state','b'.repeat(32),'{"kind":"lock","seq":1,"appearanceBrightness":50}');
 assert.equal(cef.filter('screen'),'brightness(0.75)');
 ui.close(a.lease,a.endpoint);assert.equal(cef.filter('screen'),'');assert.equal(cef.visible(),false);
});

test('closed message reader executes real CEF navigation, cooldown, expiry and cancellation (native/DOM doubles)',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store}=require('../packages/rp/characters/store'),{prepareMessages,sendMessage}=require('../packages/rp/phone/messages'),{issueIdentity}=require('../packages/rp/phone/identity');await prepareMessages(c);const store=new Store(c);
 const a=Object.freeze({owner:'account:7',characterId:(await store.create('account:7','a','Анна','Зорина')).id}),b={owner:'account:8',characterId:(await store.create('account:8','b','Борис','Денисов')).id};
 const phoneId=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');await issueIdentity(c,{...a,phoneId:phoneId(7)});await issueIdentity(c,{...b,phoneId:phoneId(8)});
 await sendMessage(c,{...b,recipientPhoneId:phoneId(7),operationKey:'message:12345678-9abc-4def-8abc-000000000001',text:'Привет из изолированной базы'});
 const P='regal:phonePreview:',se=new Map(),ce=new Map(),keys=new Map(),modals=new Set(),pending=[],remotes=[],browsers=[];let now=1000;
 const player={id:1,health:100,call:(n,args)=>ce.get(n)?.(...args)};
 require('../packages/rp/phone/preview-session').install({events:{add:(n,f)=>se.set(n,f)},players:{at:i=>i===1?player:null,exists:p=>p===player}},{env:{REGAL_AUTH_ENABLED:'1',REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test',REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:a.characterId},config:{bind:'127.0.0.1',announce:false,port:22205},getStore:()=>store,getIdentity:()=>a,now:()=>now});
 const cursor={visible:false,show:v=>cursor.visible=v},mp={events:{add:(n,f)=>ce.set(n,f),callRemote:(n,...args)=>{remotes.push([n,...args]);pending.push(Promise.resolve(se.get(n)?.(player,...args)));}},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},gui:{cursor},game:{ui:{isPauseMenuActive:()=>false}},browsers:{new:()=>{const cef=cefFixture(),browser={cef,inputEnabled:false,mouseInputEnabled:false,call:(...args)=>cef.call(...args),destroy(){this.destroyed=true;}};browsers.push(browser);return browser;}}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,o)=>o?modals.add(n):modals.delete(n),isMenuOpen:()=>modals.size>0,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const drain=async()=>{while(pending.length)await Promise.all(pending.splice(0));};keys.get(0x26)();await drain();const browser=browsers[0],cef=browser.cef;ce.get('browserDomReady')(browser);
 const dispatch=async()=>{while(cef.commands.length){const [n,...args]=cef.commands.shift();ce.get(n)(...args);await drain();}};
 const click=async id=>{cef.click(id);await dispatch();};
 await click('unlock');assert.equal(cef.disabled('open-messages'),false);assert.equal(cef.disabled('open-contacts'),true);
 await click('open-messages');assert.equal(cef.children('message-threads').length,1);assert.equal(cef.children('message-threads')[0].children[1].textContent,'Борис Денисов');assert.equal(cef.disabled('open-compose'),true);
 const firstRead=remotes.length;cef.children('message-threads')[0].onclick();await dispatch();assert.equal(remotes.length,firstRead,'queued thread read waits for cooldown');
 now+=250;ce.get('render')();await drain();assert.equal(cef.hidden('messages-dialogue'),false);assert.equal(cef.children('message-history')[0].children[1].textContent,'Привет из изолированной базы');assert.equal(cef.disabled('message-input'),true);assert.equal(cef.disabled('message-send'),true);
 now+=8001;ce.get('render')();assert.equal(cef.hidden('messages-refresh'),false);await click('messages-refresh');assert.equal(cef.children('message-threads').length,1);
 const before=remotes.length;cef.children('message-threads')[0].onclick();await dispatch();cef.escape();await dispatch();now+=250;ce.get('render')();await drain();assert.equal(remotes.length,before);assert.equal(browser.destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_messages')).rows[0].n,1);
});

test('read-only contacts wire shows preserved names and local search without add or destructive row',()=>{
 const cef=cefFixture();cef.call(NS+'bind',G);const draw=(s)=>cef.call(NS+'state',G,JSON.stringify(s));
 draw({kind:'home',seq:1,contactsEnabled:true});cef.click('open-contacts');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,1,'contacts']);
 draw({kind:'contacts',seq:2,readOnly:true,contacts:['Анна Зорина','Борис Денисов'],remainingMs:8000});assert.equal(cef.visible(),true);assert.equal(cef.hidden('contacts-app'),false);assert.equal(cef.hidden('contacts-plus'),true);assert.equal(cef.disabled('contacts-plus'),true);assert.equal(cef.children('contacts-list').length,2);assert.equal(cef.children('contacts-list')[0].onclick,undefined);assert.equal(cef.children('contacts-list')[0].children[1].textContent,'Анна Зорина');const before=cef.commands.length;cef.input('contacts-search','борис');assert.equal(cef.children('contacts-list').length,1);assert.equal(cef.children('contacts-list')[0].children[1].textContent,'Борис Денисов');assert.equal(cef.children('contacts-list')[0].onclick,undefined);assert.equal(cef.commands.length,before);cef.click('contacts-back');assert.deepEqual(cef.commands.at(-1),[NS+'action',G,2,'back']);
 draw({kind:'contacts',seq:3,contacts:['Анна Зорина'],remainingMs:8000});assert.equal(cef.hidden('contacts-plus'),false);assert.equal(typeof cef.children('contacts-list')[0].onclick,'function','older trusted contact UI unchanged');
});
