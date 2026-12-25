'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const V=require('../client_packages/regal/refuel/view'),{snapshot}=require('./refuel-view.test.cjs');
function dom(){
  const elements={},handlers={},sent=[];
  function element(){return {children:[],listeners:{},style:{setProperty(){}},classList:{toggle(){}},append(...a){this.children.push(...a);},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}};}
  const document={getElementById(id){return elements[id]||(elements[id]=element());},createElement:element,addEventListener(){}};
  document.getElementById('panel').hidden=true;document.getElementById('quantity').hidden=true;
  const mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)};
  const window={RegalRefuelView:V,mp,addEventListener(){}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../client_packages/regal/refuel/app.js'),'utf8'),{window,mp,document,innerWidth:1920,innerHeight:1080,setInterval(){},Date:{now:()=>1000}});
  return {elements,handlers,sent};
}
test('DOM: only bound generation reveals UI, quantity opens on valid click; no direct pay before quote',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32),draw=(d,id=g)=>h[ns+'state'](id,JSON.stringify(d));
  draw({kind:'ready',snapshot});assert.equal(e.panel.hidden,true);
  h[ns+'bind'](g);draw({kind:'ready',snapshot},'b'.repeat(32));assert.equal(e.panel.hidden,true);
  draw({kind:'ready',snapshot});assert.equal(e.panel.hidden,false);assert.equal(e.quantity.hidden,true);
  e.fuels.children[4].click();assert.equal(e.quantity.hidden,true);
  e.fuels.children[0].click();assert.equal(e.quantity.hidden,false);assert.equal(e.range.max,4000);assert.equal(e.full.disabled,true);
  e.range.value=4000;e.range.listeners.input();e.primary.click();e.primary.click();
  assert.deepEqual(sent[1],[ns+'command',g,'quote','Regular',4000]);assert.equal(sent.length,2);
  const q={revision:'1',type:'Regular',quantityMl:4000,pricePerLitre:'21',expectedCost:'84',remainingMs:24000};
  draw({kind:'quoted',snapshot,quote:{...q,expectedCost:'85'}});assert.equal(e.primary.disabled,true);
  draw({kind:'quoted',snapshot,quote:q});assert.equal(e.total.textContent,'$84');e.primary.click();e.primary.click();assert.deepEqual(sent[2],[ns+'command',g,'pay','1']);assert.equal(sent.length,3);
  draw({kind:'unknown',snapshot,quote:q});e.primary.click();assert.deepEqual(sent[3],[ns+'command',g,'recover','1']);
});
test('fresh bound page displays retained unknown with no station snapshot, recovery only',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32);
  h[ns+'bind'](g);h[ns+'state'](g,JSON.stringify({kind:'unknown',snapshot:null,quote:{revision:'1',type:'Regular',quantityMl:4000,pricePerLitre:'21',expectedCost:'84',remainingMs:0}}));
  assert.equal(e.panel.hidden,false);assert.equal(e.quantity.hidden,false);assert.equal(e.range.disabled,true);assert.ok(e.fuels.children.every(b=>b.disabled));
  e.primary.click();assert.deepEqual(sent[1],[ns+'command',g,'recover','1']);
});
