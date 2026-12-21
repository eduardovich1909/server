'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'../client_packages/regal/inventory');
function page() {
  const nodes={},handlers={},events=[],sent=[];
  function el(){return {textContent:'',className:'',hidden:false,children:[],dataset:{},append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;},setAttribute(){},addEventListener(k,f){(this.events??={})[k]=f;},focus(){this.focused=true;}};}
  const document={getElementById:id=>nodes[id]??=el(),createElement:el,addEventListener:(k,f)=>events[k]=f};
  const mp={events:{add:(k,f)=>handlers[k]=f},trigger:(...a)=>sent.push(a)};
  vm.runInNewContext(fs.readFileSync(path.join(dir,'app.js'),'utf8'),{document,mp,window:{mp}});
  return {nodes,handlers,events,sent};
}
test('CEF renders 100 owned slots, empty and occupied states only from server data',()=>{
  const {nodes,handlers,sent}=page();const state=handlers['regal:inventoryUI:state'];
  assert.deepEqual(sent[0],['regal:inventoryUI:ready']);
  state(JSON.stringify({status:'ready',items:[]}));assert.equal(nodes.slots.children.length,100);assert.equal(nodes.count.textContent,'0 / 100');
  state(JSON.stringify({status:'ready',items:[{slot:100,item:'water',label:'Вода',quantity:2}]}));
  assert.equal(nodes.count.textContent,'1 / 100');assert.match(JSON.stringify(nodes.slots.children[99]),/Вода/);
  state(JSON.stringify({status:'ready',items:[{slot:120,item:'water',label:'Вода',quantity:2}]}));assert.equal(nodes.slots.hidden,true);assert.equal(nodes.retry.hidden,false);
  nodes.retry.events.click();assert.deepEqual(sent.at(-1),['regal:inventoryUI:retry']);
});
test('drag and keyboard move issue the same intention and wait for server confirmation',()=>{
  const {nodes,handlers,sent}=page();const state=handlers['regal:inventoryUI:state'];
  const ready=()=>state(JSON.stringify({status:'ready',items:[{slot:1,label:'Вода',quantity:2}],version:'2',canMove:true}));
  ready();assert.equal(nodes.transfer.hidden,false);nodes.slots.children[0].events.dragstart({});
  const target=nodes.slots.children[1];target.classList={remove(){}};target.events.drop({preventDefault(){}});
  assert.deepEqual(sent.at(-1),['regal:inventoryUI:move','2',1,2]);assert.equal(nodes.slots.hidden,true);
  ready();nodes.source.value='1';nodes.target.value='4';nodes.transfer.events.submit({preventDefault(){}});
  assert.deepEqual(sent.at(-1),['regal:inventoryUI:move','2',1,4]);assert.equal(nodes.slots.hidden,true);
  state(JSON.stringify({status:'ready',items:[{slot:4,label:'Вода',quantity:2}]}));assert.equal(nodes.transfer.hidden,true);assert.equal(nodes.slots.children[3].draggable,undefined);
});
