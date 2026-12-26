'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {Store,migrate}=require('../packages/rp/characters/store');
const {issueIdentity}=require('../packages/rp/phone/identity');
const {prepareMessageReads}=require('../packages/rp/phone/message-read');
const {sendMessage,listHistory}=require('../packages/rp/phone/messages');
const {recordAcquisition,prepareOwnership}=require('../packages/rp/vehicles/ownership');
const {createNativePhoneHost}=require('../packages/rp/phone/native-host');
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);await prepareMessageReads(c);await prepareOwnership(c);
 const s=new Store(c),a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id},b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
 await issueIdentity(c,{...a,phoneId:id(1)});await issueIdentity(c,{...b,phoneId:id(2)});
 await recordAcquisition(c,{...a,acquisitionKey:'fixture:1',model:'blista'});await sendMessage(c,{...b,recipientPhoneId:id(1),operationKey:'message:12345678-9abc-4def-8abc-000000000001',text:'Привет'});
 let now=100,queryHook=null;const p={id:1,health:100,identity:a,focus:{}},handlers=new Map(),events={add:(n,f)=>handlers.set(n,f),remove:n=>handlers.delete(n)},mp={players:{at:n=>n===1?p:null,exists:x=>x===p},events};
 const config={db:{tx:c.tx,query:async(...args)=>{const out=await c.query(...args);if(queryHook)await queryHook(args);return out;}},nativeReadAccepted:true,getIdentity:x=>x.identity,getFocusLease:x=>x.focus,canUsePhone:()=>true,hasPresented:()=>false,now:()=>now};
 const host=createNativePhoneHost(mp,config);t.after(()=>host.dispose());
 let ready=true,failEvent=null;const frames=[],retired=[];
 const endpointFactory=()=>({call(event,...args){if(failEvent===event)throw Error('CEF unavailable');frames.push({endpoint:this,event,args});}});
 let currentEndpoint=endpointFactory();
 const transport=require('../packages/rp/phone/ui-transport').createPhoneUiTransport({transportAccepted:true,
   getEndpoint:(player,lease)=>player===p&&lease===p.focus?currentEndpoint:null,isReady:(player,lease,endpoint)=>ready&&player===p&&lease===p.focus&&endpoint===currentEndpoint,
   retireEndpoint:(player,lease,endpoint)=>{assert.equal(player,p);retired.push({lease,endpoint});}});
 const build=(extra={})=>require('../packages/rp/phone/ui-binding').createPhoneUiBinding({host,player:p,focusLease:p.focus,endpoint:currentEndpoint,transport,uiAccepted:true,now:()=>now,...extra});
 const latest=()=>{const f=frames.filter(x=>x.event==='regal:phoneUI:state').at(-1);return {endpoint:f.endpoint,g:f.args[0],...JSON.parse(f.args[1])};};
 return {c,a,b,p,host,config,mp,handlers,frames,retired,transport,build,latest,tick:n=>now+=n,endpoint:()=>currentEndpoint,replace:()=>{p.focus={};currentEndpoint=endpointFactory();},ready:v=>ready=v,fail:event=>failEvent=event,hook:f=>queryHook=f};
}
test('trusted private binding sends exact approved CEF frames, accepts only scoped sequence/endpoint actions and actual own data',async t=>{
 const f=await fixture(t);assert.throws(()=>f.build({uiAccepted:false}));const ui=f.build();assert.equal(await ui.open(),true);
 let s=f.latest();assert.equal(s.kind,'lock');assert.equal(f.frames[0].event,'regal:phoneUI:bind');assert.equal(f.frames[0].args[0],s.g);
 const act=(name,...args)=>{const curr=f.latest();return ui.command(curr.endpoint,curr.g,curr.seq,name,...args);};
 assert.equal(await ui.command({},s.g,s.seq,'unlock'),false);assert.equal(await ui.command(s.endpoint,s.g,s.seq+1,'unlock'),false);assert.equal(await ui.command(s.endpoint,s.g,s.seq,'unlock','extra'),false);
 assert.equal(await act('unlock'),true);assert.equal(await act('garage'),true);assert.deepEqual(f.latest().vehicles,[{model:'blista',label:'Blista',registryState:'unknown'}]);
 assert.equal(await act('inspect','1'),false);assert.equal(await act('inspect',0),true);assert.equal(f.latest().kind,'detail');
 assert.equal(await act('requestCurrentGarageRoute'),false);assert.equal(await act('home'),true);assert.equal(await act('messages'),true);assert.equal(f.latest().threads[0].text,'Привет');
 assert.equal(await act('thread',0),true);assert.equal(await act('acknowledgeDialogue'),false);assert.equal(await act('sendMessage','Точный текст'),true);assert.equal((await listHistory(f.c,f.b,id(1))).messages[0].text,'Точный текст');
 assert.equal(await act('close'),true);assert.equal(f.retired.length,1);assert.equal(f.retired[0].endpoint,s.endpoint);assert.deepEqual(f.frames.at(-1),{endpoint:s.endpoint,event:'regal:phoneUI:hide',args:[s.g]});assert.equal(ui.pulse(),false);
});
test('native focus revocation immediately retires exact endpoint during SQL and cannot affect replacement',async t=>{
 const f=await fixture(t),old=f.build();await old.open();let s=f.latest();await old.command(s.endpoint,s.g,s.seq,'unlock');s=f.latest();
 let release,entered;const gate=new Promise(r=>release=r),start=new Promise(r=>entered=r);f.hook(async args=>{if(args[0].includes('JOIN regal_owned_vehicles')){entered();await gate;}});
 const pending=old.command(s.endpoint,s.g,s.seq,'garage');await start;const oldLease=f.p.focus,oldEndpoint=f.endpoint();
 assert.equal(f.host.invalidateFocus(f.p,oldLease),true);assert.equal(f.retired.length,1);assert.equal(f.retired[0].endpoint,oldEndpoint);
 f.replace();release();assert.equal(await pending,false);f.hook(null);f.tick(1000);
 const fresh=f.build();assert.equal(await fresh.open(),true);const next=f.latest();assert.equal(next.kind,'lock');assert.notEqual(next.g,s.g);
 assert.equal(f.host.invalidateFocus(f.p,oldLease),false);assert.equal(old.close(oldEndpoint),false);assert.equal(fresh.pulse(),true);
 assert.equal(await fresh.command(oldEndpoint,next.g,next.seq,'unlock'),false);assert.equal(await fresh.command(next.endpoint,next.g,next.seq,'unlock'),true);
});

test('actual endpoint adapter readiness, duplicate bind and failed local frame retire exactly once',async t=>{
 const f=await fixture(t),ui=f.build();f.ready(false);assert.equal(await ui.open(),false);assert.equal(f.frames.length,0);assert.equal(f.retired.length,0);
 f.ready(true);assert.equal(await ui.open(),true);const state=f.latest();assert.equal(await f.build().open(),false);assert.deepEqual(await f.host.open(f.p),{code:'busy'});
 f.fail('regal:phoneUI:state');assert.equal(await ui.command(state.endpoint,state.g,state.seq,'unlock'),false);assert.equal(f.retired.length,1);assert.deepEqual(f.frames.at(-1),{endpoint:state.endpoint,event:'regal:phoneUI:hide',args:[state.g]});
 assert.equal(ui.pulse(),false);assert.equal(ui.close(state.endpoint),false);assert.equal(f.retired.length,1);
 assert.deepEqual(await f.host.open(f.p),{code:'denied'});
});

test('native invalidation during initial pending open retires unbound exact CEF before any frame',async t=>{
 const f=await fixture(t),ui=f.build();let release,entered;
 const gate=new Promise(r=>release=r),start=new Promise(r=>entered=r);
 f.hook(async args=>{if(args[0].includes('LEFT JOIN regal_phone_identities')){entered();await gate;}});
 const opening=ui.open();await start;const old=f.endpoint(),lease=f.p.focus;
 f.handlers.get('playerDeath')(f.p);assert.equal(f.retired.length,1);assert.equal(f.retired[0].endpoint,old);assert.equal(f.frames.length,0);
 release();assert.equal(await opening,false);assert.equal(f.frames.length,0);assert.equal(f.retired.length,1);assert.equal(f.host.invalidateFocus(f.p,lease),false);
 f.hook(null);f.handlers.get('playerSpawn')(f.p);f.replace();f.tick(1000);const fresh=f.build();assert.equal(await fresh.open(),true);assert.equal(f.latest().kind,'lock');
});
test('host disposal retires exact live endpoint, old focus lease cannot reopen under replacement host',async t=>{
 const f=await fixture(t),ui=f.build();await ui.open();const old=f.latest();f.host.dispose();
 assert.equal(f.retired.length,1);assert.deepEqual(f.frames.at(-1),{endpoint:old.endpoint,event:'regal:phoneUI:hide',args:[old.g]});assert.equal(ui.pulse(),false);
 const replacement=createNativePhoneHost(f.mp,f.config);t.after(()=>replacement.dispose());assert.deepEqual(await replacement.open(f.p),{code:'denied'});
 assert.equal(ui.close(old.endpoint),false);f.replace();f.tick(1000);
 const fresh=f.build({host:replacement});assert.equal(await fresh.open(),true);assert.equal(f.latest().kind,'lock');
});
test('invalid action flood never reaches presenter; accepted ingress over budget retires exact endpoint',async t=>{
 const f=await fixture(t),ui=f.build();await ui.open();const s=f.latest();
 for(let n=0;n<20;n++)assert.equal(await ui.command(s.endpoint,s.g,s.seq,'sendMessage','Ж'.repeat(1025)),false);
 assert.equal(f.frames.length,2);
 let curr=f.latest();assert.equal(await ui.command(curr.endpoint,curr.g,curr.seq,'unlock'),true);
 for(let n=0;n<15;n++){curr=f.latest();await ui.command(curr.endpoint,curr.g,curr.seq,'home');}
 curr=f.latest();assert.equal(await ui.command(curr.endpoint,curr.g,curr.seq,'home'),false);assert.equal(f.retired.length,1);assert.equal(ui.pulse(),false);
});
