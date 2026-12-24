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
  return {nodes,events,sent,document,state:v=>handlers['regal:inventoryUI:state'](JSON.stringify(v)),refresh:()=>handlers['regal:inventoryUI:refreshing']?.(),parcelResult:v=>handlers['regal:inventoryUI:parcelResult'](JSON.stringify(v))};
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
