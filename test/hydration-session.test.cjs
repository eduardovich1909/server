'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {tracker}=require('../packages/rp/inventory/hydration-session');
const {install}=require('../packages/rp/inventory');

test('only online living characters decay; a delayed older read cannot overwrite a drink',async()=>{
  const player={health:100}, ctx={owner:'owner',characterId:'1'}, values=[];
  let now=0, ticks=0, release;
  const service={
    readThirst:()=>new Promise(resolve=>{release=resolve;}),
    async advanceThirst(owner,id,active){
      assert.deepEqual([owner,id,Boolean(active())],['owner','1',true]);
      ticks++;
      return {thirst:74,revision:'6'};
    }
  };
  const s=tracker(service,()=>ctx,player,ctx.owner,ctx.characterId,()=>now,()=>values.push(s.value));
  const pending=s.pulse();
  s.observe('1',{thirst:75,revision:'5'});
  release({thirst:50,revision:'4'});
  await pending;
  now=59999;await s.pulse();assert.equal(ticks,0);
  now=60000;await s.pulse();assert.equal(ticks,1);
  now=800000;player.health=0;await s.pulse();assert.equal(ticks,1);
  player.health=100;
  s.close();now+=60000;await s.pulse();
  assert.equal(ticks,1);
  assert.deepEqual(values,[75,74]);
});

test('inventory read-only, move-only and drink-only remain separate server capabilities',async()=>{
  const installMode=(allowMove,allowDrink)=>{
    const events={}, calls=[], ops=[];
    let now=0, ctx={owner:'owner',characterId:'1'};
    const p={id:1,health:100,call(event,payload){calls.push([event,payload[0]&&JSON.parse(payload[0])]);}};
    const ns='regal:inventory:';
    install({players:{at:id=>id===p.id?p:null,exists:x=>x===p},events:{add:(k,f)=>events[k]=f,addCommand(){}}},{
      getContext:()=>ctx,getIdentity:()=>ctx, allowMove, allowDrink, now:()=>now,
      getInventory:async()=>({
        list:async()=>[],
        snapshot:async()=>({version:'4',thirst:92,thirstRevision:'5',items:[{slot:1,item:'water',label:'Вода',quantity:1}]}),
        drink:async(owner,id,key,version,slot,active)=>{
          assert.equal(Boolean(active()),true);
          ops.push([owner,id,key,version,slot]);
          return {code:'drank'};
        }
      })
    });
    const dispatch=(name,...args)=>events[ns+name]?.(p,...args);
    dispatch('requestOpen');
    return {p,events,calls,ops,dispatch,tick(){now+=500;},sibling(){ctx={owner:'owner',characterId:'2'};}};
  };
  assert.equal(installMode(false,false).events['regal:inventory:drink'],undefined);
  assert.equal(installMode(true,false).events['regal:inventory:drink'],undefined);
  const a=installMode(false,true);await a.dispatch('read','read1');
  const latest=()=>a.calls.at(-1)[1];
  assert.equal(latest().canMove,undefined);
  assert.equal(latest().canDrink,true);
  assert.equal(latest().thirst,92);
  assert.equal(latest().thirstRevision,undefined);
  assert.equal(a.events['regal:inventory:move'],undefined);
  await a.dispatch('drink','drink1','4',1,5);
  assert.deepEqual(a.ops,[]);
  a.p.health=0;await a.dispatch('drink','drink1','4',1);assert.equal(latest().outcome,'unavailable');
  a.tick();a.p.health=100;await a.dispatch('drink','drink2','4',1);
  assert.deepEqual(a.ops,[['owner','1','drink2','4',1]]);
  assert.equal(latest().outcome,'drank');
  a.tick();a.sibling();await a.dispatch('drink','drink3','4',1);
  assert.equal(a.ops.length,1);
});

test('ambiguous database debit is not retried until the next complete minute',async()=>{
  let t=0, debits=0;
  const p={health:99}, ctx={owner:'owner',characterId:'1'};
  const s=tracker({
    readThirst:async()=>({thirst:100,revision:'0'}),
    async advanceThirst(){debits++;throw Error('ack lost');}
  },()=>ctx,p,ctx.owner,ctx.characterId,()=>t);
  await s.pulse();t=60000;await s.pulse();
  t=70000;await s.pulse();assert.equal(debits,1);
  t=119999;await s.pulse();assert.equal(debits,1);
  t=120000;await s.pulse();assert.equal(debits,2);
});

test('hydration scope retires on native id rekey or same-terms identity replacement',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  for(const change of ['id','identity','pool']){
    const p={id:1,health:100};let selected={owner:'owner',characterId:'1'},pooled=p;
    const mp={players:{at:id=>id===p.id?pooled:null,exists:x=>x===pooled}};
    const original=selected;
    const scope=selectedScope(mp,p,1,()=>selected,'owner','1');
    let now=0,ticks=0;
    const trackerState=tracker({readThirst:async()=>({thirst:100,revision:'0'}),advanceThirst:async()=>{ticks++;return {thirst:99,revision:'1'};}},()=>selected,p,'owner','1',()=>now,()=>{},scope);
    await trackerState.pulse();assert.equal(trackerState.value,100);
    if(change==='id')p.id=9;
    else if(change==='identity')selected={...selected};
    else pooled={...p};
    now=60000;await trackerState.pulse();
    assert.equal(ticks,0);
    p.id=1;selected=original;pooled=p;
    now+=60000;await trackerState.pulse();
    assert.equal(ticks,0);
  }
});

test('death or spawn interrupts an already pending drain even after health recovers',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,checks=[],release;
  const state=tracker({readThirst:async()=>({thirst:100,revision:'0'}),
    async advanceThirst(_owner,_id,current){
      checks.push(current());
      await new Promise(resolve=>{release=resolve;});
      checks.push(current());return null;
    }
  },()=>ctx,p,ctx.owner,ctx.characterId,()=>now);
  await state.pulse();now=60000;
  const pending=state.pulse();p.health=0;state.interrupt();p.health=100;state.interrupt();
  release();await pending;assert.deepEqual(checks,[true,false]);assert.equal(state.value,100);
  now=119999;await state.pulse();assert.deepEqual(checks,[true,false]);
});

test('water action latches lost native scope through awaited service operation',async()=>{
  for(const change of ['id','identity','death']){
    const events={},calls=[];let selected={owner:'owner',characterId:'1'},release,checked;
    const p={id:1,health:100,call(event,args){calls.push([event,args]);}};
    install({players:{at:id=>id===p.id?p:null,exists:x=>x===p},events:{add:(k,f)=>events[k]=f}},{
      getContext:()=>selected,getIdentity:()=>selected,allowDrink:true,
      getInventory:async()=>({
        snapshot:async()=>({version:'1',thirst:99,thirstRevision:'1',items:[]}),
        drink:async(_owner,_id,_key,_version,_slot,active)=>{
          assert.equal(active(),true);
          await new Promise(resolve=>{release=resolve;});
          checked=active();return {code:'unavailable'};
        }
      })
    });
    const original=selected;
    events['regal:inventory:requestOpen'](p);
    const pending=events['regal:inventory:drink'](p,'drink','1',1);
    await Promise.resolve();
    assert.equal(typeof release,'function');
    if(change==='id')p.id=9;
    else if(change==='identity')selected={...selected};
    else {events.playerDeath(p);events.playerSpawn(p);}
    release();await pending;
    assert.equal(checked,false);
    p.id=1;selected=original;
  }
});

for(const [transient,lateSpawn] of [[false,false],[true,false],[false,true],[true,true]])test('server boot binds hydration to actual selected scope after spawn and retires recycled actor'+(transient?' with initial unknown pool':'')+(lateSpawn?' with late playerSpawn event':''),async()=>{
  const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
  const source=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
  const events=new Map(),frames=[];
  const p={id:1,health:100,spawn(){},outputChatBox(){},call(event,args){if(event==='regal:hud:identity')frames.push(JSON.parse(args[0]));}};
  let selected=null,now=0,tick,reads=0,writes=0,poolReady=!transient;
  const mp={players:{length:1,at:id=>poolReady&&id===p.id?p:null,exists:x=>poolReady&&x===p},events:{add:(event,fn)=>{const list=events.get(event)||[];list.push(fn);events.set(event,list);},addCommand(){}},joaat:()=>1,Vector3:class{}};
  const modules={
    './characters/spawns':require('../packages/rp/characters/spawns'),
    './characters/session':{install(_mp,_store,spawn){return {ready(player){spawn(player,{id:'1',firstName:'Test',lastName:'Actor'},{owner:'owner'});selected=Object.freeze({owner:'owner',characterId:'1'});},selectedContext:()=>selected,selectedIdentity:()=>selected};}},
    './accounts/store':{loader:()=>({})},
    './accounts/session':{installAuth:(_mp,_accounts,ready)=>({ready,owner:()=> 'owner'})},
    './inventory':{install:()=>({readThirst:async()=>{reads++;return {thirst:90,revision:'1'};},advanceThirst:async(_o,_id,guard)=>{assert.equal(guard(),true);writes++;return {thirst:89,revision:'2'};}})},
    './inventory/hydration-session':require('../packages/rp/inventory/hydration-session')
  };
  vm.runInNewContext(source,{mp,console,process:{env:{REGAL_TEST_DATABASE_URL:'stub',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_THIRST_ENABLED:'1'}},require:key=>{assert.ok(modules[key],key);return modules[key];},Date:{now:()=>now},setInterval:f=>(tick=f,1),clearInterval(){}});
  events.get('playerReady').forEach(fn=>fn(p));
  // Native spawn notification may arrive after showIdentity and selection.
  if(lateSpawn)events.get('playerSpawn').forEach(fn=>fn(p));
  tick();await Promise.resolve();await Promise.resolve();
  if(transient){assert.equal(reads,0);assert.equal(frames.at(-1).thirst,undefined);poolReady=true;now=500;tick();await Promise.resolve();await Promise.resolve();}
  assert.equal(reads,1);assert.equal(frames.at(-1).thirst,90);assert.equal(writes,0);
  now+=59999;tick();await Promise.resolve();await Promise.resolve();assert.equal(writes,0);
  now+=1;tick();await Promise.resolve();await Promise.resolve();assert.equal(writes,1);
  p.id=9;now=120000;tick();await Promise.resolve();assert.equal(writes,1);
  p.id=1;now=180000;tick();await Promise.resolve();assert.equal(writes,1);
});

for(const loss of ['null','other'])test('observed '+loss+' selected context irreversibly retires the bound hydration minute',async()=>{
    const {selectedScope}=require('../packages/rp/inventory/hydration-session');
    const p={id:1,health:100},original=Object.freeze({owner:'owner',characterId:'1'});
    let ctx=original,now=0,ticks=0;
    const scope=selectedScope({players:{at:id=>id===1?p:null,exists:x=>x===p}},p,1,()=>ctx,'owner','1');
    const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),advanceThirst:async()=>{ticks++;return {thirst:89,revision:'2'};}},()=>ctx,p,'owner','1',()=>now,()=>{},scope);
    await state.pulse();assert.equal(state.value,90);
    now=60000;ctx=loss==='null'?null:{owner:'other',characterId:'1'};
    await state.pulse();assert.equal(state.value,undefined);ctx=original;
    now=60001;await state.pulse();
    assert.equal(ticks,0);
    now=180000;await state.pulse();assert.equal(ticks,0);
});

test('initial unbound boot tracker tolerates absent selection, then starts a full minute only after valid bind',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  const p={id:1,health:100};let ctx=null,now=0,ticks=0,reads=0;
  const scope=selectedScope({players:{at:id=>id===1?p:null,exists:x=>x===p}},p,1,()=>ctx,'owner','1');
  const state=tracker({readThirst:async()=>{reads++;return {thirst:90,revision:'1'};},advanceThirst:async()=>{ticks++;return {thirst:89,revision:'2'};}},()=>ctx,p,'owner','1',()=>now,()=>{},scope);
  await state.pulse();assert.equal(reads,0);
  ctx=Object.freeze({owner:'owner',characterId:'1'});now=70000;
  await state.pulse();assert.equal(reads,1);
  now=129999;await state.pulse();assert.equal(ticks,0);
  now=130000;await state.pulse();assert.equal(ticks,1);
});

test('scope is bound before the initial read resolves; observed loss cannot accept late hydration',async()=>{
  const p={health:100},original={owner:'owner',characterId:'1'};
  let ctx=original,now=0,release,reads=0;
  const state=tracker({readThirst:()=>{reads++;return new Promise(resolve=>{release=resolve;});},advanceThirst:async()=>assert.fail('retired')},()=>ctx,p,'owner','1',()=>now);
  const pending=state.pulse();assert.equal(reads,1);
  ctx=null;await state.pulse();ctx=original;
  release({thirst:90,revision:'1'});await pending;
  assert.equal(state.value,undefined);
  now=120000;await state.pulse();assert.equal(reads,1);
});

for(const health of [undefined,0])test('rolled-back passive debit after observed '+String(health)+' health waits a full new minute',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0,committed=0;
  const state=tracker({
    readThirst:async()=>({thirst:90,revision:'1'}),
    async advanceThirst(_owner,_id,current){
      ticks++;assert.equal(current(),true);
      if(ticks===1){
        // Native health becomes unknown/dead during awaited SQL. The real
        // guarded transaction returns null after rolling back its write.
        await Promise.resolve();p.health=health;
        assert.equal(current(),false);
        p.health=100;assert.equal(current(),false);return null;
      }
      committed++;return {thirst:89,revision:'2'};
    }
  },()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;await state.pulse();
  assert.equal(ticks,1);assert.equal(committed,0);assert.equal(state.value,90);
  now=70000;await state.pulse();assert.equal(ticks,1);
  now=119999;await state.pulse();assert.equal(ticks,1);
  now=120000;await state.pulse();assert.equal(ticks,2);assert.equal(committed,1);assert.equal(state.value,89);
});

test('initial read null retries after 10 seconds; a null passive transaction waits one full minute',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,reads=0,writes=0;
  const state=tracker({
    readThirst:async()=>++reads===1?null:{thirst:90,revision:'1'},
    advanceThirst:async()=>{writes++;return null;}
  },()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=9999;await state.pulse();assert.equal(reads,1);
  now=10000;await state.pulse();assert.equal(reads,2);
  now=69999;await state.pulse();assert.equal(writes,0);
  now=70000;await state.pulse();assert.equal(writes,1);
  now=80000;await state.pulse();assert.equal(writes,1);
  now=130000;await state.pulse();assert.equal(writes,2);
});

test('unknown health persists through rollback; first renewed living sample begins the full minute',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0;
  const state=tracker({
    readThirst:async()=>({thirst:90,revision:'1'}),
    async advanceThirst(_o,_i,current){
      ticks++;assert.equal(current(),true);
      if(ticks===1){p.health=undefined;assert.equal(current(),false);return null;}
      return {thirst:89,revision:'2'};
    }
  },()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;await state.pulse();
  // No intervening sample establishes when health became known again.
  p.health=100;now=180000;await state.pulse();assert.equal(ticks,1);
  now=239999;await state.pulse();assert.equal(ticks,1);
  now=240000;await state.pulse();assert.equal(ticks,2);
});

for(const health of [undefined,0])test('idle observed '+String(health)+' health resets the next living minute even across a sample gap',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0;
  const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),advanceThirst:async()=>{ticks++;return {thirst:89,revision:'2'};}},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;p.health=health;await state.pulse();assert.equal(ticks,0);
  now=180000;p.health=100;await state.pulse();assert.equal(ticks,0);
  now=239999;await state.pulse();assert.equal(ticks,0);
  now=240000;await state.pulse();assert.equal(ticks,1);
});

test('ordinary nonliving pulse revokes a pending debit even if health recovers before its next SQL guard',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0,release,committed=0;
  const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),async advanceThirst(_o,_i,current){
    ticks++;assert.equal(current(),true);
    if(ticks===1)await new Promise(resolve=>{release=resolve;});
    if(!current())return null;
    committed++;return {thirst:89,revision:'2'};
  }},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;const pending=state.pulse();
  now=60500;p.health=undefined;await state.pulse();p.health=100;
  release();await pending;
  assert.equal(committed,0);
  now=180000;await state.pulse();assert.equal(ticks,1);
  now=240000;await state.pulse();assert.equal(committed,1);
});

test('initial hydration may load while dead, but the living minute starts with confirmed recovery',async()=>{
  const p={health:0},ctx={owner:'owner',characterId:'1'};
  let now=0,reads=0,ticks=0;
  const state=tracker({readThirst:async()=>{reads++;return {thirst:90,revision:'1'};},advanceThirst:async()=>{ticks++;return {thirst:89,revision:'2'};}},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();assert.equal(reads,1);assert.equal(state.value,90);
  now=180000;p.health=100;await state.pulse();assert.equal(ticks,0);
  now=240000;await state.pulse();assert.equal(ticks,1);
});

test('health becomes unknown during initial read, so first later alive pulse cannot drain immediately',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,release,ticks=0;
  const state=tracker({readThirst:()=>new Promise(resolve=>{release=resolve;}),advanceThirst:async()=>{ticks++;return {thirst:89,revision:'2'};}},()=>ctx,p,'owner','1',()=>now);
  const pending=state.pulse();p.health=undefined;release({thirst:90,revision:'1'});await pending;
  assert.equal(state.value,90);
  now=180000;p.health=100;await state.pulse();assert.equal(ticks,0);
  now=240000;await state.pulse();assert.equal(ticks,1);
});

test('committed passive result remains authoritative but unknown health at completion starts no live minute',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0;
  const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),advanceThirst:async(_o,_i,current)=>{
    assert.equal(current(),true);ticks++;
    if(ticks===1)p.health=undefined;
    return {thirst:90-ticks,revision:String(ticks+1)};
  }},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;await state.pulse();assert.equal(state.value,89);
  now=180000;p.health=100;await state.pulse();assert.equal(ticks,1);
  now=240000;await state.pulse();assert.equal(ticks,2);
});

test('ambiguous passive error with unknown health at completion requires a fresh living minute',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};
  let now=0,ticks=0;
  const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),advanceThirst:async(_o,_i,current)=>{
    assert.equal(current(),true);ticks++;
    if(ticks===1){p.health=undefined;throw Error('ack lost');}
    return {thirst:89,revision:'2'};
  }},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;await state.pulse();
  assert.equal(state.value,90);
  now=180000;p.health=100;await state.pulse();assert.equal(ticks,1);
  now=239999;await state.pulse();assert.equal(ticks,1);
  now=240000;await state.pulse();assert.equal(ticks,2);
});

test('ambiguous passive error observes scope loss at its completion and cannot revive the old minute',async()=>{
  const p={health:100},original={owner:'owner',characterId:'1'};
  let ctx=original,now=0,ticks=0;
  const state=tracker({readThirst:async()=>({thirst:90,revision:'1'}),advanceThirst:async(_o,_i,current)=>{
    assert.equal(current(),true);ticks++;
    ctx=null;throw Error('ack lost');
  }},()=>ctx,p,'owner','1',()=>now);
  await state.pulse();now=60000;await state.pulse();
  assert.equal(state.value,undefined);
  ctx=original;now=180000;await state.pulse();assert.equal(ticks,1);
});

test('first-spawn HUD waits for initially unknown pool, then reads exact selected actor once',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  const p={id:1,health:100};let context=null,identity=null,pooled,exists=false,t=0,reads=0,changes=0;
  const own={owner:'owner',characterId:'1'};
  const mp={players:{at:n=>n===1?pooled:undefined,exists:o=>o===p&&exists}};
  const scope=selectedScope(mp,p,1,()=>identity,'owner','1',{deferInitialPool:true});
  const state=tracker({readThirst:async()=>{reads++;return {thirst:100,revision:'0'}},advanceThirst:async()=>{assert.fail('first minute not complete');}},()=>context,p,'owner','1',()=>t,()=>changes++,scope);
  await state.pulse();assert.equal(reads,0);
  context=own;identity=own;t=500;await state.pulse();assert.equal(reads,0);assert.equal(state.value,undefined);
  pooled=p;t=1000;await state.pulse();assert.equal(reads,0);
  exists=true;t=1500;await state.pulse();assert.equal(reads,1);assert.equal(state.value,100);assert.equal(changes,1);
  t=2000;await state.pulse();assert.equal(reads,1);
});

test('initial unknown scope never authorizes foreign or resurrected selected actor',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  for(const kind of ['foreign-pool','id-change','identity-change','context-loss','identity-loss','foreign-after-binding']){
    const p={id:1,health:100},own={owner:'owner',characterId:'1'};let context=own,identity=own,pooled,exists=false,reads=0,t=0;
    const mp={players:{at:()=>pooled,exists:o=>o===p&&exists}};
    const scope=selectedScope(mp,p,1,()=>identity,'owner','1',{deferInitialPool:true});
    const state=tracker({readThirst:async()=>{reads++;return {thirst:100,revision:'0'}},advanceThirst:async()=>{assert.fail('revoked scope');}},()=>context,p,'owner','1',()=>t,()=>{},scope);
    if(kind==='foreign-after-binding'){pooled=p;exists=true;await state.pulse();assert.equal(reads,1);}
    else{await state.pulse();assert.equal(reads,0);}
    t=500;
    if(kind==='foreign-pool'||kind==='foreign-after-binding')pooled={id:1};
    if(kind==='id-change')p.id=9;
    if(kind==='identity-change')identity={...own};
    if(kind==='context-loss')context=null;
    if(kind==='identity-loss')identity=null;
    await state.pulse();assert.equal(state.value,undefined,kind);
    p.id=1;context=identity=own;pooled=p;exists=true;t=60000;
    await state.pulse();assert.equal(state.value,undefined,kind);assert.equal(reads,kind==='foreign-after-binding'?1:0,kind);
  }
});

test('strict inventory drink scope does not gain initial HUD defer permission',()=>{
    const {selectedScope}=require('../packages/rp/inventory/hydration-session');
    const p={id:1},own={owner:'owner',characterId:'1'};let pooled;
    const mp={players:{at:()=>pooled,exists:o=>o===pooled}};
    const strict=selectedScope(mp,p,1,()=>own,'owner','1');
    assert.equal(strict(),false);pooled=p;assert.equal(strict(),false);
});

test('initial HUD rejects pool replacement inside last native exists check before reading',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  const p={id:1,health:100},own={owner:'owner',characterId:'1'},foreign={id:1};
  let pooled=p,existsCalls=0,reads=0,now=0;
  const mp={players:{at:()=>pooled,exists:()=>{if(++existsCalls===6)pooled=foreign;return true;}}};
  const scope=selectedScope(mp,p,1,()=>own,'owner','1',{deferInitialPool:true});
  const state=tracker({readThirst:async()=>{reads++;return {thirst:100,revision:'0'}},advanceThirst:async()=>{assert.fail('foreign scope');}},()=>own,p,'owner','1',()=>now,()=>{},scope);
  await state.pulse();assert.equal(reads,0);assert.equal(state.value,undefined);
  pooled=p;now=500;await state.pulse();assert.equal(reads,0);assert.equal(state.value,undefined);
});

test('initial HUD rejects a foreign pool exposed by the last selected-identity callback',async()=>{
  const {selectedScope}=require('../packages/rp/inventory/hydration-session');
  const p={id:1,health:100},own={owner:'owner',characterId:'1'},foreign={id:1};
  let pooled=p,identityCalls=0,reads=0;
  const mp={players:{at:()=>pooled,exists:()=>true}};
  const scope=selectedScope(mp,p,1,()=>{if(++identityCalls===3)pooled=foreign;return own;},'owner','1',{deferInitialPool:true});
  assert.equal(scope(),false);pooled=p;assert.equal(scope(),false);assert.equal(reads,0);
});


test('late spawn invalidates pending initial read but the next qualified pulse reads fresh without decay',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};let now=0,reads=0,writes=0,release;
  const state=tracker({
    readThirst:()=>++reads===1?new Promise(resolve=>{release=resolve;}):Promise.resolve({thirst:91,revision:'2'}),
    advanceThirst:async()=>{writes++;return {thirst:90,revision:'3'};}
  },()=>ctx,p,ctx.owner,ctx.characterId,()=>now);
  const old=state.pulse();now=500;state.interrupt();release({thirst:92,revision:'1'});await old;
  assert.equal(state.value,undefined);assert.equal(writes,0);
  now=1000;await state.pulse();assert.equal(reads,2);assert.equal(state.value,91);assert.equal(writes,0);
  now=60999;await state.pulse();assert.equal(writes,0);
  now=61000;await state.pulse();assert.equal(writes,1);
});

test('late spawn keeps bounded retry of a previously unavailable initial read',async()=>{
  const p={health:100},ctx={owner:'owner',characterId:'1'};let now=0,reads=0,writes=0;
  const state=tracker({readThirst:async()=>++reads===1?null:{thirst:85,revision:'1'},advanceThirst:async()=>{writes++;return {thirst:84,revision:'2'};}},()=>ctx,p,ctx.owner,ctx.characterId,()=>now);
  await state.pulse();assert.equal(reads,1);now=500;state.interrupt();await state.pulse();assert.equal(reads,1);
  now=9999;await state.pulse();assert.equal(reads,1);
  now=10000;await state.pulse();assert.equal(reads,2);assert.equal(state.value,85);assert.equal(writes,0);
});
