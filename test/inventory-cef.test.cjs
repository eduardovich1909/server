'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'../client_packages/regal/inventory');
function page() {
  const nodes={},handlers={},events={},sent=[];
  const document={getElementById:id=>nodes[id]??=el(),createElement:el,createElementNS:el,addEventListener:(k,f)=>events[k]=f};
  function el(){return {textContent:'',className:'',hidden:false,children:[],dataset:{},attrs:{},classList:{add(){},remove(){}},
    append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;},replaceChild(next,prev){this.children[this.children.indexOf(prev)]=next;},setAttribute(k,v){this.attrs[k]=v;},
    addEventListener(k,f){(this.events??={})[k]=f;},focus(){if(document.activeElement!==this){document.activeElement=this;this.events?.focus?.();}}};}
  const mp={events:{add:(k,f)=>handlers[k]=f},trigger:(...a)=>sent.push(a)};
  vm.runInNewContext(fs.readFileSync(path.join(dir,'app.js'),'utf8'),{document,window:{mp}});
  return {nodes,events,sent,document,thirst:v=>handlers['regal:inventoryUI:thirst'](v),state:v=>handlers['regal:inventoryUI:state'](JSON.stringify(v)),refresh:()=>handlers['regal:inventoryUI:refreshing']?.(),parcelResult:v=>handlers['regal:inventoryUI:parcelResult'](JSON.stringify(v))};
}
const water={slot:1,item:'water',label:'Вода',quantity:2};
const ready=(p,items=[water],other={})=>p.state({status:'ready',items,version:'2',canMove:true,...other});
const action=(p,n,k,event={})=>p.nodes.slots.children[n-1].events[k]?.({preventDefault(){},...event});

test('inventory uses compact real icons and 100 slots, not the warehouse transfer form',()=>{
  const html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
  assert.doesNotMatch(html,/<(?:select|form)\b/i);
  const p=page();assert.deepEqual(p.sent[0],['regal:inventoryUI:ready']);
  ready(p,[]);assert.equal(p.nodes.count.textContent,'0 / 100');assert.equal(p.nodes.slots.children.length,100);
  ready(p,[water,{slot:100,item:'unknown-key',label:'Неизвестный предмет',quantity:5}]);
  assert.equal(p.nodes.count.textContent,'2 / 100');
  assert.match(JSON.stringify(p.nodes.slots.children[0]),/#item-water/);
  assert.match(JSON.stringify(p.nodes.slots.children[99]),/#item-generic/);
  assert.match(p.nodes.slots.children[99].attrs['aria-label'],/Неизвестный предмет/);
  action(p,100,'focus');assert.equal(p.nodes['detail-name'].textContent,'Неизвестный предмет');
  ready(p,[{...water,slot:101}]);assert.equal(p.nodes.slots.hidden,true);
  p.nodes.retry.events.click();assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:retry']);
});
test('mouse drag preserves confirmed items while pending and sends exactly one revisioned move',()=>{
  const p=page();ready(p);
  action(p,1,'dragstart');action(p,2,'drop');action(p,3,'drop');
  assert.deepEqual(p.sent.slice(1),[['regal:inventoryUI:move','2',1,2]]);
  assert.equal(p.nodes.slots.hidden,false);
  assert.match(p.nodes.slots.children[0].attrs['aria-label'],/Вода/);
  ready(p,[{...water,slot:2}],{version:'3',outcome:'moved'});
  assert.match(p.nodes.slots.children[1].attrs['aria-label'],/Вода/);
});
test('keyboard uses roving focus and the same move; read-only slots cannot submit',()=>{
  const p=page();ready(p);
  action(p,1,'focus');action(p,1,'click');
  assert.equal(p.nodes.slots.children[0].attrs['aria-pressed'],'true');
  action(p,1,'keydown',{key:'ArrowRight'});
  assert.equal(p.document.activeElement,p.nodes.slots.children[1]);
  action(p,2,'click');assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:move','2',1,2]);
  ready(p,[water],{canMove:false});
  assert.equal(p.nodes.slots.children[0].draggable,undefined);
  action(p,1,'click');action(p,2,'click');assert.equal(p.sent.length,2);
  p.events.keydown({key:'Escape',preventDefault(){}});assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:close']);
});
test('ground panel shows confirmed rows only; pickup and drop wait for refreshed server state',()=>{
  const p=page();ready(p);
  assert.equal(p.nodes['ground-panel'].hidden,true);
  ready(p,[water],{ground:{status:'ready',items:[{dropId:'7',item:'toolkit',label:'Инструменты',quantity:1}]}});
  const ground=p.nodes['ground-slots'];
  assert.equal(p.nodes['ground-panel'].hidden,false);assert.equal(ground.children.length,30);
  assert.equal(p.nodes['ground-count'].textContent,'1 / 30');
  ground.children[0].events.click();
  p.nodes['pick-ground'].events.click();p.nodes['pick-ground'].events.click();
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:groundPick','2',2,'7']);
  assert.equal(p.nodes['ground-count'].textContent,'1 / 30');
  ready(p,[water],{version:'3',ground:{status:'ready',items:[]}});
  action(p,1,'focus');p.nodes['drop-ground'].events.click();
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:groundDrop','3',1]);
  assert.match(p.nodes.slots.children[0].attrs['aria-label'],/Вода/);
  ready(p,[water],{ground:{status:'unavailable'}});
  assert.equal(p.nodes['ground-panel'].hidden,true);
  assert.equal(p.nodes['drop-ground'].hidden,true);
});
test('ground drag and keyboard activation use the same confirmed revision and destination',()=>{
  const p=page(), rows={status:'ready',items:[{dropId:'9',item:'toolkit',label:'Инструменты',quantity:1}]};
  ready(p,[water],{ground:rows});
  p.nodes['ground-slots'].children[0].events.dragstart({preventDefault(){}});
  action(p,4,'drop');
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:groundPick','2',4,'9']);
  ready(p,[water],{version:'3',ground:rows});
  p.nodes['ground-slots'].children[0].events.click();
  action(p,5,'click');
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:groundPick','3',5,'9']);
  ready(p,[water],{version:'4',ground:rows});
  action(p,1,'dragstart');p.nodes['ground-panel'].events.drop({preventDefault(){}});
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:groundDrop','4',1]);
  ready(p,[water],{ground:{status:'ready',items:[...rows.items,...rows.items]}});
  assert.equal(p.nodes['ground-panel'].hidden,true);
  assert.equal(p.nodes.slots.hidden,false);
});
test('confirmed movement updates only two personal cells and keeps drag revision live',()=>{
  const p=page(),tools={slot:6,item:'toolkit',label:'Инструменты',quantity:1};
  ready(p,[water,tools]);const old=[...p.nodes.slots.children];
  old[5].focus();action(p,6,'click');
  ready(p,[{...water,slot:2},tools],{version:'11'});
  const next=p.nodes.slots.children;
  assert.notEqual(next[0],old[0]);assert.notEqual(next[1],old[1]);
  assert.equal(next.filter((node,i)=>node===old[i]).length,98);
  assert.equal(p.document.activeElement,next[5]);
  assert.equal(next[5].attrs['aria-pressed'],'false');
  action(p,6,'dragstart');action(p,7,'drop');
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:move','11',6,7]);
});
test('confirmed ground and backpack state replace only changed cells or controls with changed capabilities',()=>{
  const p=page(), ground={status:'ready',items:[{dropId:'7',item:'toolkit',label:'Инструменты',quantity:1}]};
  const bag={equipped:true,items:[{...water,slot:3}]};
  ready(p,[water],{ground,canBackpack:true,backpack:bag});
  const first=[...p.nodes['ground-slots'].children], pack=[...p.nodes['bag-slots'].children];
  ready(p,[water],{version:'3',ground:{...ground,items:[{...ground.items[0],quantity:2}]},canBackpack:true,backpack:bag});
  assert.notEqual(p.nodes['ground-slots'].children[0],first[0]);
  assert.equal(p.nodes['ground-slots'].children[1],first[1]);
  assert.equal(p.nodes['bag-slots'].children[2],pack[2]);
  assert.match(p.nodes['ground-slots'].children[0].attrs['aria-label'],/2$/);
  ready(p,[water],{canMove:false});
  assert.equal(p.nodes['ground-slots'].children.length,0);
  assert.equal(p.nodes['bag-slots'].children.length,0);
  assert.equal(p.nodes.slots.children[0].draggable,undefined);
  assert.equal(p.nodes.slots.children[1].events.drop,undefined);
});
test('sealed parcel displays info action but cannot enter backpack or ground; personal moves stay available',()=>{
 const p=page(),parcel={slot:1,item:'delivery_parcel',label:'Запечатанная посылка',quantity:1,parcelJobId:'a'.repeat(32)};
 ready(p,[parcel],{canBackpack:true,backpack:{equipped:true,items:[]},ground:{status:'ready',items:[]}});
 action(p,1,'focus');assert.equal(p.nodes['parcel-info'].hidden,false);assert.equal(p.nodes['drop-ground'].hidden,true);
 action(p,1,'dragstart');p.nodes['ground-panel'].events.drop({preventDefault(){}});assert.equal(p.sent.length,1);
 action(p,1,'dragstart');p.nodes['bag-slots'].children[0].events.drop({preventDefault(){}});assert.equal(p.sent.length,1);
 p.nodes['parcel-info'].events.click();assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:parcelInfo',parcel.parcelJobId]);
 p.events.keydown({key:'Escape',preventDefault(){}});assert.equal(p.nodes['parcel-overlay'].hidden,true);
 action(p,1,'dragstart');action(p,2,'drop');assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:move','2',1,2]);
});

test('an authoritative removal closes an open parcel card and returns focus to the refreshed inventory',()=>{
 const p=page(),parcel={slot:4,item:'delivery_parcel',label:'Запечатанная посылка',quantity:1,parcelJobId:'a'.repeat(32)};
 ready(p,[water,parcel]);action(p,4,'focus');p.nodes['parcel-info'].events.click();
 assert.equal(p.document.activeElement,p.nodes['parcel-close']);assert.equal(p.nodes['parcel-overlay'].hidden,false);
 ready(p,[water],{version:'3'});
 assert.equal(p.nodes['parcel-overlay'].hidden,true);assert.equal(p.nodes['inventory-shell'].hidden,false);
 assert.equal(p.document.activeElement,p.nodes.slots.children[3]);assert.equal(p.nodes.count.textContent,'1 / 100');
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:parcelCancel']);
 action(p,1,'dragstart');action(p,4,'drop');assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:move','3',1,4]);
});

test('a passive snapshot refresh blocks CEF mutations until the confirmed new revision',()=>{
 const p=page();ready(p);action(p,1,'dragstart');p.refresh();
 assert.equal(p.nodes.slots.attrs['aria-busy'],'true');action(p,2,'drop');action(p,1,'click');action(p,2,'click');assert.equal(p.sent.length,1);
 ready(p,[water],{version:'3'});action(p,1,'dragstart');action(p,2,'drop');assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:move','3',1,2]);
});

test('a confirmed parcel route is temporarily disabled during refresh and remains disabled when the parcel is removed',()=>{
 const p=page(),parcel={slot:4,item:'delivery_parcel',label:'Запечатанная посылка',quantity:1,parcelJobId:'a'.repeat(32)};
 ready(p,[parcel]);action(p,4,'focus');p.nodes['parcel-info'].events.click();p.parcelResult({jobId:parcel.parcelJobId,status:'ready',address:'Адрес'});
 assert.equal(p.nodes['parcel-route'].disabled,false);p.refresh();assert.equal(p.nodes['parcel-route'].disabled,true);
 const n=p.sent.length;p.nodes['parcel-route'].events.click();assert.equal(p.sent.length,n);
 ready(p,[parcel],{version:'3'});assert.equal(p.nodes['parcel-route'].disabled,false);
 p.refresh();ready(p,[],{version:'4'});assert.equal(p.nodes['parcel-overlay'].hidden,true);
 p.nodes['parcel-route'].events.click();assert.equal(p.sent.at(-1)[0],'regal:inventoryUI:parcelCancel');
});

test('actual personal drag denied by server uses move feedback, not water; next valid move saves',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
 const backend=require('../packages/rp/inventory'),movement=require('../packages/rp/inventory/move');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
 await migrate(c);const store=new Store(c),owner='fixture-ui',character=await store.create(owner,'move-ui','Анна','Север');
 await backend.migrateInventory(c);await movement.migrateMovement(c);
 const water=require('../packages/rp/inventory/water');await water.migrateWater(c);await water.advanceThirst(c,owner,character.id);
 await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'water',2)",[character.id]);
 const pageUi=page(),events=new Map(),server=new Map(),requests=[];
 let time=1000,uiOffset=0,remoteOffset=0,stateFrames=0;
 const actor={id:1,health:100,call:(name,args)=>{if(name==='regal:inventory:state')stateFrames++;events.get(name)?.(...args);}};
 const identity=Object.freeze({owner,characterId:character.id});
 backend.install({players:{at:id=>id===actor.id?actor:null,exists:p=>p===actor},events:{add:(name,fn)=>server.set(name,fn)}},{
   getContext:()=>identity,getIdentity:()=>identity,getStore:async()=>store,allowMove:true,allowDrink:true,now:()=>time
 });
 require('../client_packages/regal/inventory-client')({
   events:{add:(name,fn)=>events.set(name,fn),callRemote:(...args)=>requests.push(args)},
   gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({call(name,raw){
     if(name==='regal:inventoryUI:state')pageUi.state(JSON.parse(raw));
     else if(name==='regal:inventoryUI:refreshing')pageUi.refresh();
   },destroy(){}})}
 },()=>{},()=>false,()=>time);
 t.after(()=>events.get('regal:inventoryUI:close')?.());
 async function drain(){
   while(uiOffset<pageUi.sent.length){const [name,...args]=pageUi.sent[uiOffset++];events.get(name)?.(...args);}
   while(remoteOffset<requests.length){const [name,...args]=requests[remoteOffset++];await server.get(name)(actor,...args);}
 }
 server.get('regal:inventory:requestOpen')(actor);await drain();
 assert.match(pageUi.nodes.slots.children[0].attrs['aria-label'],/Вода/);
 const before=await movement.snapshot(c,owner,character.id);
 // Client still has its last authoritative snapshot; the server observes
 // loss of liveness and denies the otherwise valid drag request.
 actor.health=0;time+=1000;action(pageUi,1,'dragstart');action(pageUi,2,'drop');await drain();
 assert.deepEqual(await movement.snapshot(c,owner,character.id),before);
 assert.equal(pageUi.nodes.status.textContent,'Перемещение недоступно.');
 assert.match(pageUi.nodes.slots.children[0].attrs['aria-label'],/Вода/);
 for(const health of [undefined,false]){
  actor.health=health;time+=1000;action(pageUi,1,'dragstart');action(pageUi,2,'drop');await drain();
  assert.equal(pageUi.nodes.status.textContent,'Перемещение недоступно.');
  assert.deepEqual(await movement.snapshot(c,owner,character.id),before);
 }
 actor.health=0;time+=1000;action(pageUi,1,'click');pageUi.nodes.drink.events.click();await drain();
 assert.equal(pageUi.nodes.status.textContent,'Сейчас нельзя выпить воду.');
 assert.deepEqual(await movement.snapshot(c,owner,character.id),before);
 assert.equal((await water.readThirst(c,owner,character.id)).thirst,99);
 actor.health=100;time+=1000;action(pageUi,1,'dragstart');action(pageUi,2,'drop');await drain();
 assert.equal((await movement.snapshot(c,owner,character.id)).items[0].slot,2);
 assert.equal(pageUi.nodes.status.textContent,'');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves')).rows[0].n,1);
 const saved=await movement.snapshot(c,owner,character.id),sentBefore=stateFrames;
 Object.defineProperty(actor,'health',{get(){server.get('playerQuit')(actor);return 0;}});
 time+=1000;action(pageUi,2,'dragstart');action(pageUi,3,'drop');await drain();
 assert.equal(stateFrames,sentBefore,'scope loss during health callback must not produce stale response');
 assert.deepEqual(await movement.snapshot(c,owner,character.id),saved);
 assert.equal((await c.query('SELECT count(*)::int AS n FROM regal_inventory_moves')).rows[0].n,1);
 events.get('regal:inventoryUI:close')();
});

test('actual passive hydration after initial read but before CEF ready keeps water available on opening inventory',async t=>{
 const {PGlite}=require('@electric-sql/pglite'),{Store,migrate}=require('../packages/rp/characters/store');
 const backend=require('../packages/rp/inventory'),movement=require('../packages/rp/inventory/move'),water=require('../packages/rp/inventory/water');
 const pg=new PGlite();t.after(()=>pg.close());const c={query:(...a)=>pg.query(...a),tx:fn=>pg.transaction(fn)};
 await migrate(c);const store=new Store(c),owner='fixture-load-thirst',character=await store.create(owner,'load-water','Анна','Север');
 await backend.migrateInventory(c);await movement.migrateMovement(c);await water.migrateWater(c);
 await c.query("INSERT INTO regal_inventory_slots(character_id,slot,item_key,quantity) VALUES($1,1,'water',2)",[character.id]);
 const pageUi=page(),events=new Map(),server=new Map(),requests=[];
 let time=1000,uiOffset=0,remoteOffset=0;
 const actor={id:1,health:100,call:(name,args)=>events.get(name)?.(...args)};
 const identity=Object.freeze({owner,characterId:character.id});
 let hydration;
 const service=backend.install({players:{at:id=>id===actor.id?actor:null,exists:p=>p===actor},events:{add:(name,fn)=>server.set(name,fn)}},{
   getContext:()=>identity,getIdentity:()=>identity,getStore:async()=>store,allowMove:true,allowDrink:true,now:()=>time,
   onThirst:(_p,id,next)=>{hydration.observe(id,next);return hydration.value;}
 });
 const {tracker}=require('../packages/rp/inventory/hydration-session');
 hydration=tracker(service,()=>identity,actor,owner,character.id,()=>time,()=>actor.call('regal:inventory:thirst',[hydration.value]));
 await hydration.pulse();assert.equal(hydration.value,100);
 require('../client_packages/regal/inventory-client')({
   events:{add:(name,fn)=>events.set(name,fn),callRemote:(...args)=>requests.push(args)},
   gui:{cursor:{visible:false,show(){}}},browsers:{new:()=>({call(name,raw){
     if(name==='regal:inventoryUI:state')pageUi.state(JSON.parse(raw));
     else if(name==='regal:inventoryUI:thirst')pageUi.thirst(raw);
   },destroy(){}})}
 },()=>{},()=>false,()=>time);
 t.after(()=>events.get('regal:inventoryUI:close')?.());
 async function drainRemote(){while(remoteOffset<requests.length){const [name,...args]=requests[remoteOffset++];await server.get(name)(actor,...args);}}
 async function drain(){while(uiOffset<pageUi.sent.length){const [name,...args]=pageUi.sent[uiOffset++];events.get(name)?.(...args);}await drainRemote();}
 time+=59999;server.get('regal:inventory:requestOpen')(actor);await drainRemote();
 assert.equal(pageUi.nodes.slots.children.length,0,'real initial read still buffered before CEF ready');
 time+=1;await hydration.pulse();assert.equal((await water.readThirst(c,owner,character.id)).thirst,99);
 await drain();action(pageUi,1,'click');
 assert.equal(pageUi.nodes.drink.disabled,false,'latest actual thirst must enable drinking after CEF ready');
 time+=120;pageUi.nodes.drink.events.click();await drain();
 assert.equal((await water.readThirst(c,owner,character.id)).thirst,100);
 assert.equal((await movement.snapshot(c,owner,character.id)).items[0].quantity,1);
});

test('buffered thirst keeps only the latest observation after snapshot and never crosses selection',()=>{
 const handlers=new Map(),requests=[],frames=[];
 const mp={events:{add:(name,fn)=>handlers.set(name,fn),callRemote:(...args)=>requests.push(args)},gui:{cursor:{visible:false,show(){}}},
   browsers:{new:()=>({call:(...args)=>frames.push(args),destroy(){}})}};
 require('../client_packages/regal/inventory-client')(mp);
 const call=(name,...args)=>handlers.get(name)(...args);
 const selected=id=>call('regal:characters:state',JSON.stringify({status:'selected',characterId:id}));
 const open=()=>call('regal:inventory:open');
 const snapshot=thirst=>call('regal:inventory:state',JSON.stringify({requestId:requests.at(-1)[1],status:'ready',items:[water],version:'1',canDrink:true,thirst}));
 const live=value=>call('regal:inventory:thirst',value);
 const ready=()=>call('regal:inventoryUI:ready');
 try{
   selected('1');open();live(98);snapshot(100);live(99);live(98);live(-1);ready();
   assert.equal(JSON.parse(frames[0][1]).thirst,100);assert.deepEqual(frames[1],['regal:inventoryUI:thirst',98]);
   live(97);assert.deepEqual(frames.at(-1),['regal:inventoryUI:thirst',97]);
   call('regal:inventoryUI:close');frames.length=0;
   open();snapshot(100);live(99);call('regal:characters:open');selected('2');open();snapshot(100);ready();
   assert.equal(frames.length,1);assert.equal(JSON.parse(frames[0][1]).thirst,100);
 }finally{call('regal:inventoryUI:close');}
});
