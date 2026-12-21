'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const surface=byId('showroom'), exit=byId('exit'), prev=byId('previous'), next=byId('next'),
    configuration=byId('configure'), dialog=byId('details'), paints=byId('paints');
  const ns='regal:showroom:', mpBridge=window.mp;
  const stats={speed:'км/ч',trunk:'кг',fuel:'л'};
  const integer=(n,max,min=0)=>Number.isInteger(n) && n>=min && n<=max;
  const nonempty=(s,max)=>typeof s==='string' && s.trim().length>0 && s.length<=max;
  const idOk=id=>typeof id==='string' && /^[a-z0-9_-]{1,36}$/.test(id);
  let snapshot=null, paintSignature=null;
  function paintList(list) {
    if(!Array.isArray(list) || list.length>5) return [];
    const keys=new Set();
    return list.filter(p=>{
      if(!p || !idOk(p.id) || keys.has(p.id) || !nonempty(p.label,35) ||
        typeof p.hex!=='string' || !/^#[a-fA-F0-9]{6}$/.test(p.hex)) return false;
      keys.add(p.id);return true;
    }).map(({id,label,hex})=>({id,label,hex}));
  }
  function bounds(obj) {
    if(!obj || !integer(obj.total,99,2) || !integer(obj.index,obj.total,1)) return null;
    return {index:obj.index,total:obj.total,previous:obj.previous===true,next:obj.next===true};
  }
  const formatPrice = n => '$'+new Intl.NumberFormat('ru-RU').format(n);
  const pad=n=>String(n).padStart(2,'0');
  function emit(action, value) {
    if(!snapshot) return;
    if(mpBridge && typeof mpBridge.trigger==='function') mpBridge.trigger(ns+'intent',JSON.stringify({action,vehicleId:snapshot.id,value}));
    else document.dispatchEvent(new CustomEvent(ns+'intent',{detail:{action,vehicleId:snapshot.id,value}}));
  }
  function close() {
    if(dialog.open) dialog.close();
    surface.hidden=true;snapshot=null;
    byId('status').textContent='';
  }
  function render(input) {
    let v=input;
    if(typeof input==='string') {
      if(input.length>18000) return;
      try{v=JSON.parse(input);}catch(_){return;}
    }
    if(!v || v.open!==true) {close();return;}
    if(!idOk(v.id) || !nonempty(v.name,23)) return;
    const cap=v.capabilities || {};
    const colors=cap.paint===true?paintList(v.paints):[];
    const nav=cap.navigate===true?bounds(v.navigation):null;
    const trim=nonempty(v.trim,44)?v.trim:null;
    const values=Object.fromEntries(Object.keys(stats).map(k=>[k,integer(v.specs?.[k],9999)?v.specs[k]:null]));
    const price=integer(v.price,999999999)?v.price:null;
    snapshot={id:v.id, name:v.name, exit:cap.exit===true, nav, colors,
      selected:colors.find(p=>p.id===v.selectedPaint)||null, trim:cap.configure===true?trim:null, values, price};
    byId('vehicle-name').textContent=snapshot.name;
    for(const k of Object.keys(stats)) {
      const n=values[k];
      byId('stat-'+k).hidden=n===null;
      byId('value-'+k).textContent=n===null?'':n+' '+stats[k];
    }
    byId('specs').hidden=Object.values(values).every(n=>n===null);
    const priceEl=byId('price');
    priceEl.hidden=price===null;priceEl.textContent=price===null?'':formatPrice(price);
    exit.hidden=!snapshot.exit;
    configuration.hidden=!snapshot.trim;
    byId('selector').hidden=!nav;
    if(nav) {
      prev.disabled=!nav.previous;next.disabled=!nav.next;
      byId('count').textContent=pad(nav.index)+' / '+pad(nav.total);
    } else { prev.disabled=true;next.disabled=true; }
    paints.hidden=colors.length===0;
    const sig=JSON.stringify(colors);
    if(sig!==paintSignature) {
      paintSignature=sig;
      paints.replaceChildren(...colors.map(p=>{
        const el=document.createElement('button');
        el.type='button';el.className='paint';el.dataset.paint=p.id;
        el.style.setProperty('--paint',p.hex);
        el.title=p.label;el.setAttribute('aria-label',p.label);
        el.addEventListener('click',()=>emit('paint',p.id));return el;
      }));
    }
    for(const btn of paints.children)btn.setAttribute('aria-pressed',String(btn.dataset.paint===snapshot.selected?.id));
    byId('status').textContent=[snapshot.name,snapshot.trim,snapshot.selected?.label].filter(Boolean).join(' · ');
    surface.hidden=false;
  }
  function showDetails() {
    if(!snapshot?.trim || dialog.open) return;
    byId('details-title').textContent=snapshot.name+' · '+snapshot.trim;
    const rows=[
      ['Цвет',snapshot.selected?.label],
      ['Макс. скорость',snapshot.values.speed===null?null:snapshot.values.speed+' км/ч'],
      ['Багажник',snapshot.values.trunk===null?null:snapshot.values.trunk+' кг'],
      ['Топливный бак',snapshot.values.fuel===null?null:snapshot.values.fuel+' л'],
      ['Цена',snapshot.price===null?null:formatPrice(snapshot.price)]
    ].filter(x=>x[1]);
    byId('details-summary').replaceChildren(...rows.map(([k,v])=>{
      const wrap=document.createElement('div'), t=document.createElement('dt'), d=document.createElement('dd');
      t.textContent=k;d.textContent=v;wrap.append(t,d);return wrap;
    }));
    dialog.showModal();
  }
  function navigate(dir) {
    if(snapshot?.nav?.[dir])emit('navigate',dir);
  }
  prev.addEventListener('click',()=>navigate('previous'));
  next.addEventListener('click',()=>navigate('next'));
  configuration.addEventListener('click',showDetails);
  exit.addEventListener('click',()=>{if(snapshot?.exit)emit('exit',null);});
  document.addEventListener('keydown', evt=>{
    if(!snapshot || evt.repeat || dialog.open) return;
    if (evt.key==='Escape' && snapshot.exit) {evt.preventDefault();emit('exit',null);return;}
    if(!['ArrowLeft','ArrowRight'].includes(evt.key)) return;
    if(paints.contains(document.activeElement) && paints.children.length) {
      const all=Array.from(paints.children), offset=evt.key==='ArrowLeft'?-1:1;
      all[(all.indexOf(document.activeElement)+offset+all.length)%all.length].focus();
      evt.preventDefault();return;
    }
    if(snapshot.nav) {
      navigate(evt.key==='ArrowLeft'?'previous':'next');evt.preventDefault();
    }
  });
  const api=Object.freeze({render,close});
  Object.defineProperty(window,'RegalShowroom',{value:api,writable:false});
  if(mpBridge?.events?.add) {
    mpBridge.events.add(ns+'state',render);
    mpBridge.events.add(ns+'close',close);
    if(typeof mpBridge.trigger==='function')mpBridge.trigger(ns+'ready');
  }
})();
