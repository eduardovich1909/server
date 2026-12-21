'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const install=require('../client_packages/regal/inventory-client');

function page(){
  const nodes={},handlers={},sent=[];
  function el(){return {hidden:false,textContent:'',children:[],classList:{add(){},remove(){}},
    append(...children){this.children.push(...children);},
    replaceChildren(...children){this.children=children;},replaceChild(next,prev){this.children[this.children.indexOf(prev)]=next;},setAttribute(){},
    addEventListener(key,fn){(this.events??={})[key]=fn;},focus(){document.activeElement=this;}};}
  const document={getElementById:id=>nodes[id]??=el(),createElement:el,createElementNS:el,addEventListener(){}};
  const mp={events:{add:(key,fn)=>handlers[key]=fn},trigger:(...args)=>sent.push(args)};
  vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/inventory/app.js'),'utf8'),{document,window:{mp}});
  return {document,nodes,sent,state:state=>handlers['regal:inventoryUI:state'](JSON.stringify(state)),listen:()=>handlers['regal:inventoryUI:thirst']};
}
const water={slot:8,item:'water',label:'Вода',quantity:2};
const other={slot:9,item:'bandage',label:'Вода',quantity:2};
const ready=(p,state={})=>p.state({status:'ready',items:[water,other],version:'2',canMove:true,canDrink:true,thirst:65,...state});

test('only server-supported water slots show drink; full thirst disables with reason',()=>{
  const p=page();ready(p);
  assert.equal(p.nodes.drink.hidden,false);
  assert.equal(p.nodes.drink.disabled,false);
  ready(p,{thirst:100});
  assert.equal(p.nodes.drink.hidden,false);
  assert.equal(p.nodes.drink.disabled,true);
  assert.match(p.nodes['drink-reason'].textContent,/Утолена/i);
  for(const snapshot of [{thirst:-1},{thirst:101},{thirst:'20'},{version:null},{canDrink:false},{items:[other]}]){
    ready(p,snapshot);
    assert.equal(p.nodes.drink.hidden,true);
    p.nodes.drink.events.click();
  }
  assert.equal(p.sent.length,1);
});

test('drink sends exactly one slot/revision without optimistic quantity updates and survives stale state',()=>{
  const p=page();ready(p);p.nodes.drink.focus();
  p.nodes.drink.events.click();
  p.nodes.drink.events.click();
  assert.deepEqual(p.sent.slice(1),[['regal:inventoryUI:drink','2',8]]);
  assert.equal(p.nodes.drink.disabled,true);
  assert.equal(p.nodes['detail-quantity'].textContent,'Количество: 2');
  ready(p,{version:'3',outcome:'stale'});
  assert.match(p.nodes.status.textContent,/изменился/i);
  assert.equal(p.nodes.drink.disabled,false);
  p.nodes.drink.events.click();
  assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:drink','3',8]);
  ready(p,{version:'4',thirst:100,outcome:'drank',items:[{...water,quantity:1},other]});
  assert.equal(p.nodes['inventory-feedback'].hidden,true);
  assert.equal(p.nodes.status.textContent,'');
  assert.equal(p.nodes['detail-quantity'].textContent,'Количество: 1');
  assert.equal(p.nodes.drink.disabled,true);
});

test('client forwards a bounded revisioned request through its existing single-flight gate',()=>{
 const handlers={},sent=[],seen=[];
 const mp={events:{add:(key,fn)=>handlers[key]=fn,callRemote:(...args)=>sent.push(args)},gui:{cursor:{visible:false,show(){}}},
  browsers:{new:()=>({call:(...args)=>seen.push(args),destroy(){}})}};
 install(mp);
 handlers['regal:inventory:open']();
 handlers['regal:inventoryUI:ready']();
 const read=sent.at(-1);
 handlers['regal:inventory:state'](JSON.stringify({requestId:read[1],status:'ready',items:[],canDrink:true,thirst:65}));
 const drink=handlers['regal:inventoryUI:drink'];
 drink('02',8);drink('2',0);drink('2',101);drink('2','8');assert.equal(sent.length,1);
 drink('2',8);drink('2',8);
 assert.equal(sent.length,2);
 assert.match(sent[1][1],/^i[\da-z]+_/);
 assert.deepEqual([sent[1][0],...sent[1].slice(2)],['regal:inventory:drink','2',8]);
 handlers['regal:inventory:state'](JSON.stringify({requestId:sent[1][1],status:'ready',items:[],outcome:'drank',thirst:100}));
 assert.equal(JSON.parse(seen.at(-1)[1]).thirst,100);
});

test('unsolicited authoritative thirst only updates the action and preserves focus, selection and pending',()=>{
  const p=page();ready(p);
  const event=p.listen();
  const cell=p.nodes.slots.children[7];
  cell.focus();cell.events.focus();cell.events.click();
  event(100);
  assert.equal(p.nodes.drink.disabled,true);
  assert.equal(p.nodes.slots.children[7],cell);
  assert.equal(p.document.activeElement,cell);
  event('67');assert.equal(p.nodes.drink.disabled,true);
  event(67);assert.equal(p.nodes.drink.disabled,false);
  p.nodes.drink.events.click();event(65);
  assert.equal(p.nodes.drink.disabled,true);
  assert.equal(p.nodes['detail-quantity'].textContent,'Количество: 2');
  assert.equal(p.sent.length,2);
  ready(p,{canDrink:false});event(67);assert.equal(p.nodes.drink.hidden,true);
});
