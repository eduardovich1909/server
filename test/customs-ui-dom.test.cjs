'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const V=require('../client_packages/regal/customs/view'),{snapshot,quote}=require('./customs-ui-view.test.cjs');
function dom(){
  const e={},handlers={},sent=[];let time=1000,tick;
  function element(){return {children:[],listeners:{},hidden:false,textContent:'',style:{setProperty(){}},classList:{toggle(){}},append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}};}
  const document={getElementById(id){return e[id]||(e[id]=element());},createElement:element,addEventListener(){}};
  document.getElementById('stage').hidden=true;
  const mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)},window={RegalCustomsView:V,mp,addEventListener(){}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/customs/app.js'),'utf8'),{window,mp,document,innerWidth:1920,innerHeight:1080,setInterval:fn=>tick=fn,Date:{now:()=>time}});
  return {e,handlers,sent,advance:n=>{time+=n;tick();}};
}
const ns='regal:customsUI:',g='a'.repeat(32),state=(h,kind,revision,extra={},gen=g)=>h[ns+'state'](gen,JSON.stringify({kind,revision:String(revision),...extra}));
test('bound A2 browser selects only actual options, exact quote intent, inert installation and expiry read only',()=>{
 const f=dom(),{e,handlers:h,sent}=f;
 state(h,'ready',1,{snapshot});assert.equal(e.stage.hidden,true);h[ns+'bind'](g);
 state(h,'ready',1,{snapshot},'b'.repeat(32));assert.equal(e.stage.hidden,true);
 state(h,'ready',1,{snapshot});assert.equal(e.stage.hidden,false);assert.equal(e.options.children.length,4);assert.equal(e.options.children[3].disabled,true);
 e.options.children[2].click();assert.equal(e.summary.hidden,false);assert.equal(e['summary-total'].textContent,'—');assert.equal(sent.length,1);
 e.options.children[3].click();assert.equal(sent.length,1);
 e.options.children[1].click();assert.deepEqual(sent[1],[ns+'command',g,'1','estimate','engine','level1']);
 state(h,'estimating',2);state(h,'estimated',3,{snapshot,quote:{...quote,price:'26'}});assert.equal(e.status.hidden,false);
 state(h,'estimated',4,{snapshot,quote});assert.equal(e.expanded.hidden,false);assert.equal(e['estimate-total'].textContent,'$25');assert.equal(e['estimate-install'].disabled,true);
 e['estimate-install'].click();assert.equal(sent.length,2);f.advance(24001);assert.equal(e.expanded.hidden,true);assert.equal(e['status-title'].textContent,'Условия изменились');
 e['status-action'].click();assert.deepEqual(sent[2],[ns+'command',g,'2','refresh']);
});
test('unsupported native/payment states, unsolicited quote and stale revision never display action',()=>{
 const {e,handlers:h,sent}=dom();h[ns+'bind'](g);
 state(h,'installing',1);assert.equal(e.stage.hidden,true);
 state(h,'estimated',2,{snapshot,quote});assert.equal(e.stage.hidden,true);
 state(h,'ready',3,{snapshot});e.options.children[1].click();state(h,'estimated',4,{snapshot,quote});
 e.cancel.click();assert.deepEqual(sent.at(-1),[ns+'command',g,'2','cancel']);
 state(h,'ready',5,{snapshot});state(h,'estimated',4,{snapshot,quote});assert.equal(e.expanded.hidden,true);
 e.close.click();state(h,'ready',6,{snapshot});assert.equal(e.stage.hidden,true);
});
test('actual nontechnical category and long labels remain exact; unknown cost does not issue estimate',()=>{
 const {e,handlers:h,sent}=dom(),s=JSON.parse(JSON.stringify(snapshot)),name='Деталь '.repeat(13).trim();
 s.categories[1].slots.push({key:'bumper',label:'Кузов · '+name.slice(0,80),available:true,installed:null,options:[{key:'part',label:name,available:true,price:null,affordable:null,canEstimate:false}]});
 h[ns+'bind'](g);state(h,'ready',1,{snapshot:s});
 e.categories.children[1].click();assert.equal(e.tabs.children.length,1);assert.equal(e.options.children[0].title,name);assert.equal(e.options.children[0]['aria-label'],name);
 e.options.children[0].click();assert.ok(e['summary-title'].textContent.endsWith(name));assert.equal(e['summary-install'].disabled,true);assert.equal(sent.length,1);
});
