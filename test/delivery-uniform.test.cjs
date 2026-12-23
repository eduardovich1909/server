'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {options,createUniform}=require('../packages/rp/jobs/uniform');
const kit=[[3,1,1,0],[4,2,2,0],[6,3,3,0],[8,15,0,0],[11,4,4,0]];
const env={REGAL_DELIVERY_OFFICE_ENABLED:'1',REGAL_AUTH_ENABLED:'1',REGAL_DELIVERY_UNIFORM_ENABLED:'1',REGAL_DELIVERY_UNIFORM_COMPONENTS:JSON.stringify(kit)};
const ctx={owner:'alice',characterId:'1'},shift={shiftId:'a'.repeat(32),state:'active',transport:'walk'};
const parts=(slot,drawable,texture=0,palette=0)=>({drawable,texture,palette});
function fixture(){
 const clothes=new Map(Array.from({length:12},(_,i)=>[i,parts(i,10+i,1,2)])),calls=[];
 const p={health:100,model:1,getClothes:s=>({...clothes.get(s)}),setClothes:(s,d,t,pal)=>{calls.push(s);clothes.set(s,parts(s,d,t,pal));}};
 let c=ctx,resolve;
 const u=createUniform({kit:options(env),getContext:()=>c,modelHash:1,read:()=>new Promise(r=>resolve=r)});
 return {p,u,clothes,calls,context:v=>{c=v;},resolve:v=>resolve(v)};
}
test('uniform requires a closed office profile and exact server outfit component whitelist; release off',()=>{
 assert.deepEqual(options(env),kit);
 for(const e of [{...env,REGAL_DELIVERY_UNIFORM_ENABLED:'0'},{...env,REGAL_DELIVERY_OFFICE_ENABLED:'0'},{...env,REGAL_AUTH_ENABLED:'0'},{...env,REGAL_QA_DATABASE_URL:'dummy'},
 {...env,REGAL_DELIVERY_UNIFORM_COMPONENTS:'[]'},{...env,REGAL_DELIVERY_UNIFORM_COMPONENTS:JSON.stringify(kit.map((v,i)=>i===0?[5,1,0,0]:v))},
 {...env,REGAL_DELIVERY_UNIFORM_COMPONENTS:JSON.stringify(kit.map((v,i)=>i===0?[3,1,0,4]:v))}])assert.equal(options(e),null);
 assert.equal(require('../packages/rp/gameplay-flags.json').REGAL_DELIVERY_UNIFORM_ENABLED,false);
});
test('confirmed shift dresses exactly five slots, no inventory or cost, then restores original and never overwrites unrelated equipment',()=>{
 const f=fixture(),before=new Map(f.clothes);
 assert.equal(f.u.observe(f.p,ctx,null),'available');assert.deepEqual(f.calls,[]);
 assert.equal(f.u.observe(f.p,ctx,shift),'worn');assert.deepEqual(f.calls,[3,4,6,8,11]);
 for(const [s,d,t,p] of kit)assert.deepEqual(f.clothes.get(s),parts(s,d,t,p));
 for(const s of [0,1,2,5,7,9,10])assert.deepEqual(f.clothes.get(s),before.get(s));
 f.u.observe(f.p,ctx,shift);assert.equal(f.calls.length,5);
 f.clothes.set(4,parts(4,99,0,1));assert.equal(f.u.observe(f.p,ctx,null),'available');
 assert.deepEqual(f.clothes.get(4),parts(4,99,0,1));for(const s of [3,6,8,11])assert.deepEqual(f.clothes.get(s),before.get(s));
});
test('base outfit change during shift is re-overlaid and the newly saved personal outfit restored',()=>{
 const f=fixture();f.u.observe(f.p,ctx,shift);
 for(const [s,d,t,p] of kit)f.clothes.set(s,parts(s,d+10,t,p));
 const latest=new Map(f.clothes);f.u.baseApplied(f.p,'1',true);
 for(const [s,d,t,p] of kit)assert.deepEqual(f.clothes.get(s),parts(s,d,t,p));
 f.u.observe(f.p,ctx,null);assert.deepEqual(f.clothes,latest);
});
test('late active read after end or logout cannot dress the player; reconnect reads durable shift',async()=>{
 const f=fixture();let pending=f.u.refresh(f.p);f.u.observe(f.p,ctx,null);f.resolve(shift);await pending;assert.equal(f.calls.length,0);
 pending=f.u.refresh(f.p);f.context(null);f.resolve(shift);await pending;assert.equal(f.calls.length,0);
 f.context(ctx);pending=f.u.refresh(f.p);f.resolve(shift);await pending;assert.deepEqual(f.calls,[3,4,6,8,11]);
 f.u.drop(f.p);f.p.model=2;assert.equal(f.u.observe(f.p,ctx,shift),'unavailable');
});
test('native failure rolls back partial clothing and never confirms uniform applied',()=>{
 const f=fixture(),before=new Map(f.clothes),set=f.p.setClothes;
 f.p.setClothes=(s,d,t,p)=>{if(s===6&&d===3)throw Error('native');set(s,d,t,p);};
 assert.equal(f.u.observe(f.p,ctx,shift),'unavailable');assert.deepEqual(f.clothes,before);
 f.p.setClothes=set;assert.equal(f.u.observe(f.p,ctx,shift),'worn');assert.equal(f.u.observe(f.p,ctx,null),'available');assert.deepEqual(f.clothes,before);
});
test('native normalization mismatch also restores the changed slot, without claiming success',()=>{
 const f=fixture(),before=new Map(f.clothes),set=f.p.setClothes;
 f.p.setClothes=(s,d,t,p)=>{if(s===6&&d===3){set(s,42,0,0);return;}set(s,d,t,p);};
 assert.equal(f.u.observe(f.p,ctx,shift),'unavailable');assert.deepEqual(f.clothes,before);
});

test('optional head prop uses the same outfit ownership and restores exact original empty or occupied native tuple',()=>{
 for(const original of [{drawable:-1,texture:0},{drawable:20,texture:2}]){
  const f=fixture(),before=new Map(f.clothes),props=new Map([[0,original],[1,{drawable:3,texture:1}]]),writes=[];
  f.p.getProp=s=>({...props.get(s)});f.p.setProp=(s,d,t)=>{writes.push(s);props.set(s,{drawable:d,texture:t});};
  const u=createUniform({kit,helmet:[12,1],getContext:()=>ctx,modelHash:1,read:async()=>shift});
  assert.equal(u.observe(f.p,ctx,shift),'worn');assert.deepEqual(props.get(0),{drawable:12,texture:1});assert.deepEqual(writes,[0]);
  // Applying base clothes does not necessarily change the prop. Preserve backup.
  for(const [s,d,t,p] of kit)f.clothes.set(s,parts(s,d+10,t,p));
  const latest=new Map(f.clothes);u.baseApplied(f.p,'1',true);
  assert.deepEqual(props.get(0),{drawable:12,texture:1});
  assert.equal(u.observe(f.p,ctx,null),'available');assert.deepEqual(props.get(0),original);assert.deepEqual(f.clothes,latest);
  assert.deepEqual(props.get(1),{drawable:3,texture:1});
 }
});
test('helmet API mismatch rolls back outfit; missing prop API does not write clothes; foreign later helmet survives end',()=>{
 const f=fixture(),before=new Map(f.clothes);let prop={drawable:20,texture:2};
 const u=createUniform({kit,helmet:[12,1],getContext:()=>ctx,modelHash:1,read:async()=>shift});
 assert.equal(u.observe(f.p,ctx,shift),'unavailable');assert.deepEqual(f.clothes,before);
 f.p.getProp=()=>({...prop});f.p.setProp=(s,d,t)=>{prop={drawable:d===12?42:d,texture:t};};
 assert.equal(u.observe(f.p,ctx,shift),'unavailable');assert.deepEqual(f.clothes,before);assert.deepEqual(prop,{drawable:20,texture:2});
 f.p.setProp=(s,d,t)=>{prop={drawable:d,texture:t};};
 assert.equal(u.observe(f.p,ctx,shift),'worn');prop={drawable:41,texture:1};
 assert.equal(u.observe(f.p,ctx,null),'available');assert.deepEqual(prop,{drawable:41,texture:1});assert.deepEqual(f.clothes,before);
});
