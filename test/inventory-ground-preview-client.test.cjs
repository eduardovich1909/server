'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const install=require('../client_packages/regal/inventory-client');
const ns='regal:inventory:',ui='regal:inventoryUI:';
const unavailable={mode:'preview',status:'unavailable'};
const preview=items=>({mode:'preview',status:'ready',items});
const item={viewSlot:1,item:'water',label:'Вода',quantity:2};
const personal={slot:1,item:'water',label:'Вода',quantity:1};
function bridge(){
 const handlers={},remote=[],delivered=[],focus=[],keys={},local={isTypingInTextChat:false};let visible=false,destroyed=0;
 const mp={players:{local},game:{ui:{isPauseMenuActive:()=>false}},keys:{bind:(k,_down,f)=>keys[k]=f},
  events:{add:(k,f)=>handlers[k]=f,callRemote:(...args)=>remote.push(args)},gui:{cursor:{get visible(){return visible;},show(_freeze,v){visible=v;}}},
  browsers:{new:()=>({destroy(){destroyed++;},call:(k,v)=>{if(k===ui+'state')delivered.push(JSON.parse(v));}})}};
 install(mp,(...a)=>focus.push(a),()=>false);
 const open=(...args)=>{handlers[ns+'open'](...args);handlers[ui+'ready']();};
 const state=(ground,key=remote.at(-1)[1],extra={})=>handlers[ns+'state'](JSON.stringify({requestId:key,status:'ready',items:[personal],ground,...extra}));
 return {handlers,remote,delivered,focus,open,state,local,keys,visible:()=>visible,destroyed:()=>destroyed,close:()=>handlers[ui+'close']()};
}
test('explicit preview announces readonly DTO, never forwards pick/drop, closes exact inventory scope',()=>{
 const f=bridge();f.open('preview');f.state(preview([item]));
 assert.deepEqual(f.delivered.at(-1).ground,preview([item]));
 f.handlers[ui+'groundDrop']('1',1);f.handlers[ui+'groundPick']('1',1,'7');
 assert.deepEqual(f.remote.map(x=>x[0]),[ns+'read']);
 f.close();assert.deepEqual(f.remote.map(x=>x[0]),[ns+'read',ns+'close']);
 assert.deepEqual(f.focus,[['inventory',true],['inventory',false]]);
});
test('preview malformed, missing or legacy transfer data becomes unavailable and never leaks private fields',()=>{
 for(const raw of [undefined,{status:'ready',items:[]},preview([{...item,dropId:'7'}]),preview([{...item,x:1}]),{...unavailable,items:[]},{...preview([]),canTransfer:true}]){
  const f=bridge();try{f.open('preview');f.state(raw);assert.deepEqual(f.delivered.at(-1).ground,unavailable);}
  finally{f.close();}
 }
});
test('ordinary or transfer capability cannot consume a preview status, malformed multi-arg open never grants ground actions',()=>{
 for(const args of [[],[true],[true,'preview'],['preview',true]]){
  const f=bridge();try{
   f.open(...args);f.state({mode:'preview',status:'ready',items:[{...item,dropId:'7'}]},undefined,{version:'1'});
   assert.notEqual(f.delivered.at(-1).ground?.mode,'preview');
   f.handlers[ui+'groundDrop']('1',1);f.handlers[ui+'groundPick']('1',1,'7');
   assert.deepEqual(f.remote.map(x=>x[0]),[ns+'read']);
  }finally{f.close();}
 }
});
function page(){
 const nodes={},handlers={},sent=[];
 function el(tag='div'){return {tag,hidden:false,disabled:false,draggable:false,textContent:'',children:[],attrs:{},events:{},classList:{add(){},remove(){},toggle(){}},
  append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;},replaceChild(n,p){this.children[this.children.indexOf(p)]=n;},
  setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,v){this.events[k]=v;},focus(){document.activeElement=this;}};}
 const document={body:el(),getElementById:id=>nodes[id]??=el(),createElement:el,createElementNS:(_ns,tag)=>el(tag),addEventListener(){}};
 const mp={events:{add:(k,f)=>handlers[k]=f},trigger:(...args)=>sent.push(args)};
 const context={document,window:{mp}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/inventory/ground-preview-wire.js'),'utf8'),context);
 vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/inventory/app.js'),'utf8'),context);
 const state=ground=>handlers[ui+'state'](JSON.stringify({status:'ready',items:[personal],version:'2',canMove:true,canBackpack:true,backpack:{equipped:true,items:[]},ground}));
 return {nodes,handlers,sent,state};
}
test('approved Nearby B layout renders actual preview and confirmed zero; cells are inert and write actions absent',()=>{
 const p=page();p.state(preview([item]));
 assert.equal(p.nodes['ground-panel'].hidden,false);assert.equal(p.nodes['ground-count'].textContent,'1 / 30');
 assert.equal(p.nodes.slots.children.length,100);assert.equal(p.nodes['bag-slots'].children.length,30);
 const cells=p.nodes['ground-slots'].children;assert.equal(cells.length,30);
 assert.equal(cells[0].draggable,false);assert.equal(cells[0].events.dragstart,undefined);assert.equal(cells[0].events.click,undefined);
 assert.equal(p.nodes['pick-ground'].hidden,true);assert.equal(p.nodes['drop-ground'].hidden,true);
 assert.equal(p.nodes['pick-ground'].disabled,true);assert.equal(p.nodes['drop-ground'].disabled,true);
 p.nodes.slots.children[0].events.click();p.nodes['pick-ground'].events.click();p.nodes['drop-ground'].events.click();
 assert.equal(p.sent.some(x=>/ground(Pick|Drop)$/.test(x[0])),false);
 p.state(preview([]));assert.equal(p.nodes['ground-count'].textContent,'0 / 30');assert.equal(p.nodes['ground-name'].textContent,'Рядом ничего нет');
});
test('preview unavailable, malformed, refresh and attempted legacy downgrade never show false zero or transfer controls',()=>{
 const p=page();p.state(preview([item]));p.handlers[ui+'refreshing']('{}');
 assert.equal(p.nodes['ground-count'].textContent,'— / 30');
 for(const raw of [unavailable,preview([{...item,dropId:'7'}]),{status:'ready',items:[{dropId:'7',item:'water',label:'Вода',quantity:1}]}]){
  p.state(raw);assert.equal(p.nodes['ground-panel'].hidden,false);assert.equal(p.nodes['ground-count'].textContent,'— / 30');
  assert.equal(p.nodes['ground-name'].textContent,'Окружение недоступно');
  assert.equal(p.nodes['ground-slots'].children.length,30);assert.equal(p.nodes['ground-slots'].children[0].attrs['aria-label'],'Окружение, данные недоступны');
  assert.equal(p.nodes['pick-ground'].hidden,true);assert.equal(p.nodes['drop-ground'].hidden,true);
 }
});
test('preview selected-character switch, native death and close suppress old correlated frames without reviving capability',()=>{
 const f=bridge();
 f.handlers['regal:characters:state'](JSON.stringify({status:'selected',characterId:'1'}));
 f.open('preview');const old=f.remote.at(-1)[1];
 f.handlers['regal:characters:state'](JSON.stringify({status:'selected',characterId:'1'}));
 assert.deepEqual(f.remote.map(x=>x[0]),[ns+'read']);
 f.handlers['regal:characters:state'](JSON.stringify({status:'selected',characterId:'2'}));
 assert.deepEqual(f.remote.map(x=>x[0]),[ns+'read',ns+'close']);
 f.open('preview');f.state(preview([item]),old);assert.equal(f.delivered.length,0);
 f.state(preview([]));assert.deepEqual(f.delivered.at(-1).ground,preview([]));
 f.handlers.playerDeath();assert.equal(f.remote.at(-1)[0],ns+'close');
});
test('client and server validate the same wire and never retain raw identifiers or transfer authority',()=>{
 const {validate}=require('../client_packages/regal/inventory/ground-preview-wire');
 const {validateNearbyPreview}=require('../packages/rp/inventory/ground-preview');
 for(const raw of [preview([item]),preview([]),unavailable,{...unavailable,items:[]},preview([{...item,dropId:'7'}]),
  preview([{...item,owner:'hidden'}]),preview([{...item,viewSlot:2}]),preview([{...item,item:'delivery_parcel'}]),preview([{...item,label:'bad\nlabel'}]),
  preview(Array.from({length:31},(_,i)=>({...item,viewSlot:i+1})))])
   assert.deepEqual(validate(raw),validateNearbyPreview(raw));
});
test('normal personal move remains available while pending preview invalidates its last read',()=>{
 const p=page();p.state(preview([item]));
 p.nodes.slots.children[0].events.click();p.nodes.slots.children[1].events.click();
 assert.deepEqual(p.sent.at(-1),[ui+'move','2',1,2]);
 assert.equal(p.nodes['ground-count'].textContent,'— / 30');
 p.state(preview([item]));assert.equal(p.nodes['ground-count'].textContent,'1 / 30');
 assert.equal(p.sent.some(x=>/ground(Pick|Drop)$/.test(x[0])),false);
});
test('ordinary inventory exact selected character/epoch transition closes old CEF and discards pending old frames',()=>{
 const f=bridge(),select=(id,epoch)=>f.handlers['regal:characters:state'](JSON.stringify({status:'selected',characterId:id,backpackVisualEpoch:epoch}));
 const first='a'.repeat(32),second='b'.repeat(32);select('1',first);f.open();
 f.state(undefined,undefined,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});
 assert.equal(f.delivered.at(-1).backpack.equipped,true);
 f.handlers[ui+'move']('1',1,2);const old=f.remote.at(-1)[1];assert.equal(f.remote.at(-1)[0],ns+'move');
 select('1',first);f.handlers['regal:characters:state'](JSON.stringify({status:'error',message:'Слишком часто.'}));
 assert.deepEqual(f.focus,[['inventory',true]]);
 select('1',second);assert.deepEqual(f.focus,[['inventory',true],['inventory',false]]);
 f.state(undefined,old,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});assert.equal(f.delivered.length,1);
 f.open();const fresh=f.remote.at(-1)[1];assert.notEqual(fresh,old);
 f.state(undefined,old,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});assert.equal(f.delivered.length,1);
 f.state(undefined,fresh,{version:'2',canBackpack:true,backpack:{equipped:false,items:[]}});assert.equal(f.delivered.at(-1).backpack.equipped,false);
 select('2',second);assert.deepEqual(f.focus.at(-1),['inventory',false]);
 assert.equal(f.remote.some(a=>a[0]===ns+'close'),false);
});

test('exact local death/spawn retires all inventory modes; foreign events do not and fresh I reads after respawn',()=>{
 for(const args of [[],[true],['preview']]){
  const f=bridge();f.handlers['regal:characters:state'](JSON.stringify({status:'selected',characterId:'12',backpackVisualEpoch:'a'.repeat(32)}));
  f.open(...args);f.state(args[0]==='preview'?preview([]):undefined,undefined,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});
  f.handlers[ui+'move']('1',1,2);const old=f.remote.at(-1)[1];
  f.handlers.playerDeath({});f.handlers.playerSpawn({});assert.equal(f.destroyed(),0);assert.equal(f.visible(),true);
  f.handlers.playerDeath(f.local);assert.equal(f.destroyed(),1);assert.equal(f.visible(),false);
  f.handlers.playerSpawn(f.local);f.handlers.playerDeath(f.local);assert.equal(f.destroyed(),1);
  f.state(undefined,old,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});assert.equal(f.delivered.length,1);
  f.keys[0x49]();assert.deepEqual(f.remote.at(-1),[ns+'requestOpen']);assert.equal(f.visible(),false);
  f.open(...args);const fresh=f.remote.at(-1)[1];assert.notEqual(fresh,old);
  f.state(undefined,old,{version:'1',canBackpack:true,backpack:{equipped:true,items:[]}});assert.equal(f.delivered.length,1);
  f.state(args[0]==='preview'?preview([]):undefined,fresh,{version:'2',canBackpack:true,backpack:{equipped:false,items:[]}});assert.equal(f.delivered.at(-1).backpack.equipped,false);
  f.handlers.playerSpawn(f.local);assert.equal(f.destroyed(),2);assert.equal(f.visible(),false);
  assert.equal(f.remote.filter(a=>a[0]===ns+'close').length,args.length?2:0);
 }
});
