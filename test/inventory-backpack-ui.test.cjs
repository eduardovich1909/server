'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const install=require('../client_packages/regal/inventory-client');

function page(){
  const nodes={},handlers={},sent=[];
  function el(){return {hidden:false,textContent:'',children:[],classList:{add(){},remove(){},toggle(){}},
    append(...children){this.children.push(...children);},
    replaceChildren(...children){this.children=children;},replaceChild(next,prev){this.children[this.children.indexOf(prev)]=next;},setAttribute(){},
    addEventListener(key,fn){(this.events??={})[key]=fn;},focus(){document.activeElement=this;}};}
  const document={body:el(),getElementById:id=>nodes[id]??=el(),createElement:el,createElementNS:el,addEventListener(){}};
  const mp={events:{add:(key,fn)=>handlers[key]=fn},trigger:(...args)=>sent.push(args)};
  vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/inventory/app.js'),'utf8'),{document,window:{mp}});
  return {document,nodes,sent,state:state=>handlers['regal:inventoryUI:state'](JSON.stringify(state))};
}
const bag={slot:1,item:'field_backpack',label:'Полевой рюкзак',quantity:1};
const water={slot:2,item:'water',label:'Вода',quantity:1};
const ready=(p,state={})=>p.state({status:'ready',items:[bag,water],version:'2',canMove:true,canDrink:true,thirst:65,...state});
const action=(p,id,n,key,event={})=>p.nodes[id].children[n-1].events[key]?.({preventDefault(){},...event});

test('server flag gates claim and wear; backpack has no slots until confirmed',()=>{
 const p=page();ready(p);
 assert.equal(p.nodes['backpack-panel'].hidden,true);
 assert.equal(p.nodes['wear-bag'].hidden,true);
 assert.equal(p.nodes['claim-bag'].hidden,true);
 ready(p,{canBackpack:true,backpack:{equipped:false,items:[],claimAvailable:true}});
 assert.equal(p.nodes['claim-bag'].hidden,false);
 p.nodes['claim-bag'].events.click();p.nodes['claim-bag'].events.click();
 assert.deepEqual(p.sent.slice(1),[['regal:inventoryUI:claimBag']]);
 ready(p,{canBackpack:true,backpack:{equipped:false,items:[]},outcome:'granted'});
 assert.equal(p.nodes['claim-bag'].hidden,true);
 assert.equal(p.nodes['wear-bag'].hidden,false);
 p.nodes['wear-bag'].events.click();
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:wear','2',1]);
 assert.equal(p.nodes['backpack-panel'].hidden,true);
 ready(p,{canBackpack:true,backpack:{equipped:true,items:[]},items:[water],version:'3',outcome:'equipped'});
 assert.equal(p.nodes['backpack-panel'].hidden,false);
 assert.equal(p.nodes['bag-slots'].children.length,30);
 assert.equal(p.nodes.slots.children.length,100);
 p.nodes['stow-bag'].events.click();
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:stow','3',1]);
 assert.equal(p.nodes['backpack-panel'].hidden,false);
 assert.equal(p.nodes.status.textContent,'');
 assert.equal(p.nodes['inventory-feedback'].hidden,true);
 ready(p,{canBackpack:true,backpack:{equipped:false,items:[]},version:'4',outcome:'stowed'});
 assert.equal(p.nodes.status.textContent,'');
 assert.equal(p.nodes['backpack-panel'].hidden,true);
 ready(p,{canBackpack:true,backpack:{equipped:true,items:[water]},version:'5',outcome:'not_empty'});
 assert.match(p.nodes.status.textContent,/освободите/i);
 assert.equal(p.nodes['inventory-feedback'].hidden,false);
});
test('atomic cross-grid keyboard and drag moves, cannot nest bags or remove a full one',()=>{
 const p=page();ready(p,{canBackpack:true,backpack:{equipped:true,items:[{...water,slot:30}]}});
 assert.equal(p.nodes['stow-bag'].disabled,true);
 action(p,'slots',1,'click');action(p,'bag-slots',1,'click');
 assert.deepEqual(p.sent,[['regal:inventoryUI:ready']]);
 action(p,'slots',2,'click');action(p,'bag-slots',1,'click');
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:bagMove','2','personal',2,'backpack',1]);
 assert.equal(p.nodes['bag-count'].textContent,'1 / 30');
 ready(p,{canBackpack:true,version:'3',items:[bag],backpack:{equipped:true,items:[{...water,slot:1}]}});
 action(p,'bag-slots',1,'dragstart');action(p,'slots',2,'drop');
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:bagMove','3','backpack',1,'personal',2]);
});
test('bridge validates action arguments, bag limits, and uses request IDs',()=>{
 const handlers={},sent=[];
 const mp={events:{add:(key,fn)=>handlers[key]=fn,callRemote:(...args)=>sent.push(args)},gui:{cursor:{visible:false,show(){}}},
  browsers:{new:()=>({call(){},destroy(){}})}};
 install(mp);handlers['regal:inventory:open']();handlers['regal:inventoryUI:ready']();
 const ack=()=>handlers['regal:inventory:state'](JSON.stringify({requestId:sent.at(-1)[1],status:'ready',items:[]}));
 ack();
 const invoke=(action,...args)=>handlers['regal:inventoryUI:'+action](...args);
 invoke('bagMove','2','backpack',31,'personal',1);
 invoke('bagMove','2','unknown',1,'personal',1);
 invoke('wear','02',1);invoke('stow','2','100');invoke('claimBag',1);
 assert.equal(sent.length,1);
 for(const [suffix,...args] of [['claimBag'],['wear','2',1],['stow','2',100],['bagMove','2','backpack',30,'personal',100]]){
   invoke(suffix,...args);
   assert.deepEqual([sent.at(-1)[0],...sent.at(-1).slice(2)],['regal:inventory:'+suffix,...args]);ack();
 }
 handlers['regal:inventoryUI:close']();
});
test('the backpack flag allows independent transfers but does not enable personal-only moves',()=>{
 const p=page();ready(p,{items:[water],canMove:undefined,canBackpack:true,backpack:{equipped:true,items:[]}});
 action(p,'slots',2,'click');action(p,'slots',3,'click');
 assert.deepEqual(p.sent,[['regal:inventoryUI:ready']]);
 action(p,'bag-slots',1,'click');
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:bagMove','2','personal',2,'backpack',1]);
 ready(p,{items:[],canMove:false,canBackpack:true,version:'3',backpack:{equipped:true,items:[{...water,slot:1}]}});
 action(p,'bag-slots',1,'dragstart');action(p,'slots',2,'drop');
 assert.deepEqual(p.sent.at(-1),['regal:inventoryUI:bagMove','3','backpack',1,'personal',2]);
});
