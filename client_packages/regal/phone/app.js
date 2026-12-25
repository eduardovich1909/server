'use strict';
(function(){
 const NS='regal:phoneUI:',$=id=>document.getElementById(id),phone=$('phone');let gen=null,retired=false,seq=0,state=null,timer=null,pending=false;
 const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
 const validSeq=v=>Number.isSafeInteger(v)&&v>0;
 const validVehicle=v=>v&&Object.keys(v).sort().join(',')==='label,model,registryState'&&typeof v.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v.model)&&!/\s/.test(v.model)&&typeof v.label==='string'&&v.label.length>0&&v.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(v.registryState);
 function fit(){phone.style.setProperty('--scale',String(Math.min(innerWidth/1920,innerHeight/1080)));}fit();window.addEventListener('resize',fit);
 function hide(){clearTimeout(timer);phone.hidden=true;state=null;pending=false;retired=true;$('rows').replaceChildren();$('selected').replaceChildren();}
 function send(action,index){if(!gen||retired||!state||pending&&action!=='close'||!window.mp||typeof mp.trigger!=='function')return;try{pending=true;if(index===undefined)mp.trigger(NS+'action',gen,seq,action);else mp.trigger(NS+'action',gen,seq,action,index);}catch(_){hide();}}
 function card(v,i){const el=document.createElement(i===undefined?'div':'button');el.className='card';const thumb=document.createElement('span');thumb.className='thumb';thumb.textContent='—';const label=document.createElement('span');label.className='car-name';label.textContent=v.label;const owner=document.createElement('span');owner.className='ownership';owner.textContent='Личный транспорт';el.append(thumb,label,owner);if(i!==undefined){const ch=document.createElement('span');ch.className='chevron';ch.textContent='›';el.append(ch);el.addEventListener('click',()=>send('inspect',i));}return el;}
 function render(s){clearTimeout(timer);state=s;pending=false;phone.hidden=false;$('screen').classList.toggle('shell',s.kind==='home'||s.kind==='lock');$('lock').hidden=s.kind!=='lock';$('home').hidden=s.kind!=='home';$('garage').hidden=['lock','home'].includes(s.kind);$('home-button').disabled=s.kind==='lock';$('rows').replaceChildren();$('selected').replaceChildren();$('detail').hidden=true;$('message').hidden=true;$('retry').hidden=true;$('refresh').hidden=true;$('next').hidden=true;document.querySelector('.personal').classList.toggle('selected',s.kind==='list');
  if(s.kind==='list'){if(s.vehicles.length){for(let i=0;i<s.vehicles.length;i++)$('rows').append(card(s.vehicles[i],i));}else message('Нет личного транспорта','Список получен. Личные автомобили не найдены.',false);$('refresh').hidden=false;$('next').hidden=!s.hasMore;}
  if(s.kind==='loading')message('Загрузка транспорта…','Подождите немного.',false);
  if(s.kind==='error')message('Транспорт недоступен','Не удалось подтвердить доступ к списку.',true);
  if(s.kind==='detail'){$('detail').hidden=false;$('selected').append(card(s.vehicle));const states={unknown:'неизвестно',stored:'нет активной записи',active:'активная запись',busy:'операция ожидается',unavailable:'недоступно'};$('detail-copy').textContent='Не удалось подтвердить местоположение автомобиля. Маршрут не построен. Доставка недоступна. Реестр: '+states[s.vehicle.registryState]+'.';}
  if(s.kind==='list'||s.kind==='detail')timer=setTimeout(()=>{if(state===s)render({kind:'error',seq:s.seq});},s.remainingMs);
 }
 function message(title,copy,retry){$('message').hidden=false;$('message-title').textContent=title;$('message-copy').textContent=copy;$('retry').hidden=!retry;}
 function parse(raw){if(typeof raw!=='string'||raw.length>16000)return null;try{const s=JSON.parse(raw);if(!s||!validSeq(s.seq)||!['lock','home','loading','list','detail','error'].includes(s.kind))return null;
   if(s.kind==='list'){if(Object.keys(s).sort().join(',')!=='hasMore,kind,remainingMs,seq,vehicles'||!Array.isArray(s.vehicles)||s.vehicles.length>25||!s.vehicles.every(validVehicle)||typeof s.hasMore!=='boolean')return null;}
   else if(s.kind==='detail'){if(Object.keys(s).sort().join(',')!=='kind,remainingMs,seq,vehicle'||!validVehicle(s.vehicle))return null;}
   else if(Object.keys(s).sort().join(',')!=='kind,seq')return null;
   if(['list','detail'].includes(s.kind)&&(!Number.isInteger(s.remainingMs)||s.remainingMs<1||s.remainingMs>8000))return null;
   return s;
 }catch(_){return null;}}
 if(window.mp&&mp.events&&typeof mp.events.add==='function'){
   mp.events.add(NS+'bind',g=>{if(!gen&&!retired&&token(g)){gen=g;seq=0;}});
   mp.events.add(NS+'state',(g,raw)=>{if(retired||g!==gen||!gen)return;const s=parse(raw);if(!s){hide();return;}if(s.seq<=seq)return;seq=s.seq;render(s);});
   mp.events.add(NS+'hide',g=>{if(gen&&g===gen)hide();});
 }
 $('unlock').addEventListener('click',()=>send('unlock'));$('open-garage').addEventListener('click',()=>send('garage'));$('back').addEventListener('click',()=>send('back'));$('home-button').addEventListener('click',()=>send('home'));for(const id of ['refresh','retry','refresh-detail'])$(id).addEventListener('click',()=>send('refresh'));$('close-detail').addEventListener('click',()=>send('back'));$('next').addEventListener('click',()=>send('next'));document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();send('close');}});
})();
