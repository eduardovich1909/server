'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {install,NS}=require('../packages/rp/economy/fleeca-npc-bridge');
const nonce=n=>n.toString(16).padStart(32,'0'),A=nonce(1),B=nonce(2),C=nonce(3);
function fixture(query){
 let now=1000,time={hour:10,minute:0},identity=Object.freeze({owner:'alice',characterId:'1'}),npc={id:2,position:{x:0,y:0,z:0},dimension:0};
 const p={id:1,position:{x:0,y:0,z:0},dimension:0,health:100,vehicle:null},messages=[],focus=new Map(),handlers=new Map(),players=new Map([[1,p]]);
 p.call=(name,args)=>messages.push([name,...args]);
 const pool=map=>({at:id=>map.get(id),exists:x=>map.get(x.id)===x}),peds=new Map([[2,npc]]);
 const mp={players:pool(players),peds:pool(peds),events:{add:(n,f)=>handlers.set(n,[...(handlers.get(n)||[]),f]),remove:(n,f)=>handlers.set(n,(handlers.get(n)||[]).filter(x=>x!==f))}};
 let reads=0;
 const bridge=install(mp,{env:{REGAL_FLEECA_READ_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},
 config:{bind:'127.0.0.1',announce:false,port:22005},locations:[{id:'branch',kind:'branch',point:{x:0,y:0,z:0,dimension:0},radius:2},{id:'atm',kind:'atm',point:{x:10,y:0,z:0,dimension:0},radius:2}],
 db:{query:async(sql)=>{reads++;if(query)return query(sql);if(sql.startsWith('SELECT version'))return {rows:[]};return {rows:[{accountNumber:null}]};}},
 nativeReadAccepted:true,uiAccepted:true,getSelectedIdentity:()=>identity,getBranchNpc:()=>npc,readGameTime:()=>time,
 acquireFocus:x=>{if(focus.has(x))return null;const l={};focus.set(x,l);return l;},getFocusLease:x=>focus.get(x),releaseFocus:(x,l)=>{if(focus.get(x)===l)focus.delete(x);},now:()=>now});
 return {bridge,p,messages,focus,advance:()=>now+=2000,reads:()=>reads,time:v=>time=v,identity:v=>identity=v,npc:v=>npc=v,
 fire:async(n,...args)=>{let result;for(const fn of handlers.get(NS+n)||[])result=await fn(p,...args);return result;}};
}
test('nonce admission is exact and no authority from client; refusal or pre-cancel cannot later reopen',async t=>{
 const f=fixture();t.after(()=>f.bridge.dispose());
 assert.equal(await f.fire('interact',A,'branch'),false);assert.equal(f.messages.length,0);
 f.p.position.x=10;assert.equal(await f.fire('interact',A),false);assert.deepEqual(f.messages.at(-1),[NS+'refused',A]);
 f.p.position.x=0;f.advance();assert.equal(await f.fire('interact',A),false);assert.equal(f.focus.size,0);
 assert.equal(await f.fire('cancel',B,null),true);assert.equal(await f.fire('interact',B),false);
 assert.equal(await f.fire('interact',C),true);const [event,n,g]=f.messages.at(-1);assert.equal(event,NS+'admitted');assert.equal(n,C);
 assert.match(g,/^[a-f0-9]{32}$/);assert.equal(f.reads(),0);
 assert.equal(await f.fire('ready',A,g),false);assert.equal(await f.fire('ready',C,g),true);
 const state=f.messages.at(-1);assert.deepEqual(state.slice(0,3),[NS+'state',C,g]);assert.equal(JSON.parse(state[3]).payable,false);
});
test('late A cancel/ready/request cannot open or release B; exact current nonce and generation only',async t=>{
 const f=fixture();t.after(()=>f.bridge.dispose());
 assert.equal(await f.fire('interact',A),true);const ga=f.messages.at(-1)[2];
 assert.equal(await f.fire('cancel',A,null),true);assert.equal(f.focus.size,0);
 f.advance();assert.equal(await f.fire('interact',B),true);const gb=f.messages.at(-1)[2],focus=f.focus.get(f.p);
 assert.notEqual(ga,gb);
 assert.equal(await f.fire('cancel',A,ga),false);assert.equal(await f.fire('cancel',B,ga),false);
 assert.equal(await f.fire('ready',A,ga),false);assert.equal(await f.fire('interact',A),false);
 assert.equal(f.focus.get(f.p),focus);assert.equal(await f.fire('ready',B,gb),true);
 assert.equal(await f.fire('command',B,gb,'pay',1),false);assert.equal(await f.fire('command',A,ga,'close',1),false);
 assert.equal(f.focus.get(f.p),focus);assert.equal(await f.fire('command',B,gb,'close',1),true);
 assert.deepEqual(f.messages.at(-1),[NS+'invalidate',B,gb]);assert.equal(f.focus.size,0);
 f.advance();assert.equal(await f.fire('interact',A),false);assert.equal(await f.fire('interact',B),false);
});
test('native identity, NPC and clock revoke exact admission, stale requests never touch focus',async t=>{
 const f=fixture();t.after(()=>f.bridge.dispose());assert.equal(await f.fire('interact',A),true);const g=f.messages.at(-1)[2];
 f.time({hour:13,minute:0});f.bridge.pulse();assert.deepEqual(f.messages.at(-1),[NS+'invalidate',A,g]);
 assert.equal(await f.fire('ready',A,g),false);assert.equal(f.reads(),0);
 f.time({hour:10,minute:0});f.advance();assert.equal(await f.fire('interact',B),true);const gb=f.messages.at(-1)[2];
 f.identity(Object.freeze({owner:'alice',characterId:'1'}));f.bridge.pulse();assert.deepEqual(f.messages.at(-1),[NS+'invalidate',B,gb]);
 f.npc(null);f.advance();assert.equal(await f.fire('interact',C),false);assert.equal(f.focus.size,0);
});
test('late in-flight A read cannot publish state to B; duplicate active nonce and foreign focus are never released',async t=>{
 let release;const f=fixture(sql=>new Promise(resolve=>{release=()=>resolve({rows:[]});}));t.after(()=>f.bridge.dispose());
 assert.equal(await f.fire('interact',A),true);const ga=f.messages.at(-1)[2],initial=f.messages.length;
 assert.equal(await f.fire('interact',A),false);assert.equal(f.messages.length,initial);
 const pending=f.fire('ready',A,ga);assert.equal(typeof release,'function');
 assert.equal(await f.fire('cancel',A,ga),true);f.advance();
 assert.equal(await f.fire('interact',B),true);const gb=f.messages.at(-1)[2],bFocus=f.focus.get(f.p);
 release();assert.equal(await pending,false);
 assert.deepEqual(f.messages.at(-1),[NS+'admitted',B,gb]);assert.equal(f.focus.get(f.p),bFocus);
 const foreign={};f.focus.set(f.p,foreign);f.bridge.pulse();
 assert.deepEqual(f.messages.at(-1),[NS+'invalidate',B,gb]);assert.equal(f.focus.get(f.p),foreign);
});

test('expired first admission rejects ready even without a periodic pulse',async t=>{
 const f=fixture();t.after(()=>f.bridge.dispose());assert.equal(await f.fire('interact',A),true);const g=f.messages.at(-1)[2];
 for(let i=0;i<8;i++)f.advance();
 assert.equal(await f.fire('ready',A,g),false);assert.equal(f.reads(),0);
 assert.equal(f.messages.some(x=>x[0]===NS+'state'),false);assert.equal(f.focus.size,0);
});
test('first durable read crossing admission deadline cannot publish expired state',async t=>{
 let release,count=0;const f=fixture(sql=>++count===1?new Promise(r=>{release=r;}):Promise.resolve({rows:[{accountNumber:null}]}));t.after(()=>f.bridge.dispose());
 assert.equal(await f.fire('interact',A),true);const g=f.messages.at(-1)[2];
 const pending=f.fire('ready',A,g);assert.equal(typeof release,'function');
 for(let i=0;i<8;i++)f.advance();release({rows:[]});
 assert.equal(await pending,false);assert.equal(f.messages.some(x=>x[0]===NS+'state'),false);assert.equal(f.focus.size,0);
});
