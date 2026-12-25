'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../client_packages/regal/dealer');
const ns='regal:dealerUI:',g='a'.repeat(32);
const offers={kind:'offers',dealerId:'premium',balance:'1000',remainingMs:27000,offers:[
  {model:'blista',label:'Blista',price:'100'},{model:'futo',label:'Futo',price:'200'},{model:'sultan',label:'Sultan',price:'300'}]};
const receipt={vehicle:{id:'3',model:'blista',label:'Blista'},price:'100',balanceAfter:'900'};
function fixture(){
  const handlers={},sent=[],html=fs.readFileSync(path.join(root,'index.html'),'utf8'),nodes=new Map();
  let document;
  function element(id){
    const classes=new Set(),listeners={};return {id,hidden:true,disabled:false,textContent:'',children:[],className:'',
      classList:{toggle:(k,v)=>v?classes.add(k):classes.delete(k),contains:k=>classes.has(k)},
      addEventListener:(k,f)=>listeners[k]=f,click:()=>listeners.click?.(),focus(){document.activeElement=this;},
      contains:n=>n===nodes.get('zoom-in')||n===nodes.get('zoom-out')||n===nodes.get('rotate-left')||n===nodes.get('rotate-right'),
      replaceChildren(){this.children=[];},appendChild(n){this.children.push(n);},closest:()=>null};
  }
  for(const [,id] of html.matchAll(/id="([^"]+)"/g))nodes.set(id,element(id));
  document={body:{},activeElement:null,getElementById:id=>nodes.get(id),createElement:type=>element(type),addEventListener:()=>{}};
  document.activeElement=document.body;
  const window={mp:{events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)},setInterval:()=>1,clearInterval:()=>{}};
  const context=vm.createContext({window,document,Date:{now:()=>100},console});
  for(const file of ['view.js','app.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context);
  handlers[ns+'bind'](g);
  return {n:id=>nodes.get(id),sent,draw:d=>handlers[ns+'state'](g,JSON.stringify(d)),status:d=>handlers[ns+'previewStatus'](g,JSON.stringify(d))};
}
test('B4 CEF presentation only shows current model and actual cash; distinct confirmation and active preview',()=>{
  const f=fixture();f.draw(offers);
  assert.equal(f.n('vehicle').textContent,'Blista');assert.equal(f.n('balance').textContent,'Наличные: $1 000');
  assert.equal(f.n('price').textContent,'$100');assert.equal(f.n('dots').children.length,3);
  assert.equal(f.n('dots').children[0].src,'assets/dot-active.svg');assert.equal(f.n('preview-controls').hidden,true);
  f.status({selectionId:'1',model:'blista',zoom:50});assert.equal(f.n('preview-controls').hidden,false);
  f.n('next').click();assert.equal(f.n('vehicle').textContent,'Futo');assert.equal(f.n('preview-controls').hidden,true);
  f.n('prev').click();f.n('primary').click();
  assert.equal(f.n('selection').hidden,false);assert.equal(f.n('prev').disabled,true);assert.equal(f.n('specs').hidden,true);
  assert.equal(f.n('primary').textContent,'Купить за наличные');assert.equal(f.sent.filter(a=>a[0]===ns+'command').length,0);
  f.n('primary').click();f.n('primary').click();assert.equal(f.sent.filter(a=>a[0]===ns+'command').length,1);
  assert.equal(f.n('primary').hidden,true);
});
test('unknown, previous receipt and acknowledgement use distinct authorized actions and historical cash wording',()=>{
  const f=fixture();f.draw({kind:'unknown'});assert.equal(f.n('price').hidden,true);f.n('primary').click();
  assert.equal(f.sent.at(-1)[3],'retrySettlement');
  f.draw({kind:'purchased',receipt});assert.equal(f.n('vehicle').textContent,'Blista');assert.equal(f.n('navigation').hidden,true);
  assert.equal(f.n('balance').textContent,'После покупки: $900 наличными');f.n('primary').click();assert.equal(f.sent.at(-1)[3],'acknowledge');
  f.draw({kind:'recoveryUnknown',receipt});assert.equal(f.n('primary').textContent,'Проверить квитанцию');f.n('primary').click();
  assert.equal(f.sent.at(-1)[3],'retryRecovery');
  f.draw({kind:'recovering'});assert.equal(f.n('price').hidden,true);assert.equal(f.n('primary').hidden,true);
  f.draw({kind:'opening'});f.draw({...offers,balance:'50'});assert.equal(f.n('primary').hidden,true);assert.equal(f.n('state-title').textContent,'Недостаточно наличных');
});
