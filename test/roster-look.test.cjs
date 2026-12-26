'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRosterLook,readSavedLook}=require('../packages/rp/characters/roster-look');
const cards=[{id:'12',slot:1,firstName:'Анна',lastName:'Зорина'},{id:'13',slot:2,firstName:'Ирина',lastName:'Соколова'}];
const saved={rev:4,face:'01',hair:'02',tone:'03',kit:'02',advanced:null};
function fixture(){
 const p={},out=[],calls=[];let scope={owner:'account:7',characters:cards.map(x=>({...x})),blocked:null,selected:null,busy:false},now=1000;
 let read=async()=>({rows:[{...saved}]}),scopeHook=()=>{},timeHook=()=>{};
 const c={query:async(sql,args)=>{calls.push([sql,args]);assert.match(sql,/^SELECT /);assert.doesNotMatch(sql,/INSERT|UPDATE|ALTER|CREATE|DELETE/);return read();},tx:()=>assert.fail('no migration or writes')};
 const controller=createRosterLook({synchronousRevocation:true,getScope:q=>{scopeHook();return q===p?scope:null;},now:()=>{timeHook();return now;}});
 let roster;
 function publish(send=true){const ok=controller.publish(p,scope,c,frame=>{roster=frame;return send;});return ok;}
 function choose(characterId='12',requestId='choice'){return controller.choose(p,{rosterKey:roster.rosterKey,characterId,requestId},frame=>out.push(frame));}
 return {p,c,controller,calls,out,publish,choose,get roster(){return roster;},get scope(){return scope;},replace:v=>scope=v,read:v=>read=v,advance:n=>now+=n,onScope:f=>scopeHook=f,onTime:f=>timeHook=f};
}
test('positive owner-scoped saved row only, no writes or persistent-selection change',async()=>{
 const f=fixture();assert.equal(f.publish(),true);
 assert.deepEqual(f.roster.characters,cards);
 assert.equal(await f.choose(),true);assert.deepEqual(f.calls[0][1],['12','account:7']);
 assert.deepEqual(f.out,[{status:'ready',requestId:'choice',characterId:'12',rev:4,look:{face:'01',hair:'02',tone:'03',kit:'02'}}]);
 assert.equal(f.scope.selected,null);assert.equal(f.scope.draft,undefined);
 assert.equal(JSON.stringify(f.out).includes('account:7'),false);
});
test('missing, invalid, unknown legacy revision and SQL failure are unavailable, never default look',async()=>{
 for(const row of [[],[{...saved,rev:0}],[{...saved,rev:'4'}],[{...saved,advanced:false}],[{...saved,kit:'fake'}],[{...saved,owner:'private'}],[saved,saved]]){
  const f=fixture();f.publish();f.read(async()=>({rows:row}));await f.choose();assert.deepEqual(f.out,[{status:'unavailable',requestId:'choice',characterId:'12'}]);
 }
 const f=fixture();f.publish();f.read(async()=>{throw Error('private DB details');});await f.choose();assert.deepEqual(f.out,[{status:'unavailable',requestId:'choice',characterId:'12'}]);
});
test('unpublished, failed send, foreign card, extra intent and stale roster do not query',async()=>{
 const f=fixture();assert.equal(f.publish(false),false);assert.equal(await f.choose(),false);assert.equal(f.publish(),true);
 const old=f.roster.rosterKey;assert.equal(await f.choose('99'),false);
 assert.equal(await f.controller.choose(f.p,{rosterKey:old,characterId:'12',requestId:'x',hover:true},()=>assert.fail()),false);
 f.publish();assert.equal(await f.controller.choose(f.p,{rosterKey:old,characterId:'12',requestId:'x'},()=>assert.fail()),false);assert.equal(f.calls.length,0);
});
test('await revocation, replaced scope/list, changed owner, draft, selected and deadline suppress old response',async()=>{
 for(const revoke of [f=>f.controller.close(f.p),f=>f.replace({...f.scope}),f=>{f.scope.characters=f.scope.characters.slice();},f=>{f.scope.owner='account:8';},f=>{f.scope.selected='12';},f=>{f.scope.draft={};},f=>{f.scope.busy=true;},f=>f.advance(8001)]){
  const f=fixture();f.publish();let release;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();assert.equal(typeof release,'function');revoke(f);release({rows:[saved]});assert.equal(await waiting,false);assert.deepEqual(f.out,[]);
 }
});
test('new explicit card while pending invalidates old reply, bounded to one query and later exact retry',async()=>{
 const f=fixture();f.publish();let release;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 assert.equal(await f.choose('13','new'),true);assert.deepEqual(f.out,[{status:'unavailable',requestId:'new',characterId:'13'}]);assert.equal(f.calls.length,1);
 release({rows:[saved]});assert.equal(await waiting,false);
 f.advance(1000);f.read(async()=>({rows:[saved]}));assert.equal(await f.choose('13','retry'),true);assert.deepEqual(f.calls.at(-1)[1],['13','account:7']);
});
test('read primitive refuses invalid scope before query',async()=>{
 assert.equal(await readSavedLook({query:()=>assert.fail()},'account:7','01'),null);
});
test('observed scope loss and exhausted roster correlation cannot revive an old token',async()=>{
 const f=fixture();f.publish();const previous=f.scope;f.replace({...previous});
 assert.equal(await f.choose(),false);f.replace(previous);assert.equal(await f.choose(),false);assert.equal(f.calls.length,0);
 const g=fixture();g.publish();
 for(let i=0;i<64;i++)assert.equal(await g.choose('12','c'+i),true);
 assert.equal(await g.choose('13','overflow'),false);
 assert.equal(await g.choose('13','again'),false);
});
test('global in-flight limit and replaced publication never release old pending authority early',async()=>{
 const scopes=new Map(),frames=new Map(),actors=Array.from({length:5},()=>({})),releases=[];let queries=0;
 const ctl=createRosterLook({synchronousRevocation:true,getScope:p=>scopes.get(p),now:()=>1000});
 const c={query:()=>{queries++;return new Promise(r=>releases.push(r));}};
 for(const p of actors){const s={owner:'account:7',characters:cards.map(x=>({...x})),blocked:null,selected:null,busy:false};scopes.set(p,s);assert.equal(ctl.publish(p,s,c,f=>{frames.set(p,f);return true;}),true);}
 const choose=(p,key,deliver)=>ctl.choose(p,{rosterKey:frames.get(p).rosterKey,characterId:'12',requestId:key},deliver);
 const pending=actors.slice(0,4).map(p=>choose(p,'wait',()=>assert.fail('revoked')));
 ctl.close(actors[0]);assert.equal(ctl.publish(actors[0],scopes.get(actors[0]),c,f=>{frames.set(actors[0],f);return true;}),true);
 const unavailable=[];assert.equal(await choose(actors[0],'replacement',x=>unavailable.push(x)),true);
 assert.equal(await choose(actors[4],'capacity',x=>unavailable.push(x)),true);
 assert.equal(queries,4);assert.equal(unavailable.every(x=>x.status==='unavailable'),true);
 for(const p of actors)ctl.close(p);
 for(const release of releases)release({rows:[saved]});
 assert.deepEqual(await Promise.all(pending),[false,false,false,false]);
});

test('deadline is sampled after final trusted scope callback before any old delivery',async()=>{
 const f=fixture();f.publish();let release;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 f.onScope(()=>{f.onScope(()=>{});f.advance(8001);});release({rows:[saved]});
 assert.equal(await waiting,false);assert.deepEqual(f.out,[]);
});
test('reentrant final scope callback choosing a new card retires the old selection before delivery',async()=>{
 const f=fixture();f.publish();let release,newer;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 f.onScope(()=>{f.onScope(()=>{});newer=f.choose('13','new');});release({rows:[saved]});
 assert.equal(await waiting,false);assert.equal(await newer,true);
 assert.deepEqual(f.out,[{status:'unavailable',requestId:'new',characterId:'13'}]);
 assert.equal(f.calls.length,1);
});
test('clock callback reentry at final delivery and scope callback reentry at initial choice never overwrite newer authority',async()=>{
 const f=fixture();f.publish();let release,newer;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 f.onTime(()=>{f.onTime(()=>{});newer=f.choose('13','clock-new');});release({rows:[saved]});
 assert.equal(await waiting,false);assert.equal(await newer,true);
 assert.deepEqual(f.out,[{status:'unavailable',requestId:'clock-new',characterId:'13'}]);
 const g=fixture();g.publish();let latest;
 g.onScope(()=>{g.onScope(()=>{});latest=g.choose('13','scope-new');});
 assert.equal(await g.choose('12','old'),false);assert.equal(await latest,true);
 assert.deepEqual(g.calls.map(x=>x[1]),[['13','account:7']]);
 assert.equal(g.out[0].characterId,'13');
});
test('scope object replaced during final clock callback cannot disclose old look',async()=>{
 const f=fixture();f.publish();let release;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 f.onTime(()=>{f.onTime(()=>{});f.replace({...f.scope});});release({rows:[saved]});
 assert.equal(await waiting,false);assert.deepEqual(f.out,[]);
});
test('host must explicitly attest synchronous lifecycle revocation before enabling controller',()=>{
 assert.throws(()=>createRosterLook({getScope:()=>null}),/Invalid roster look host/);
 assert.throws(()=>createRosterLook({getScope:()=>null,synchronousRevocation:false}),/Invalid roster look host/);
});
test('last scope reconfirmation synchronously revokes even an ABA before returning, no old result',async()=>{
 const f=fixture();f.publish();let release;f.read(()=>new Promise(r=>release=r));const waiting=f.choose();
 let observations=0;
 f.onScope(()=>{if(++observations===2){
  const old=f.scope;f.controller.close(f.p);f.replace({...old});f.replace(old);
 }});
 release({rows:[saved]});assert.equal(await waiting,false);assert.deepEqual(f.out,[]);
 assert.equal(observations,2);
});
