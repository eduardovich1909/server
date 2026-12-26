'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBackpackVisual,APPEARANCE,BAG_COMPONENT}=require('../packages/rp/inventory/backpack-visual');
const MALE=123, FOREIGN=456;
const pack=()=>({...APPEARANCE});
test('native male freemode adapter uses the reviewed dark variant and does not change model or grant equipment',()=>{
  assert.equal(BAG_COMPONENT,5);
  assert.deepEqual(APPEARANCE,{drawable:53,texture:9,palette:0});
});

function player(model=MALE){
  const calls=[];
  const p={model,clothes:{drawable:0,texture:0,palette:0},calls,
    getClothes(slot){assert.equal(slot,BAG_COMPONENT);return this.clothes;},
    setClothes(slot,drawable,texture,palette){
      assert.equal(slot,BAG_COMPONENT);this.clothes={drawable,texture,palette};calls.push([slot,drawable,texture,palette]);
    }
  };
  return p;
}
const ctx={owner:'account:10',characterId:'4'};
const frame=(version,equipped)=>({version,equipped});

test('native backpack applies only to proven male freemode and restores the owned bag slot on stow',()=>{
  const p=player(),other=player(FOREIGN);
  const a=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE});
  const base={drawable:0,texture:0,palette:2};p.clothes={...base};
  a.observe(p,'late-other',frame('1',true));
  a.observe(other,'4',frame('1',true));
  assert.deepEqual(p.calls,[]);assert.deepEqual(other.calls,[]);
  a.observe(p,'4',frame('2',true));
  assert.deepEqual(p.clothes,pack());
  a.observe(p,'4',frame('1',false));
  a.observe(p,'4',frame('2',true));
  assert.equal(p.calls.length,1);
  a.observe(p,'4',frame('3',false));
  assert.deepEqual(p.clothes,base);
  assert.equal(p.calls.length,2);
});

test('does not replace other clothing, clear a look it did not set, or break inventory on native failure',()=>{
  const p=player();
  const a=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE});
  const other={drawable:32,texture:1,palette:0};
  p.clothes={...other};a.observe(p,'4',frame('1',true));
  assert.deepEqual(p.calls,[]);
  p.clothes=pack();a.observe(p,'4',frame('2',false));
  assert.deepEqual(p.clothes,pack());
  p.clothes={drawable:0,texture:0,palette:0};
  a.observe(p,'4',frame('3',true));
  p.clothes={...other};a.observe(p,'4',frame('4',false));
  assert.deepEqual(p.clothes,other);assert.equal(p.calls.length,1);
  p.clothes={drawable:0,texture:0,palette:0};
  p.setClothes=()=>{throw Error('resource unavailable');};
  assert.doesNotThrow(()=>a.observe(p,'4',frame('5',true)));
});

test('spawn refresh does not block entry; latest owned snapshot wins and quit clears pending state',async()=>{
  const p=player();let active=null,resolve,queries=0;
  const a=createBackpackVisual({getContext:()=>active,read:(owner,id)=>{
    assert.deepEqual([owner,id],[ctx.owner,ctx.characterId]);queries++;
    return new Promise(r=>{resolve=r;});
  },modelHash:MALE});
  const first=a.refresh(p,'4');active=ctx;
  const duplicate=a.refresh(p,'4');
  await Promise.resolve();
  assert.equal(queries,1);a.observe(p,'4',frame('9',false));resolve(frame('8',true));
  await Promise.all([first,duplicate]);assert.deepEqual(p.calls,[]);
  const second=a.refresh(p,'4');await Promise.resolve();active=null;a.drop(p);resolve(frame('10',true));
  await second;assert.deepEqual(p.calls,[]);
  active=ctx;
  const reconnect=a.refresh(p,'4');await Promise.resolve();resolve(frame('11',true));
  await reconnect;assert.deepEqual(p.clothes,pack());
  p.clothes={drawable:0,texture:0,palette:0};
  const respawn=a.refresh(p,'4');await Promise.resolve();resolve(frame('11',true));await respawn;
  assert.deepEqual(p.clothes,pack());assert.equal(p.calls.length,2);
});

test('saved outfit runs before reconciling the cached bag; outfit operations do not change inventory',async()=>{
  const {install}=require('../packages/rp/appearance');
  const p=player(), handlers={}, commands={};
  let active=ctx;
  let reset={drawable:0,texture:0,palette:0};
  p.setHeadBlend=()=>{p.clothes={...reset};};
  p.setHairColor=()=>{};
  p.call=()=>{};
  const nativeSet=p.setClothes;
  p.setClothes=function(slot,...params){if(slot===BAG_COMPONENT)nativeSet.call(this,slot,...params);};
  const bag=createBackpackVisual({getContext:()=>active,read:async()=>null,modelHash:MALE});
  const look={face:'01',hair:'01',tone:'01',kit:'01'};
  const wardrobe={read:async()=>({rev:1,look}),save:async()=>({rev:2,look})};
  const style=install({joaat:()=>MALE,events:{add:(k,f)=>handlers[k]=f,addCommand:(k,f)=>commands[k]=f}},null,{
    getWardrobe:async()=>wardrobe,onApplied:(p,id)=>bag.reconcile(p,id)
  });
  bag.observe(p,'4',frame('1',true));
  await style.selected(p,{id:'4'},ctx.owner);
  assert.deepEqual(p.clothes,pack());
  reset={drawable:32,texture:1,palette:0};
  assert.equal(commands.style,undefined);assert.equal(handlers['regal:style:save'],undefined);
  await style.selected(p,{id:'4'},ctx.owner);
  assert.deepEqual(p.clothes,reset);
  assert.equal(p.calls.length,2);
  bag.observe(p,'4',frame('2',false));
  assert.deepEqual(p.clothes,reset);
  active={...ctx,characterId:'8'};
  p.clothes={drawable:0,texture:0,palette:0};
  bag.reconcile(p,'4');
  assert.equal(p.clothes.drawable,0);
});

test('known empty drawable works without native texture metadata but unknown or owned slots are untouched',()=>{
  const p=player();
  const bag=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE});
  for(const native of [null,{drawable:-1},{drawable:32}]) {
    p.clothes=native;bag.observe(p,'4',frame('1',true));
    assert.deepEqual(p.clothes,native);
  }
  p.clothes={drawable:0,texture:-1,palette:undefined};
  bag.observe(p,'4',frame('1',true));
  assert.deepEqual(p.clothes,pack());
  bag.observe(p,'4',frame('2',false));
  assert.deepEqual(p.clothes,{drawable:0,texture:0,palette:0});
  assert.equal(p.calls.length,2);
});

test('silent native setter rejection must not claim ownership of a later matching outfit',()=>{
  const p=player(),reports=[];
  const bag=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE,diagnostic:r=>reports.push(r)});
  p.setClothes=()=>{};bag.observe(p,'4',frame('1',true));
  assert.equal(p.clothes.drawable,0);assert.equal(reports.at(-1).code,'applyMismatch');
  p.clothes=pack();p.setClothes=()=>assert.fail('must not remove another provider outfit');
  bag.observe(p,'4',frame('2',false));assert.deepEqual(p.clothes,pack());
});
test('failed restore remains owned for explicit reconcile; verified native reset retires ownership',()=>{
  const p=player(),reports=[],nativeSet=p.setClothes;
  const bag=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE,diagnostic:r=>reports.push(r)});
  bag.observe(p,'4',frame('1',true));assert.equal(reports.at(-1).code,'applied');
  p.setClothes=()=>{};bag.observe(p,'4',frame('2',false));assert.equal(reports.at(-1).code,'restoreMismatch');
  p.setClothes=nativeSet;bag.reconcile(p,'4');assert.equal(p.clothes.drawable,0);assert.equal(reports.at(-1).code,'restored');
  bag.observe(p,'4',frame('3',true));bag.nativeReset(p);
  // New ped already has this exact accessory, not proof it belongs to our adapter.
  bag.observe(p,'4',frame('4',false));assert.deepEqual(p.clothes,pack());
});
test('sanitized bounded diagnostics distinguish missing native, model, occupied and exact readback without identifiers',()=>{
  const p=player(),reports=[];let now=100;
  const bag=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE,diagnostic:r=>reports.push(r),now:()=>now});
  p.getClothes=()=>{throw Error('secret message');};
  bag.observe(p,'4',frame('1',true));assert.equal(reports.at(-1).code,'readUnavailable');assert.deepEqual(reports.at(-1).readIssue,{reason:'exception'});
  p.getClothes=()=>({drawable:32,texture:1,palette:0});bag.reconcile(p,'4');assert.equal(reports.at(-1).code,'occupied');
  p.model=FOREIGN;bag.reconcile(p,'4');assert.equal(reports.at(-1).code,'modelMismatch');
  for(let i=0;i<100;i++){p.model=i%2?MALE:FOREIGN;bag.reconcile(p,'4');}
  assert.ok(reports.length<=8);assert.ok(!JSON.stringify(reports).includes('account:10'));assert.ok(!JSON.stringify(reports).includes('secret message'));
  now+=60001;p.model=MALE;bag.reconcile(p,'4');assert.equal(reports.at(-1).code,'occupied');
});

test('unknown native sentinel is reported as bounded numeric evidence, never guessed empty',()=>{
  const p=player(),reports=[];
  const bag=createBackpackVisual({getContext:()=>ctx,read:async()=>null,modelHash:MALE,diagnostic:r=>reports.push(r)});
  p.clothes={drawable:-1,texture:255,palette:'private text'};bag.observe(p,'4',frame('1',true));
  assert.deepEqual(p.calls,[]);assert.deepEqual(reports[0].readIssue,{drawable:-1,texture:255,reason:'drawable'});
  assert.ok(!JSON.stringify(reports).includes('private text'));
});
