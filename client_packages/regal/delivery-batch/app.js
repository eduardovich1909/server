'use strict';
(()=>{
 const NS='regal:deliveryBatchUI:',$=id=>document.getElementById(id);
 let state=null,selected=null,closed=false;
 const emit=(name,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name,...args);};
 const mapView=window.RegalMapView?.create($('batch-interactive-map'),id=>{if(!closed&&state?.jobs.some(j=>j.jobId===id)){selected=id;draw();}},layer=>{if(layer){$('map-header').textContent='КАРТА АДРЕСОВ';$('map-note').textContent='Карта • '+layer.attribution;}});
 const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
 const money=s=>'$'+String(s).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
 const distance=x=>Number.isFinite(x)&&x>=0?(x/1000).toFixed(1).replace('.',',')+' км':'—';
 function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(innerWidth/1440,innerHeight/810)));}
 window.addEventListener('resize',resize);resize();
 function draw(){
  const rows=$('rows');rows.replaceChildren();
  if(!state)return;rows.dataset.count=String(state.jobs.length);
  state.jobs.forEach((j,i)=>{
   const row=document.createElement('button');row.type='button';row.className='row';row.setAttribute('aria-pressed',String(j.jobId===selected));
   const num=document.createElement('span');num.className='number';num.textContent=String(i+1);
   const info=document.createElement('span');info.className='info';const title=document.createElement('strong');title.textContent=j.address;const meta=document.createElement('small');meta.textContent='Посылка  /  '+distance(j.distance);info.append(title,meta);
   const price=document.createElement('strong');price.className='price';price.textContent=money(j.reward);row.append(num,info,price);
   row.addEventListener('click',()=>{selected=j.jobId;draw();});rows.append(row);
  });
  const j=state.jobs.find(x=>x.jobId===selected);
  $('subtitle').textContent=state.jobs.length+' осталось  •  '+state.paid+'/'+state.total+' доставлено'+(state.expired?'  •  '+state.expired+' истекло':'');
  $('total').textContent=money(state.jobs.reduce((sum,x)=>sum+BigInt(x.reward),0n));
  $('destination').textContent=j?.address||'Выберите адрес';
  $('detail').textContent=j?distance(j.distance)+' по прямой  •  '+money(j.reward)+'  •  '+j.xp+' XP':'Маршрут будет построен на нативной карте игры.';
  $('start').disabled=!j;$('map').hidden=!state.nativeMap;$('map').disabled=!j;
  const points=state.embeddedMap===true?state.jobs.map(j=>({id:j.jobId,label:j.address,...j.destination})):null;
  $('map-header').textContent='СХЕМА АДРЕСОВ';$('map-note').textContent='Точки по координатам • дороги и GPS в GTA';
  const mapped=!!points&&!!mapView?.set(points,selected,state.mapPlayer,Object.fromEntries(state.jobs.map((line,i)=>[line.jobId,String(i+1)])),state.roadLayer);
  if(!mapped)mapView?.clear();
  $('map-panel').classList.toggle('embedded',mapped);if(!mapped)$('map-header').textContent='КАРТА GTA';
  if(!mapped)$('map-note').textContent='Координаты маршрута подтверждены сервером. Расстояние указано по прямой.';

 }
 function receive(raw){
  if(closed)return;let d;try{d=JSON.parse(raw);}catch(_){return;}
  if(!d||!hex(d.batchId)||!Number.isInteger(d.total)||d.total<3||d.total>5||!Number.isInteger(d.paid)||!Number.isInteger(d.expired)||d.paid<0||d.expired<0||!Array.isArray(d.jobs)||d.jobs.length<1||d.jobs.length!==d.total-d.paid-d.expired||!d.jobs.every(j=>hex(j.jobId)&&typeof j.address==='string'&&/^[1-9][0-9]{0,15}$/.test(j.reward)&&Number.isInteger(j.xp)))return;
  state=d;selected=d.jobs.some(j=>j.jobId===d.selected)?d.selected:d.jobs[0].jobId;draw();
 }
 const choose=kind=>{if(!closed&&state?.jobs.some(j=>j.jobId===selected))emit(kind,state.batchId,selected);};
 $('start').addEventListener('click',()=>choose('select'));$('map').addEventListener('click',()=>choose('map'));
 const close=()=>{if(!closed){closed=true;emit('close');}};$('close').addEventListener('click',close);document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
 if(window.mp?.events?.add)mp.events.add(NS+'state',receive);emit('ready');
})();
