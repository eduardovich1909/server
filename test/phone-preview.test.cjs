'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const NS='regal:phonePreview:',UI='regal:phoneUI:';
const env={REGAL_PHONE_PREVIEW_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'};
const config={bind:'127.0.0.1',announce:false,port:22005};
test('real private preview entry: Arrow Up -> authenticated owner -> approved lock/home/actual own Garage -> close; untrusted writes inert',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a=Object.freeze({owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id}),b=Object.freeze({owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id});
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:1',model:'blista'});await recordAcquisition(c,{...b,acquisitionKey:'fixture:2',model:'sultan'});
 const srv=new Map(),cli=new Map(),keys=new Map(),calls=[],remotes=[],modals=new Set(),pending=[],browsers=[];
 let identity=null,now=100,locked=false;
 const player={id:1,health:100,call:(n,args)=>cli.get(n)?.(...args)};
 const server={events:{add:(n,f)=>srv.set(n,f)},players:{at:id=>id===1?player:null,exists:p=>p===player}};
 const cursor={visible:false,show:v=>cursor.visible=v};
 const client={events:{add:(n,f)=>cli.set(n,f),callRemote:(n,...args)=>{remotes.push([n,...args]);pending.push(Promise.resolve(srv.get(n)?.(player,...args)));}},keys:{bind:(key,down,f)=>keys.set(key,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor,chat:{push(){}}},browsers:{new:url=>{const browser={url,inputEnabled:false,mouseInputEnabled:false,call(event,...args){calls.push([event,...args]);},destroy(){this.destroyed=true;}};browsers.push(browser);return browser;}}};
 const {install}=require('../packages/rp/phone/preview-session');
 assert.equal(install(server,{env:{},config,getStore:()=>store,getIdentity:()=>identity}),null);
 install(server,{env,config,getStore:()=>store,getIdentity:()=>identity,now:()=>now});
 require('../client_packages/regal/phone/preview-client')(client,{focusMenu:(n,on)=>{if(on){modals.add(n);locked=true;}else{modals.delete(n);locked=false;}},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const drain=async()=>{while(pending.length)await Promise.all(pending.splice(0));};
 keys.get(0x26)();await drain();assert.equal(browsers.length,0);
 now+=1000;identity=a;keys.get(0x26)();await drain();assert.equal(browsers.length,1);assert.equal(cursor.visible,true);cli.get('browserDomReady')(browsers[0]);
 const latest=()=>{const [_,g,raw]=calls.filter(x=>x[0]===UI+'state').at(-1);return {g,...JSON.parse(raw)};};
 const action=async(name,...args)=>{const {g,seq}=latest();cli.get(UI+'action')(g,seq,name,...args);await drain();};
 assert.equal(latest().kind,'lock');await action('unlock');assert.deepEqual(latest(),{g:latest().g,seq:2,kind:'home',weatherEnabled:true,calendarEnabled:true});
 await action('garage');assert.deepEqual(latest().vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);assert.equal(latest().hasMore,false);
 const before=remotes.length;for(const name of ['sendMessage','contactApply','route','acknowledgeDialogue','messages','contacts'])await action(name,'spoof');assert.equal(remotes.length,before);
 await action('inspect',0);assert.equal(latest().kind,'detail');assert.equal(latest().vehicle.model,'blista');await action('close');assert.equal(cursor.visible,false);assert.equal(modals.size,0);assert.equal(browsers[0].destroyed,true);
 assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM regal_owned_vehicles')).rows[0].count,2);
});
test('server preview scope cannot be forged, page is bounded and exact cursor advances; switched identity during await yields no reply',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a=Object.freeze({owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id}),b=Object.freeze({owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id});
 const alt=Object.freeze({owner:'alice',characterId:(await store.create('alice','alt','Анна','Север')).id});
 for(let i=0;i<26;i++)await recordAcquisition(c,{...a,acquisitionKey:'fixture:a'+i,model:i===25?'futo':'blista'});
 await recordAcquisition(c,{...b,acquisitionKey:'fixture:b',model:'sultan'});
 await recordAcquisition(c,{...alt,acquisitionKey:'fixture:alt',model:'sultan'});
 const events=new Map(),out=[],player={id:1,health:100,call:(n,args)=>out.push([n,...args])};
 let identity=a,now=1000,delay=null;
 const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:p=>p===player,at:i=>i===1?player:null}};
 const {install,enabled}=require('../packages/rp/phone/preview-session');
 for(const invalid of [{...env,REGAL_PHONE_PREVIEW_ENABLED:'0'},{...env,REGAL_AUTH_ENABLED:'0'},{...env,REGAL_QA_DATABASE_URL:'not-used'},{...env,REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/anything'}])assert.equal(enabled(invalid,config),false);
 assert.equal(enabled(env,{...config,announce:true}),false);
 install(mp,{env,config,getStore:()=>delay||store,getIdentity:()=>identity,now:()=>now});
 const open=events.get(NS+'open'),read=events.get(NS+'read');
 open(player,'req1',b.characterId);assert.equal(out.length,0);
 open(player,'req1');const token=out[0][2];assert.match(token,/^[0-9a-f]{32}$/);
 await read(player,token,1,'garage',b.characterId);await read(player,'f'.repeat(32),1,'garage');await read(player,token,1,'sendMessage');assert.equal(out.length,1);
 await read(player,token,1,'garage');let page=JSON.parse(out.at(-1)[3]);assert.equal(page.vehicles.length,25);assert.equal(page.hasMore,true);assert.ok(page.vehicles.every(v=>v.model==='blista'&&Object.keys(v).sort().join(',')==='label,model,registryState'));
 now+=500;await read(player,token,1,'next');assert.equal(out.length,2);await read(player,token,2,'next');page=JSON.parse(out.at(-1)[3]);assert.deepEqual(page.vehicles,[{model:'futo',label:'Futo',registryState:'unknown'}]);assert.equal(page.hasMore,false);
 now+=500;let resolve;delay=new Promise(r=>resolve=r);const pending=read(player,token,3,'garage');identity=b;resolve(store);await pending;assert.equal(out.length,3);
 delay=null;await read(player,token,4,'garage');assert.equal(out.length,3);
 now+=500;open(player,'req2');const t2=out.at(-1)[2];assert.notEqual(t2,token);await read(player,t2,1,'garage');assert.deepEqual(JSON.parse(out.at(-1)[3]).vehicles,[{model:'sultan',label:'Sultan',registryState:'unknown'}]);
 events.get('playerDeath')(player);now+=500;await read(player,t2,2,'garage');assert.equal(out.length,5);
});
test('client preview owns focus only after exact server open; stale, malformed, timeout and competing focus fail closed',()=>{
 const events=new Map(),keys=new Map(),modals=new Set(),remote=[],browsers=[],frames=[];let now=100,locked=false;
 const cursor={visible:false,show:v=>cursor.visible=v};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...args)=>remote.push(args)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},browsers:{new:()=>{const b={inputEnabled:false,mouseInputEnabled:false,call:(...args)=>frames.push(args),destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,on)=>{if(on)modals.add(n);else modals.delete(n);locked=modals.size>0;},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const toggle=keys.get(0x26),opened=events.get(NS+'opened'),ready=events.get('browserDomReady'),action=events.get(UI+'action'),render=events.get('render'),page=events.get(NS+'page'),g='a'.repeat(32);
 toggle();opened('stale',g);assert.equal(browsers.length,0);opened(remote[0][1],g);assert.equal(browsers.length,1);ready({});assert.equal(frames.length,0);ready(browsers[0]);action(g,1,'unlock');action(g,2,'garage');assert.equal(remote.length,2);
 page(g,2,JSON.stringify({kind:'list',seq:1,vehicles:[],remainingMs:100,hasMore:false}));assert.equal(browsers[0].destroyed,undefined);
 page(g,1,JSON.stringify({kind:'list',seq:1}));assert.equal(browsers[0].destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 now+=1000;toggle();opened(remote.at(-1)[1],g);ready(browsers[1]);action(g,1,'unlock');action(g,2,'garage');now+=8000;render();assert.equal(browsers[1].destroyed,true);assert.equal(modals.size,0);
 now+=1000;toggle();opened(remote.at(-1)[1],g);ready(browsers[2]);modals.add('inventory');locked=true;render();assert.equal(browsers[2].destroyed,true);assert.equal(cursor.visible,true);assert.deepEqual([...modals],['inventory']);
 modals.clear();locked=false;cursor.visible=false;now+=1000;toggle();opened(remote.at(-1)[1],g);ready(browsers[3]);events.get('regal:style:open')();assert.equal(browsers[3].destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);
});
test('fresh private character database lazily prepares existing ownership schema only on Garage, retries failed preparation, then confirms empty',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());let fail=false;
 const c={query:(...a)=>db.query(...a),tx:f=>fail?Promise.reject(Error('unavailable')):db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store');await migrate(c);const store=new Store(c);
 const scope=Object.freeze({owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id});
 const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};let now=1000;
 const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:v=>v===p,at:id=>id===1?p:null}};
 const {install}=require('../packages/rp/phone/preview-session');
 const table=async()=> (await c.query("SELECT to_regclass('regal_owned_vehicles') AS name")).rows[0].name;
 assert.equal(await table(),null);install(mp,{env,config,getStore:()=>store,getIdentity:()=>scope,now:()=>now});
 events.get(NS+'open')(p,'req1');const token=out[0][2];assert.equal(await table(),null);
 fail=true;await events.get(NS+'read')(p,token,1,'garage');assert.equal(JSON.parse(out.at(-1)[3]).kind,'error');assert.equal(await table(),null);
 fail=false;now+=500;await events.get(NS+'read')(p,token,2,'garage');assert.deepEqual(JSON.parse(out.at(-1)[3]),{kind:'list',seq:1,remainingMs:8000,hasMore:false,vehicles:[]});
 assert.equal(await table(),'regal_owned_vehicles');assert.equal((await c.query('SELECT count(*)::int AS count FROM regal_owned_vehicles')).rows[0].count,0);
});
test('client installer is a graceful no-op without every required native API',()=>{
 const install=require('../client_packages/regal/phone/preview-client'),options={focusMenu(){},isMenuOpen(){},ownsFocus(){}};
 const complete=()=>({keys:{bind(){throw Error('unexpected registration');}},events:{add(){throw Error('unexpected registration');},callRemote(){}},browsers:{new(){}},gui:{cursor:{show(){}}},game:{ui:{isPauseMenuActive(){}}},players:{local:{getHealth:()=>200,isDead:()=>false}}});
 for(const path of [['keys','bind'],['events','add'],['events','callRemote'],['browsers','new'],['gui','cursor','show'],['game','ui','isPauseMenuActive'],['players']]){
  const mp=complete();let target=mp;for(const key of path.slice(0,-1))target=target[key];delete target[path.at(-1)];assert.equal(install(mp,options),null,path.join('.'));
 }
 assert.equal(install({},options),null);
});
test('physical Up release fallback works without keyup callback; exact keyup de-duplication, blocked cursor diagnostic and disabled profile silence',()=>{
 const events=new Map(),keys=new Map(),remote=[],chat=[],browsers=[],modals=new Set();let now=1000,down=false;
 const cursor={visible:false,show:v=>cursor.visible=v};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...args)=>remote.push(args)},keys:{bind:(k,d,f)=>keys.set(k,f),isDown:k=>{assert.equal(k,0x26);return down;}},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor,chat:{push:v=>chat.push(v)}},browsers:{new:()=>{const b={inputEnabled:false,mouseInputEnabled:false,call(){},destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,v)=>v?modals.add(n):modals.delete(n),isMenuOpen:()=>modals.size>0,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const render=events.get('render'),keyup=keys.get(0x26);
 // Real client playerReady sends profile probe. No opted-in server response => no diagnostic even if cursor blocked.
 events.get('playerReady')();assert.deepEqual(remote,[[NS+'probe']]);cursor.visible=true;keyup();assert.deepEqual(chat,[]);assert.equal(browsers.length,0);
 events.get(NS+'profile')(true);now+=1000;keyup();assert.equal(chat.length,1);assert.match(chat[0],/курсор/i);keyup();assert.equal(chat.length,1);assert.equal(cursor.visible,true);assert.equal(remote.length,1);
 now+=1000;cursor.visible=false;down=true;render();render();down=false;render();
 assert.equal(remote.length,2);assert.equal(remote[1][0],NS+'open');keyup();assert.equal(remote.length,2);
 events.get(NS+'opened')(remote[1][1],'a'.repeat(32));assert.equal(browsers.length,1);events.get('browserDomReady')(browsers[0]);keyup();assert.equal(browsers[0].destroyed,undefined);
 now+=1000;down=true;render();down=false;keyup();render();assert.equal(browsers[0].destroyed,true);assert.equal(modals.size,0);assert.equal(remote.length,2);
 // Profile-enabled explicit request timeout is visible, no automatic retry.
 now+=1000;keyup();now+=8000;render();assert.ok(chat.some(v=>/ответ.*сервер/i.test(v)));assert.equal(remote.length,3);
});
test('local health must use documented native getters without server-side property or dead/invalid fallback',()=>{
 const {createPhoneClientOwner,isLocalPlayerAlive}=require('../client_packages/regal/phone/native-client');
 assert.equal(isLocalPlayerAlive({getHealth:()=>200,isDead:()=>false}),true);
 for(const p of [{health:100},{health:100,getHealth:()=>NaN,isDead:()=>false},{getHealth:()=>200,isDead:()=>true},{getHealth:()=>0,isDead:()=>false},{getHealth:()=>200},{getHealth:()=>200,isDead:()=>undefined},{getHealth:()=>{throw Error('native');},isDead:()=>false}])assert.equal(isLocalPlayerAlive(p),false);
 const modals=new Set(),cursor={visible:false,show:v=>cursor.visible=v},mp={players:{local:{health:100}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},browsers:{new(){throw Error('must not create');}}};
 const ui=createPhoneClientOwner(mp,{clientUiAccepted:true,focusMenu:(name,v)=>v?modals.add(name):modals.delete(name),isMenuOpen:()=>modals.size>0,ownsFocus:()=>modals.size===1&&modals.has('phone'),getSelectedGeneration:()=>Object.freeze({}),canUsePhone:()=>true,onReady:()=>true,forwardCommand:()=>true,onRetire:()=>{}});
 assert.equal(ui.open(),null);assert.equal(modals.size,0);assert.equal(cursor.visible,false);ui.dispose();
});
test('private server probe and denial diagnostics are bounded, numeric-only pool overload preserves exact native object and owner scope',()=>{
 const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};let current=p,now=1000,scope=null;
 const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:id=>{if(typeof id!=='number')throw Error('ID overload only');return id===1;},at:id=>id===1?current:null}};
 const {install}=require('../packages/rp/phone/preview-session');
 install(mp,{env,config,getStore:()=>{throw Error('probe/open must not read SQL');},getIdentity:()=>scope,now:()=>now});
 const probe=events.get(NS+'probe'),open=events.get(NS+'open');
 probe(p,'extra');assert.equal(out.length,0);probe(p);probe(p);assert.deepEqual(out,[[NS+'profile',true]]);
 open(p,'request1');assert.deepEqual(out.at(-1),[NS+'opened','request1','','selection']);
 now+=1000;scope=Object.freeze({owner:'alice',characterId:'1'});p.health=0;open(p,'request2');assert.deepEqual(out.at(-1),[NS+'opened','request2','','health']);
 now+=1000;p.health=100;current={id:1,health:100};open(p,'request3');assert.deepEqual(out.at(-1),[NS+'opened','request3','','pool']);
 now+=1000;current=p;open(p,'request4');assert.match(out.at(-1)[2],/^[0-9a-f]{32}$/);assert.equal(out.at(-1).length,3);
 events.get('playerQuit')(p);now+=1000;open(p,'request5');probe(p);assert.equal(out.length,5);
});
test('explicit isolated QA phone is only available to allowlisted selected actors, actual Garage read cannot leak other owner',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a={owner:'account:7',characterId:(await store.create('account:7','a','Анна','Зорина')).id},b={owner:'account:8',characterId:(await store.create('account:8','b','Борис','Денисов')).id},other={owner:'account:9',characterId:(await store.create('account:9','c','Семён','Иванов')).id};
 await recordAcquisition(c,{...a,acquisitionKey:'qa:1',model:'blista'});await recordAcquisition(c,{...b,acquisitionKey:'qa:2',model:'sultan'});await recordAcquisition(c,{...other,acquisitionKey:'qa:3',model:'sultan'});
 const qa={REGAL_AUTH_ENABLED:'1',REGAL_QA_PHONE_PREVIEW_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,9',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)},qaConfig={bind:'127.0.0.1',announce:false,port:22105};
 const {enabled,install}=require('../packages/rp/phone/preview-session');
 assert.equal(enabled(qa,qaConfig),true);
 for(const bad of [{...qa,REGAL_QA_PHONE_PREVIEW_ENABLED:'0'},{...qa,REGAL_TEST_DATABASE_URL:env.REGAL_TEST_DATABASE_URL},{...qa,REGAL_QA_DATABASE_URL:env.REGAL_TEST_DATABASE_URL},{...qa,REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,7'},{...qa,REGAL_QA_BOOT_ID:undefined},{...qa,REGAL_AUTH_ENABLED:'0'}])assert.equal(enabled(bad,qaConfig),false);
 assert.equal(enabled(qa,config),false);assert.equal(enabled({...env,REGAL_QA_PHONE_PREVIEW_ENABLED:'1'},config),true);
 const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([1,n,...args])},q={id:2,health:100,call:(n,args)=>out.push([2,n,...args])};
 let current=null,now=1000,delay=null,reads=0;
 const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:v=>v===p||v===q,at:id=>id===1?p:id===2?q:null}};
 install(mp,{env:qa,config:qaConfig,getStore:()=>{reads++;return delay||store;},getIdentity:v=>v===p?current:other,now:()=>now});
 const probe=events.get(NS+'probe'),open=events.get(NS+'open'),read=events.get(NS+'read');
 probe(p);open(p,'notSelected');assert.equal(out.length,0);assert.equal(reads,0);
 current=b;now+=1000;probe(p);open(p,'unlisted');assert.equal(out.length,0);assert.equal(reads,0);
 current=a;now+=1000;probe(p);open(p,'allowed');assert.deepEqual(out[0],[1,NS+'profile',true]);const token=out[1][3];assert.match(token,/^[a-f0-9]{32}$/);
 await read(q,token,1,'garage');await read(p,token,1,'sendMessage');await read(p,token,1,'garage',other.characterId);assert.equal(reads,0);assert.equal(out.length,2);
 await read(p,token,1,'garage');const page=JSON.parse(out[2][4]);assert.deepEqual(page.vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);assert.equal(reads,1);
 now+=500;let resolve;delay=new Promise(r=>resolve=r);const pending=read(p,token,2,'garage');current=b;resolve(store);await pending;assert.equal(out.length,3);
 current=a;delay=null;now+=500;open(p,'again');const t2=out.at(-1)[3];
 // Even a mutable trusted fixture replacing owner/character within the same
 // reference cannot widen an already opened QA session to another allowed actor.
 now+=500;delay=new Promise(r=>resolve=r);const p2=read(p,t2,1,'garage');a.owner=other.owner;a.characterId=other.characterId;resolve(store);await p2;assert.equal(out.length,4);
 assert.equal((await db.query('SELECT count(*)::int AS count FROM regal_owned_vehicles')).rows[0].count,3);
});

test('real preview bridge waits for delayed native properties after DOM; no early CEF or Garage remote',()=>{
 const events=new Map(),keys=new Map(),remotes=[],frames=[],chat=[],modals=new Set();let now=1000,confirmed=false,requested=false,locked=false;
 const cursor={get visible(){return confirmed&&requested;},show:(_,visible)=>{requested=visible;}};
 const browser={get inputEnabled(){return confirmed;},set inputEnabled(v){},get mouseInputEnabled(){return confirmed;},set mouseInputEnabled(v){},call:(...x)=>frames.push(x),destroy(){this.destroyed=true;}};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...x)=>remotes.push(x)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor,chat:{push:x=>chat.push(x)}},browsers:{new:()=>browser}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,o)=>{if(o){modals.add(n);locked=true;}else modals.delete(n);},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 keys.get(0x26)();const g='a'.repeat(32);events.get('regal:phonePreview:opened')(remotes[0][1],g);
 events.get('browserDomReady')(browser);events.get('regal:phoneUI:action')(g,1,'garage');assert.deepEqual(frames,[]);assert.equal(remotes.length,1);assert.equal(browser.destroyed,undefined);
 now+=100;confirmed=true;events.get('render')();assert.equal(frames.length,2);assert.equal(JSON.parse(frames[1][2]).kind,'lock');
 events.get('regal:phoneUI:action')(g,1,'unlock');assert.equal(JSON.parse(frames[2][2]).kind,'home');
 events.get('regal:phoneUI:action')(g,2,'close');assert.equal(browser.destroyed,true);assert.equal(requested,false);assert.equal(modals.size,0);assert.deepEqual(chat,[]);
});

test('preview timeout publishes only a fixed stage, not native data or exception text',()=>{
 const events=new Map(),keys=new Map(),remotes=[],chat=[],modals=new Set();let now=1000,locked=false;
 const cursor={visible:false,show:(_,visible)=>{cursor.visible=visible;}};
 const browser={get inputEnabled(){return 'hidden-native-value';},set inputEnabled(v){},get mouseInputEnabled(){throw Error('hidden-native-error');},set mouseInputEnabled(v){},call(){assert.fail('unconfirmed browser must not receive state');},destroy(){this.destroyed=true;}};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...x)=>remotes.push(x)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor,chat:{push:x=>chat.push(x)}},browsers:{new:()=>browser}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,o)=>{if(o){modals.add(n);locked=true;}else modals.delete(n);},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 keys.get(0x26)();events.get('regal:phonePreview:opened')(remotes[0][1],'a'.repeat(32));events.get('browserDomReady')(browser);
 now+=2000;events.get('render')();events.get('render')();
 assert.deepEqual(chat,['Regal: Браузер телефона не подтвердил ввод (inputEnabled).']);assert.equal(browser.destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);assert.equal(remotes.length,1);
});

test('Arrow Up preview observes actual world native clock/weather/calendar, refreshes and clears missing data without server requests',()=>{
 const events=new Map(),keys=new Map(),frames=[],remote=[],modals=new Set();let now=1000,minute=5,day=26,month=11,unavailable=false,locked=false;
 const cursor={visible:false,show:(_,v)=>cursor.visible=v},browser={inputEnabled:false,mouseInputEnabled:false,call:(...x)=>frames.push(x),destroy(){this.destroyed=true;}};
 const get=v=>()=>{if(unavailable)throw Error('unavailable');return v;};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...x)=>remote.push(x)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false},clock:{getHours:get(8),getMinutes:()=>get(minute)(),getDayOfMonth:()=>get(day)(),getMonth:()=>get(month)(),getYear:get(2013)},gameplay:{getPrevWeatherTypeHashName:get(0x54A69840),getNextWeatherTypeHashName:get(0x54A69840)}},gui:{cursor},browsers:{new:()=>browser}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,o)=>{if(o){modals.add(n);locked=true;}else modals.delete(n);},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 keys.get(0x26)();const g='a'.repeat(32);events.get(NS+'opened')(remote[0][1],g);events.get('browserDomReady')(browser);
 const latest=()=>frames.filter(x=>x[0]===UI+'world').at(-1);
 assert.deepEqual(JSON.parse(latest()[2]),{clock:'08:05',weather:'rain',date:'26.12.2013'});
 const action=events.get(UI+'action'),screen=()=>JSON.parse(frames.filter(x=>x[0]===UI+'state').at(-1)[2]);
 action(g,1,'weather');assert.equal(screen().kind,'lock');
 action(g,1,'unlock');assert.deepEqual(screen(),{kind:'home',weatherEnabled:true,calendarEnabled:true,seq:2});
 action('b'.repeat(32),2,'weather');action(g,1,'weather');assert.equal(screen().kind,'home');
 action(g,2,'weather');assert.deepEqual(screen(),{kind:'weather',seq:3});
 action(g,3,'garage');assert.equal(screen().kind,'weather');assert.equal(remote.length,1);
 minute=6;now+=1000;events.get('render')();assert.equal(JSON.parse(latest()[2]).clock,'08:06');
 unavailable=true;now+=1000;events.get('render')();assert.deepEqual(JSON.parse(latest()[2]),{});
 assert.equal(remote.length,1);action(g,3,'back');assert.equal(screen().kind,'home');action(g,4,'weather');assert.equal(screen().kind,'weather');action(g,5,'home');assert.equal(screen().kind,'home');action(g,6,'calendar');assert.equal(screen().kind,'calendar');
 action(g,7,'garage');assert.equal(screen().kind,'calendar');
 unavailable=false;day=31;month=1;now+=1000;events.get('render')();assert.deepEqual(JSON.parse(latest()[2]),{clock:'08:06',weather:'rain'});
 action(g,7,'back');assert.equal(screen().kind,'home');action(g,8,'calendar');assert.equal(screen().kind,'calendar');action(g,9,'home');assert.equal(screen().kind,'home');action(g,10,'close');const count=frames.length;now+=1000;events.get('render')();assert.equal(frames.length,count);
});

test('closed QA Settings proof and native explicit confirmation gate device-local brightness, no CEF write or new network',()=>{
 const events=new Map(),keys=new Map(),frames=[],remote=[],modals=new Set();let now=1000,locked=false,armed=null,flushes=0;
 const storage={data:{},flush(){flushes++;}},cursor={visible:false,show:(_,v)=>{cursor.visible=v;}},browser={inputEnabled:false,mouseInputEnabled:false,call:(...x)=>frames.push(x),destroy(){this.destroyed=true;}};
 const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...x)=>remote.push(x)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},storage,browsers:{new:()=>browser}};
 require('../client_packages/regal/phone/preview-client')(mp,{settingsQaAccepted:true,nativeConfirm:{arm:(request,confirm)=>{armed={request,confirm};return ()=>{};}},focusMenu:(n,o)=>{if(o){modals.add(n);locked=true;}else modals.delete(n);},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const g='a'.repeat(32),action=events.get(UI+'action'),screen=()=>JSON.parse(frames.filter(x=>x[0]===UI+'state').at(-1)[2]);
 keys.get(0x26)();events.get(NS+'opened')(remote[0][1],g,'qa-settings-v1');events.get('browserDomReady')(browser);action(g,1,'unlock');
 assert.equal(screen().settingsEnabled,true);
 action(g,2,'settings');const frame=frames.filter(x=>x[0]===UI+'settingsFrame').at(-1);assert.ok(frame);const id=frame[3];
 action(g,2,'settingsHint',id,1,75);assert.equal(flushes,0);assert.equal(armed.request.brightness,75);
 action(g,2,'settingsHint',id,1,50);assert.equal(armed.request.brightness,75);assert.equal(flushes,0);
 armed.confirm();assert.equal(flushes,1);assert.equal(storage.data.regalPhoneAppearanceV1.brightness,75);armed.confirm();assert.equal(flushes,1);
 now+=1000;action(g,2,'settingsHint',id,3,80);assert.equal(armed.request.brightness,80);const old=armed.confirm;
 action(g,2,'settingsClose',id);old();assert.equal(flushes,1);assert.equal(remote.length,1);
 action(g,2,'close');locked=false;now+=1000;keys.get(0x26)();const nextGen='b'.repeat(32);
 events.get(NS+'opened')(remote.at(-1)[1],nextGen,'qa-settings-v1');events.get('browserDomReady')(browser);
 assert.deepEqual(screen(),{kind:'lock',seq:1,appearanceBrightness:75},'fresh accepted lock uses existing readback without entering Settings');
 assert.equal(flushes,1);assert.equal(remote.length,2);
 action(nextGen,1,'close');locked=false;now+=1000;keys.get(0x26)();events.get(NS+'opened')(remote.at(-1)[1],'c'.repeat(32));events.get('browserDomReady')(browser);
 assert.deepEqual(screen(),{kind:'lock',seq:1});assert.equal(flushes,1);
});

test('QA capability is emitted only for explicitly accepted dedicated allowlisted QA session',()=>{
 const qa={REGAL_AUTH_ENABLED:'1',REGAL_QA_PHONE_PREVIEW_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)},qaConfig={bind:'127.0.0.1',announce:false,port:22105};
 for(const [env0,config0,accepted,owner,expected] of [[qa,qaConfig,true,'account:7',true],[qa,qaConfig,false,'account:7',false],[qa,qaConfig,true,'account:8',false],[env,config,true,'account:7',false]]){
  const events=new Map(),out=[],scope={owner,characterId:'1'},player={id:1,health:100,call:(n,args)=>out.push(args)},mp={events:{add:(n,f)=>events.set(n,f)},players:{at:()=>player,exists:()=>true}};
  require('../packages/rp/phone/preview-session').install(mp,{env:env0,config:config0,settingsQaAccepted:accepted,getIdentity:()=>scope,getStore(){assert.fail('settings must not query DB');},now:()=>1000});
  events.get(NS+'open')(player,'abc');assert.equal(out.some(x=>x.includes('qa-settings-v1')),expected);
 }
});

test('ordinary profile true or missing native confirmation adapter cannot enable QA Settings',()=>{
 for(const [marker,withAdapter] of [[false,true],[true,false]]){
  const events=new Map(),keys=new Map(),frames=[],remote=[],modals=new Set();let locked=false;
  const cursor={visible:false,show:(_,v)=>{cursor.visible=v;}},browser={inputEnabled:false,mouseInputEnabled:false,call:(...x)=>frames.push(x),destroy(){}};
  const mp={events:{add:(n,f)=>events.set(n,f),callRemote:(...x)=>remote.push(x)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local:{getHealth:()=>200,isDead:()=>false}},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},storage:{data:{},flush(){assert.fail('must not write');}},browsers:{new:()=>browser}};
  require('../client_packages/regal/phone/preview-client')(mp,{settingsQaAccepted:true,...(withAdapter?{nativeConfirm:{arm(){assert.fail('must not arm');}}}:{}),focusMenu:(n,o)=>{if(o){modals.add(n);locked=true;}else modals.delete(n);},isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>1000});
  const g='a'.repeat(32);events.get(NS+'profile')(true);keys.get(0x26)();events.get(NS+'opened')(remote[0][1],g,...(marker?['qa-settings-v1']:[]));events.get('browserDomReady')(browser);events.get(UI+'action')(g,1,'unlock');events.get(UI+'action')(g,2,'settings');
  assert.deepEqual(JSON.parse(frames.filter(x=>x[0]===UI+'state').at(-1)[2]),{kind:'home',weatherEnabled:true,calendarEnabled:true,seq:2});assert.equal(frames.some(x=>x[0]===UI+'settingsFrame'),false);
 }
});
test('active handset server token revokes on same selected actor respawn',async()=>{
 const se=new Map(),replies=[];
 let now=1000,reads=0,delay=null;
 const scope=Object.freeze({owner:'alice',characterId:'1'}),p={id:1,health:100,call:(n,args)=>replies.push([n,...args])};
 const server={events:{add:(n,f)=>se.set(n,f)},players:{at:id=>id===1?p:null,exists:v=>v===p}};
 require('../packages/rp/phone/preview-session').install(server,{env,config,getIdentity:()=>scope,getStore:()=>{reads++;if(delay)return delay;throw Error('fixture must not access SQL');},now:()=>now});
 se.get(NS+'open')(p,'first');const old=replies.at(-1)[2];
 // Same selected object and alive native player after a spawn is a new lifetime.
 se.get('playerSpawn')?.(p);
 await se.get(NS+'read')(p,old,1,'garage');assert.equal(reads,0);assert.equal(replies.length,1);
 now+=500;se.get(NS+'open')(p,'fresh');const fresh=replies.at(-1)[2];assert.notEqual(fresh,old);
 let resolve,sql=0;delay=new Promise(r=>resolve=r);
 const pending=se.get(NS+'read')(p,fresh,1,'garage');assert.equal(reads,1);
 se.get('playerSpawn')(p);resolve({connection:{query(){sql++;throw Error('stale SQL');},tx(){sql++;throw Error('stale SQL');}}});await pending;
 assert.equal(sql,0);assert.equal(replies.length,2);
});
test('active handset client closes only local death/spawn and invalidates pending open',()=>{
 const ce=new Map(),keys=new Map(),modals=new Set(),browsers=[],frames=[],remotes=[];let now=1000;
 const local={getHealth:()=>200,isDead:()=>false},other={getHealth:()=>200,isDead:()=>false};
 const cursor={visible:false,show:v=>{cursor.visible=v;}};
 const mp={events:{add:(n,f)=>ce.set(n,f),callRemote:(...a)=>remotes.push(a)},keys:{bind:(k,d,f)=>keys.set(k,f)},players:{local},game:{ui:{isPauseMenuActive:()=>false}},gui:{cursor},browsers:{new:()=>{const b={inputEnabled:false,mouseInputEnabled:false,call:(...a)=>frames.push(a),destroy(){this.destroyed=true;}};browsers.push(b);return b;}}};
 require('../client_packages/regal/phone/preview-client')(mp,{focusMenu:(n,on)=>on?modals.add(n):modals.delete(n),isMenuOpen:()=>modals.size>0,ownsFocus:()=>modals.size===1&&modals.has('phone'),now:()=>now});
 const open=()=>{keys.get(0x26)();ce.get(NS+'opened')(remotes.at(-1)[1],'a'.repeat(32));const b=browsers.at(-1);ce.get('browserDomReady')(b);return b;};
 const first=open();assert.equal(cursor.visible,true);
 ce.get('playerDeath')(other);ce.get('playerSpawn')?.(other);assert.equal(first.destroyed,undefined);assert.ok(modals.has('phone'));
 ce.get('playerSpawn')?.(local);assert.equal(first.destroyed,true);assert.equal(cursor.visible,false);assert.equal(modals.size,0);
 now+=500;keys.get(0x26)();const req=remotes.at(-1)[1];ce.get('playerSpawn')?.(local);ce.get(NS+'opened')(req,'b'.repeat(32));assert.equal(browsers.length,1);
 now+=500;const second=open();ce.get('playerDeath')(local);assert.equal(second.destroyed,true);assert.equal(cursor.visible,false);
 now+=500;const third=open();ce.get('regal:characters:state')?.(JSON.stringify({status:'selected',characterId:'2'}));assert.equal(third.destroyed,true);
 now+=500;const fourth=open();ce.get('regal:appearance:open')?.();assert.equal(fourth.destroyed,true);
});

test('Garage read never delivers after native actor rekey during ownership SELECT; old token cannot revive',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());
 let pause=false,entered,release;
 const c={query:async(sql,...args)=>{
  const result=await db.query(sql,...args);
  if(pause&&sql.includes('LEFT JOIN regal_owned_vehicles')){pause=false;await new Promise(r=>{release=r;entered();});}
  return result;
 },tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const scope=Object.freeze({owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id});
 await recordAcquisition(c,{...scope,acquisitionKey:'fixture:one',model:'blista'});
 let now=1000;const ev=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};
 const mp={events:{add:(n,f)=>ev.set(n,f)},players:{at:id=>id===p.id?p:null,exists:v=>v===p||v===p.id}};
 require('../packages/rp/phone/preview-session').install(mp,{env,config,getStore:()=>store,getIdentity:()=>scope,now:()=>now});
 const open=ev.get(NS+'open'),read=ev.get(NS+'read');
 open(p,'req1');const token=out[0][2];
 const reached=new Promise(r=>entered=r);pause=true;
 const pending=read(p,token,1,'garage');await reached;
 p.id=2;release();await pending;
 assert.equal(out.length,1,'old native actor may not receive a Garage page');
 p.id=1;now+=500;await read(p,token,2,'garage');assert.equal(out.length,1,'observed rekey permanently retires token');
 now+=500;open(p,'req2');const fresh=out.at(-1)[2];assert.notEqual(fresh,token);
 await read(p,fresh,1,'garage');assert.deepEqual(JSON.parse(out.at(-1)[3]).vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);
});

test('final Garage native callback cannot deliver after lifecycle or selected identity changes',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a={owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id},b={owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id};
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:a',model:'blista'});
 await recordAcquisition(c,{...b,acquisitionKey:'fixture:b',model:'sultan'});
 function fixture(){
  const ev=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};
  const f={scope:{...a},at:0,out,ev,p,now:1000};
  const mp={events:{add:(n,g)=>ev.set(n,g)},players:{at:id=>{f.at++;f.onAt?.();return id===1?p:null;},exists:v=>v===p}};
  require('../packages/rp/phone/preview-session').install(mp,{env,config,getStore:()=>store,getIdentity:()=>f.scope,now:()=>f.now});
  f.open=()=>{ev.get(NS+'open')(p,'req1');return out.at(-1)?.[2];};
  f.read=(token,seq=1)=>ev.get(NS+'read')(p,token,seq,'garage');
  return f;
 }
 const baseline=fixture();const token=baseline.open(),openCount=baseline.at;baseline.at=0;await baseline.read(token);const readCount=baseline.at;
 assert.equal(baseline.out.length,2);
 for(const mutate of [f=>f.ev.get('playerDeath')(f.p),f=>f.ev.get('playerSpawn')(f.p),f=>{f.scope=b;},f=>Object.assign(f.scope,b)]){
  const f=fixture(),token=f.open();f.at=0;f.onAt=()=>{if(f.at===readCount)mutate(f);};
  await f.read(token);assert.equal(f.out.length,1,'final native boundary lost selected actor');
  f.onAt=null;f.scope={...a};f.now+=500;await f.read(token,2);assert.equal(f.out.length,1);
  f.now+=500;const fresh=f.open();assert.notEqual(fresh,token);await f.read(fresh);assert.equal(f.out.length,3);
 }
 for(const mutate of [f=>f.ev.get('playerDeath')(f.p),f=>f.ev.get('playerSpawn')(f.p),f=>{f.scope=b;},f=>Object.assign(f.scope,b)]){
  const f=fixture();f.onAt=()=>{if(f.at===openCount)mutate(f);};
  const stale=f.open();assert.ok(!stale,'cannot arm token after final native opening boundary');
  f.onAt=null;f.scope={...a};f.now+=500;const fresh=f.open();assert.match(fresh,/^[a-f0-9]{32}$/);await f.read(fresh);assert.equal(JSON.parse(f.out.at(-1)[3]).vehicles[0].model,'blista');
 }
});

test('native getter and captured reply boundary cannot disclose a Garage page after actor or selection revocation',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...args)=>db.query(...args),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
 await migrate(c);await prepareOwnership(c);const store=new Store(c);
 const a=Object.freeze({owner:'alice',characterId:(await store.create('alice','a','Анна','Зорина')).id});
 const b=Object.freeze({owner:'bob',characterId:(await store.create('bob','b','Борис','Денисов')).id});
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:a',model:'blista'});
 await recordAcquisition(c,{...b,acquisitionKey:'fixture:b',model:'sultan'});
 function fixture(){
  const ev=new Map(),out=[],f={ev,out,scope:a,now:1000,ids:0,calls:0};
  const send=function(n,args){assert.equal(this,p);out.push([n,...args]);};
  const p={health:100,get id(){f.ids++;f.onId?.();return 1;},get call(){f.calls++;f.onCall?.();return send;}};
  f.p=p;
  const mp={events:{add:(n,g)=>ev.set(n,g)},players:{at:id=>id===1?p:null,exists:v=>v===p}};
  require('../packages/rp/phone/preview-session').install(mp,{env,config,getStore:()=>store,getIdentity:()=>f.scope,now:()=>f.now});
  f.open=()=>{ev.get(NS+'open')(p,'req1');return out.at(-1)?.[2];};
  f.read=(token,seq=1)=>ev.get(NS+'read')(p,token,seq,'garage');
  return f;
 }
 const baseline=fixture(),token=baseline.open(),openIdCount=baseline.ids;
 assert.match(token,/^[a-f0-9]{32}$/);assert.equal(baseline.calls,1);
 baseline.ids=0;await baseline.read(token);const readIdCount=baseline.ids;
 assert.equal(baseline.out.length,2);assert.equal(baseline.calls,2);
 assert.deepEqual(JSON.parse(baseline.out.at(-1)[3]).vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);
 for(const boundary of ['id','call'])for(const revoke of [f=>{f.scope=b;},f=>f.ev.get('playerSpawn')(f.p),f=>f.ev.get('playerQuit')(f.p)]){
  const f=fixture(),token=f.open();f.ids=0;
  if(boundary==='id')f.onId=()=>{if(f.ids===readIdCount)revoke(f);};else f.onCall=()=>revoke(f);
  await f.read(token);assert.equal(f.out.length,1,`${boundary}: no stale page`);
  f.onId=null;f.onCall=null;f.scope=a;f.now+=500;
  await f.read(token,2);assert.equal(f.out.length,1,'revocation cannot revive old token');
 }
 for(const boundary of ['id','call']){
  const f=fixture();
  if(boundary==='id')f.onId=()=>{if(f.ids===openIdCount)f.scope=b;};else f.onCall=()=>{f.scope=b;};
  const stale=f.open();assert.ok(!stale,`${boundary}: cannot arm stale open`);
  f.onId=null;f.onCall=null;f.scope=b;f.now+=500;
  const fresh=f.open();assert.match(fresh,/^[a-f0-9]{32}$/);await f.read(fresh);
  assert.deepEqual(JSON.parse(f.out.at(-1)[3]).vehicles,[{model:'sultan',label:'Sultan',registryState:'unknown'}]);
 }
});

test('private message reads use exact prior server page/cursor; reject foreign peer address and revoke during SQL',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());let pause=false,entered,release,queries=0;
 const c={query:async(sql,...args)=>{queries++;const r=await db.query(sql,...args);if(pause&&sql.includes('FROM regal_phone_messages m WHERE')){pause=false;await new Promise(r=>{release=r;entered();});}return r;},tx:f=>db.transaction(f)};
 const {Store}=require('../packages/rp/characters/store'),{prepareMessages,sendMessage}=require('../packages/rp/phone/messages'),{issueIdentity}=require('../packages/rp/phone/identity');await prepareMessages(c);const store=new Store(c);
 const a=Object.freeze({owner:'account:7',characterId:(await store.create('account:7','a','Анна','Зорина')).id}),b={owner:'account:8',characterId:(await store.create('account:8','b','Борис','Денисов')).id};const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');await issueIdentity(c,{...a,phoneId:id(7)});await issueIdentity(c,{...b,phoneId:id(8)});
 for(let n=1;n<=26;n++)await sendMessage(c,{...b,recipientPhoneId:id(7),operationKey:'message:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0'),text:'Сообщение '+n});
 let now=1000,scope=a;const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};
 const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:v=>v===p,at:i=>i===1?p:null}};
 require('../packages/rp/phone/preview-session').install(mp,{env:{...env,REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:a.characterId},config:{...config,port:22205},getStore:()=>store,getIdentity:()=>scope,now:()=>now});
 events.get(NS+'open')(p,'read1');const token=out[0][2],frame=()=>JSON.parse(out.at(-1)[3]);assert.equal(out[0][3],'private-messages-read-v1');
 const read=async(seq,kind,...extra)=>{now+=250;return events.get(NS+'read')(p,token,seq,kind,...extra);};
 let before=queries;await read(1,'thread',id(8));assert.equal(queries,before);assert.equal(out.length,1);
 await read(1,'messages');assert.equal(frame().threads.length,1);assert.equal(frame().threads[0].text,'Сообщение 26');
 await read(2,'thread',0);assert.equal(frame().messages.length,25);assert.equal(frame().hasOlder,true);assert.equal(frame().messages[0].text,'Сообщение 26');
 await read(3,'olderMessages');assert.equal(frame().messages.length,1);assert.equal(frame().messages[0].text,'Сообщение 1');assert.equal(frame().hasOlder,false);
 now+=8000;before=queries;await read(4,'dialogueRefresh');assert.equal(frame().kind,'messagesError');assert.equal(queries,before);
 await read(5,'messages');const n=out.length;pause=true;const wait=new Promise(r=>entered=r),pending=read(6,'thread',0);await wait;events.get('playerSpawn')(p);release();await pending;assert.equal(out.length,n);
 before=queries;await read(7,'messages');assert.equal(queries,before);
});

test('closed message profile missing schema or unissued phone is unavailable without preparing or issuing',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareMessages}=require('../packages/rp/phone/messages');await migrate(c);const store=new Store(c);
 const owner='account:7',characterId=(await store.create(owner,'seed','Анна','Зорина')).id,scope=Object.freeze({owner,characterId});
 const profile={...env,REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'1',REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:owner,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:characterId};const conf={...config,port:22205};
 const {options}=require('../packages/rp/phone/message-preview');assert.ok(options(profile,conf));for(const e of [{...profile,REGAL_PRIVATE_PHONE_MESSAGES_ENABLED:'0'},{...profile,REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER:'account:07'},{...profile,REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER:'01'},{...profile,REGAL_PHONE_PREVIEW_ENABLED:'0'},{...profile,REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/postgres'},{...profile,REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa'},{...profile,REGAL_GROUND_ENABLED:'1'}])assert.equal(options(e,conf),null);assert.equal(options(profile,config),null);assert.equal(options(profile,{...conf,announce:true}),null);
 const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};let now=1000;
 require('../packages/rp/phone/preview-session').install({events:{add:(n,f)=>events.set(n,f)},players:{exists:v=>v===p,at:i=>i===1?p:null}},{env:profile,config:conf,getStore:()=>store,getIdentity:()=>scope,now:()=>now});
 events.get(NS+'open')(p,'read1');const token=out[0][2];await events.get(NS+'read')(p,token,1,'messages');assert.equal(JSON.parse(out.at(-1)[3]).kind,'messagesError');assert.equal((await c.query("SELECT to_regclass('regal_phone_messages') AS table_name")).rows[0].table_name,null);
 await prepareMessages(c);now+=250;await events.get(NS+'read')(p,token,2,'messages');assert.equal(JSON.parse(out.at(-1)[3]).kind,'messagesError');assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_identities')).rows[0].n,0);
});

test('closed Contacts read denies unissued, does not prepare schema or mutate, suppresses stale SQL results',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();t.after(()=>db.close());let pause=false,entered,release,queries=0;
 const c={query:async(sql,...args)=>{queries++;const r=await db.query(sql,...args);if(pause&&sql.includes('LEFT JOIN regal_phone_contacts')){pause=false;await new Promise(r=>{release=r;entered();});}return r;},tx:f=>db.transaction(f)};
 const {Store,migrate}=require('../packages/rp/characters/store'),{prepareContacts,addContact}=require('../packages/rp/phone/contacts'),{issueIdentity}=require('../packages/rp/phone/identity');await migrate(c);const store=new Store(c),a=Object.freeze({owner:'account:7',characterId:(await store.create('account:7','a','Анна','Зорина')).id}),b={owner:'account:8',characterId:(await store.create('account:8','b','Борис','Денисов')).id};
 const flags={...env,REGAL_PRIVATE_PHONE_CONTACTS_ENABLED:'1',REGAL_PRIVATE_PHONE_CONTACTS_NATIVE_ACCEPTED:'1',REGAL_PRIVATE_PHONE_CONTACTS_TEST_OWNER:a.owner,REGAL_PRIVATE_PHONE_CONTACTS_TEST_CHARACTER:a.characterId};
 const events=new Map(),out=[],p={id:1,health:100,call:(n,args)=>out.push([n,...args])};let now=1000;const mp={events:{add:(n,f)=>events.set(n,f)},players:{exists:v=>v===p,at:i=>i===1?p:null}};
 require('../packages/rp/phone/preview-session').install(mp,{env:flags,config:{...config,port:22205},getStore:()=>store,getIdentity:()=>a,now:()=>now});
 events.get(NS+'open')(p,'read1');const token=out[0][2],frame=()=>JSON.parse(out.at(-1)[3]);assert.equal(out[0][3],'private-contacts-read-v1');
 const read=async(seq,kind,...extra)=>{now+=250;return events.get(NS+'read')(p,token,seq,kind,...extra);};
 const before=queries;await read(1,'contacts','phone:12345678-9abc-4def-8abc-000000000008');await read(1,'contactRemove',0);assert.equal(queries,before);assert.equal(out.length,1);
 await read(1,'contacts');assert.equal(frame().kind,'contactsError');assert.equal((await c.query("SELECT to_regclass('regal_phone_contacts') AS table_name")).rows[0].table_name,null);
 await prepareContacts(c);await read(2,'contacts');assert.equal(frame().kind,'contactsError');assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_identities')).rows[0].n,0);
 const key=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');await issueIdentity(c,{...a,phoneId:key(7)});await issueIdentity(c,{...b,phoneId:key(8)});
 await read(3,'contacts');assert.deepEqual(frame(),{kind:'contacts',seq:1,remainingMs:8000,readOnly:true,contacts:[]});await addContact(c,{...a,targetPhoneId:key(8),revision:'0'});
 await read(4,'contacts');assert.deepEqual(frame().contacts,['Борис Денисов']);assert.equal(frame().revision,undefined);assert.equal(JSON.stringify(frame()).includes(key(8)),false);
 pause=true;const wait=new Promise(r=>entered=r),pending=read(5,'contacts');const count=out.length;await wait;events.get('playerDeath')(p);events.get('playerSpawn')(p);release();await pending;assert.equal(out.length,count);const q=queries;await read(6,'contacts');assert.equal(queries,q);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_phone_contacts')).rows[0].n,1);
});
