'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const V=require('../client_packages/regal/refuel/view'),{snapshot}=require('./refuel-view.test.cjs');
function dom(){
  const elements={},handlers={},sent=[];
  function element(){return {children:[],listeners:{},style:{values:{},setProperty(k,v){this.values[k]=v;}},classList:{toggle(){}},append(...a){this.children.push(...a);},setAttribute(k,v){this[k]=v;},addEventListener(k,v){this.listeners[k]=v;},click(){if(!this.disabled)this.listeners.click?.();}};}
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
  const q={revision:'1',type:'Regular',policyVersion:'v1',quantityMl:4000,pricePerLitre:'21',expectedCost:'84',remainingMs:24000};
  draw({kind:'quoted',snapshot,quote:{...q,expectedCost:'85'}});assert.equal(e.primary.disabled,true);
  draw({kind:'quoted',snapshot,quote:q});assert.equal(e.total.textContent,'$84');e.primary.click();e.primary.click();assert.deepEqual(sent[2],[ns+'command',g,'pay','1']);assert.equal(sent.length,3);
  draw({kind:'unknown',snapshot,quote:q});e.primary.click();assert.deepEqual(sent[3],[ns+'command',g,'recover','1']);
});
test('fresh bound page displays retained unknown with no station snapshot, recovery only',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32);
  h[ns+'bind'](g);h[ns+'state'](g,JSON.stringify({kind:'unknown',snapshot:null,quote:{revision:'1',type:'Regular',policyVersion:'v1',quantityMl:4000,pricePerLitre:'21',expectedCost:'84',remainingMs:0}}));
  assert.equal(e.panel.hidden,false);assert.equal(e.quantity.hidden,false);assert.equal(e.range.disabled,true);assert.ok(e.fuels.children.every(b=>b.disabled));
  e.primary.click();assert.deepEqual(sent[1],[ns+'command',g,'recover','1']);
});

test('range visual fraction follows exact discrete bounds and recommended label only follows trusted snapshot',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32),draw=d=>h[ns+'state'](g,JSON.stringify(d));
  h[ns+'bind'](g);draw({kind:'ready',snapshot});
  assert.equal(e.fuels.children[0].children[2].textContent,'Рекомендуется');
  assert.equal(e.fuels.children[1].children[2].textContent,'Бензин');
  e.fuels.children[0].click();assert.equal(e.range.style.values['--range-fill'],'0%');
  e.range.value=2000;e.range.listeners.input();assert.ok(Math.abs(parseFloat(e.range.style.values['--range-fill'])-100/3)<1e-9);
  assert.equal(e.range['aria-valuetext'],'2 л');e.sum.click();assert.equal(e.range['aria-valuetext'],'$42 за 2 л');
  e.range.value=4500;e.range.listeners.input();assert.ok(Math.abs(parseFloat(e.range.style.values['--range-fill'])-100/3)<1e-9);
  e.range.value=4000;e.range.listeners.input();assert.equal(e.range.style.values['--range-fill'],'100%');
  assert.deepEqual(sent,[[ns+'ready',g]]);
  draw({kind:'ready',snapshot:{...snapshot,vehicle:{...snapshot.vehicle,recommendedFuel:'Plus'},fuels:snapshot.fuels.map(f=>({...f,recommended:f.type==='Plus'}))}});
  assert.equal(e.fuels.children[0].children[2].textContent,'Бензин');assert.equal(e.fuels.children[1].children[2].textContent,'Рекомендуется');
  draw({kind:'opening'});assert.equal(e.fuels.children[1].children[2].textContent,'Бензин');
});
test('expired/stale quote cannot show payable amount or pay; explicit refresh/quote only',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32),q={revision:'1',type:'Regular',policyVersion:'v1',quantityMl:2000,pricePerLitre:'21',expectedCost:'42',remainingMs:0};
  h[ns+'bind'](g);h[ns+'state'](g,JSON.stringify({kind:'expired',snapshot,quote:q}));
  assert.equal(e.formula.textContent,'—');assert.equal(e.total.textContent,'—');assert.equal(e.primary.textContent,'Получить стоимость');
  e.primary.click();assert.deepEqual(sent[1],[ns+'command',g,'quote','Regular',2000]);
  h[ns+'state'](g,JSON.stringify({kind:'stale',snapshot,quote:q}));
  assert.equal(e.formula.textContent,'—');assert.equal(e.total.textContent,'—');e.primary.click();assert.deepEqual(sent[2],[ns+'command',g,'refresh']);
});
test('payment state labels and bounds do not imply a fresh payable quantity',()=>{
  const {elements:e,handlers:h}=dom(),ns='regal:refuelUI:',g='a'.repeat(32),q={revision:'1',type:'Regular',policyVersion:'v1',quantityMl:2000,pricePerLitre:'21',expectedCost:'42',remainingMs:0};
  h[ns+'bind'](g);const draw=(kind,extra={})=>h[ns+'state'](g,JSON.stringify({kind,snapshot,quote:q,...extra}));
  draw('insufficient');assert.equal(e['total-label'].textContent,'Сумма запроса');
  draw('paying');assert.equal(e['total-label'].textContent,'Сумма запроса');assert.equal(e.primary.textContent,'Проверяем оплату…');assert.equal(e.primary.disabled,true);
  draw('capacity');assert.equal(e.amount.textContent,'—');assert.equal(e.formula.textContent,'—');assert.equal(e.total.textContent,'—');assert.equal(e.min.textContent,'—');assert.equal(e.max.textContent,'—');assert.equal(e.range.disabled,true);
  draw('unknown');assert.equal(e['total-label'].textContent,'Сумма запроса');assert.equal(e.total.textContent,'$42');assert.equal(e.min.textContent,'—');assert.equal(e.max.textContent,'—');assert.equal(e.range.style.values['--range-fill'],'0%');
  draw('settled',{receipt:{type:'Regular',policyVersion:'v1',quantityMl:2000,pricePerLitre:'21',cost:'42',capacityMl:5000,remainingMl:2500,balanceAfter:'58'}});assert.equal(e['amount-label'].textContent,'Заправлено');assert.equal(e.amount.textContent,'2 л');assert.equal(e['total-label'].textContent,'Списано наличными');assert.equal(e.min.textContent,'—');assert.equal(e.max.textContent,'—');
  const full={...snapshot,tank:{...snapshot.tank,remainingMl:5000},fuels:snapshot.fuels.map(f=>f.type==='Regular'?{...f,canQuote:false,bounds:{headroomMl:0,stepMl:1000,maxQuantityMl:0,maxCost:'0',full:false}}:f)};
  draw('ready',{snapshot:full,quote:null});e.fuels.children[0].click();assert.equal(e.primary.textContent,'Бак заполнен');assert.equal(e.primary.disabled,true);
});
test('historical reconnect receipt has no current tank or payable amount, explicit refresh only',()=>{
  const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32),quote={revision:'1',type:'Regular',policyVersion:'v1',quantityMl:2000,pricePerLitre:'21',expectedCost:'42',remainingMs:0};
  h[ns+'bind'](g);const draw=(kind,extra={})=>h[ns+'state'](g,JSON.stringify({kind,snapshot:null,quote,...extra}));
  draw('unknown');assert.equal(e.total.textContent,'$42');assert.equal(e.capacity.textContent,'—');
  e.primary.click();assert.deepEqual(sent.at(-1),[ns+'command',g,'recover','1']);
  draw('settled',{historical:true,receipt:{type:'Regular',policyVersion:'v1',quantityMl:2000,pricePerLitre:'21',cost:'42',capacityMl:5000,remainingMl:2500,balanceAfter:'58'}});
  assert.equal(e.capacity.textContent,'—');assert.equal(e['fuel-level']['stroke-dasharray'],'0 100');assert.equal(e.message.textContent,'Историческая квитанция');assert.equal(e['total-label'].textContent,'Списано наличными');
  e.primary.click();assert.deepEqual(sent.at(-1),[ns+'command',g,'refresh']);
  draw('rejected',{historical:true});assert.equal(e.min.textContent,'—');assert.equal(e.max.textContent,'—');assert.equal(e['limit-label'].textContent,'—');assert.equal(e['total-label'].textContent,'Сумма запроса');assert.equal(e.message.textContent,'Оплата отклонена');assert.equal(e.primary.textContent,'Обновить данные');
});
test('old-policy tank keeps actual semicircle and capacity, rejects mismatched payable state and disables fuel choice',()=>{
 const {elements:e,handlers:h,sent}=dom(),ns='regal:refuelUI:',g='a'.repeat(32);
 h[ns+'bind'](g);
 const old={...snapshot,quotePolicyVersion:'v2',fuels:snapshot.fuels.map(f=>({...f,canQuote:false,bounds:null}))};
 const draw=d=>h[ns+'state'](g,JSON.stringify(d));
 draw({kind:'ready',snapshot:old});assert.equal(e.panel.hidden,false);assert.equal(e.capacity.textContent,'5 л');
 assert.equal(e['fuel-level']['stroke-dasharray'],'10 100');assert.ok(e.fuels.children.every(b=>b.disabled));
 e.fuels.children[0].click();assert.equal(e.quantity.hidden,true);
 draw({kind:'quoted',snapshot:old,quote:{revision:'1',type:'Regular',policyVersion:'v1',quantityMl:4000,pricePerLitre:'21',expectedCost:'84',remainingMs:24000}});
 assert.equal(e.quantity.hidden,true);assert.deepEqual(sent,[[ns+'ready',g]]);
});
