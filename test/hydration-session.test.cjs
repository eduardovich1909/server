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
    const p={health:100,call(event,payload){calls.push([event,payload[0]&&JSON.parse(payload[0])]);}};
    const ns='regal:inventory:';
    install({events:{add:(k,f)=>events[k]=f,addCommand(){}}},{
      getContext:()=>ctx, allowMove, allowDrink, now:()=>now,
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
