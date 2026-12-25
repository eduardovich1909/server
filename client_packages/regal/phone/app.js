'use strict';
(function(){
 const NS='regal:phoneUI:',$=id=>document.getElementById(id),phone=$('phone');let gen=null,retired=false,seq=0,state=null,timer=null,pending=false;
 const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
 const validSeq=v=>Number.isSafeInteger(v)&&v>0;
 const validVehicle=v=>v&&Object.keys(v).sort().join(',')==='label,model,registryState'&&typeof v.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v.model)&&!/\s/.test(v.model)&&typeof v.label==='string'&&v.label.length>0&&v.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(v.registryState);
 const messageKinds=['threads','dialogue','messagesError','messagesLoading'];
 const validName=v=>typeof v==='string'&&v.length>0&&v.length<=96;
 const validMsg=m=>m&&typeof m.text==='string'&&m.text.length>0&&m.text.length<=2048&&typeof m.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.timestamp)&&['incoming','outgoing'].includes(m.direction);
 const exact=(v,k)=>Object.keys(v).sort().join(',')===k;
 function resetMessages(){$('message-threads').replaceChildren();$('message-history').replaceChildren();$('dialogue-avatar').textContent='';$('dialogue-name').textContent='';}
 function avatar(n){return Array.from(n)[0].toUpperCase();}
 function utc(t){return t.slice(8,10)+'.'+t.slice(5,7)+' '+t.slice(11,16);}
 function element(tag,cls,copy){const e=document.createElement(tag);e.className=cls;e.textContent=copy;return e;}
 function messageNotice(title,copy){$('messages-notice').hidden=false;$('messages-notice-title').textContent=title;$('messages-notice-copy').textContent=copy;}
 function renderMessages(s){const d=s.kind==='dialogue';$('messages-header').hidden=d;$('messages-dialogue').hidden=!d;$('message-threads').hidden=s.kind!=='threads';$('messages-tools').hidden=d;$('messages-tools').classList.toggle('dimmed',s.kind==='messagesLoading'||s.kind==='messagesError');$('message-composer').hidden=!d;$('messages-notice').hidden=true;$('messages-more').hidden=true;$('messages-refresh').hidden=true;
  if(s.kind==='threads'){for(const [i,m] of s.threads.entries()){const row=element('button','thread-row','');if(m.unread===true){const dot=element('span','unread-dot','');dot.setAttribute('aria-label','Непрочитанные');row.append(dot);}row.append(element('span','thread-avatar',avatar(m.nickname)),element('span','thread-name',m.nickname),element('span','thread-time',utc(m.timestamp)),element('span','thread-preview'+(m.unread===true?' unread-preview':''),m.text),element('span','thread-chevron','›'));row.addEventListener('click',()=>send('thread',i));$('message-threads').append(row);}if(!s.threads.length)messageNotice('Пока нет сообщений','Подтверждённый список пуст.');$('messages-more').hidden=!s.hasOlder;}
  else if(d){$('dialogue-avatar').textContent=avatar(s.nickname);$('dialogue-name').textContent=s.nickname;for(const m of [...s.messages].reverse()){const item=element('div','bubble-wrap '+m.direction,'');item.append(element('div','bubble-time',utc(m.timestamp)+' UTC'),element('div','bubble',m.text));$('message-history').append(item);}$('messages-more').hidden=!s.hasOlder;}
  else{if(s.kind==='messagesLoading')messageNotice('Загрузка сообщений…','Ожидаем данные сервера.');else messageNotice('Не удалось загрузить','Проверьте подключение.');$('messages-refresh').hidden=s.kind!=='messagesError';}
  if(s.kind==='threads'||d)timer=setTimeout(()=>{if(state===s)render({kind:'messagesError',seq:s.seq});},s.remainingMs);
 }
 function fit(){phone.style.setProperty('--scale',String(Math.min(innerWidth/1920,innerHeight/1080)));}fit();window.addEventListener('resize',fit);
 function hide(){clearTimeout(timer);phone.hidden=true;state=null;pending=false;retired=true;$('rows').replaceChildren();$('selected').replaceChildren();resetMessages();}
 function send(action,index){if(!gen||retired||!state||pending&&action!=='close'||!window.mp||typeof mp.trigger!=='function')return;try{pending=true;if(index===undefined)mp.trigger(NS+'action',gen,seq,action);else mp.trigger(NS+'action',gen,seq,action,index);}catch(_){hide();}}
 function card(v,i){const el=document.createElement(i===undefined?'div':'button');el.className='card';const thumb=document.createElement('span');thumb.className='thumb';thumb.textContent='—';const label=document.createElement('span');label.className='car-name';label.textContent=v.label;const owner=document.createElement('span');owner.className='ownership';owner.textContent='Личный транспорт';el.append(thumb,label,owner);if(i!==undefined){const ch=document.createElement('span');ch.className='chevron';ch.textContent='›';el.append(ch);el.addEventListener('click',()=>send('inspect',i));}return el;}
 function render(s){clearTimeout(timer);state=s;pending=false;phone.hidden=false;$('screen').classList.toggle('shell',s.kind==='home'||s.kind==='lock');$('lock').hidden=s.kind!=='lock';$('home').hidden=s.kind!=='home';$('garage').hidden=['lock','home',...messageKinds].includes(s.kind);$('messages-app').hidden=!messageKinds.includes(s.kind);$('screen').classList.toggle('messages-screen',messageKinds.includes(s.kind));$('open-messages').disabled=s.messagesEnabled!==true;$('open-messages').setAttribute('aria-disabled',String(s.messagesEnabled!==true));$('open-messages').setAttribute('aria-label',s.messagesEnabled?'Сообщения':'Сообщения — недоступно');resetMessages();$('home-button').disabled=s.kind==='lock';$('rows').replaceChildren();$('selected').replaceChildren();$('detail').hidden=true;$('message').hidden=true;$('retry').hidden=true;$('refresh').hidden=true;$('next').hidden=true;document.querySelector('.personal').classList.toggle('selected',s.kind==='list');
  if(messageKinds.includes(s.kind)){renderMessages(s);return;}
  if(s.kind==='list'){if(s.vehicles.length){for(let i=0;i<s.vehicles.length;i++)$('rows').append(card(s.vehicles[i],i));}else message('Нет личного транспорта','Список получен. Личные автомобили не найдены.',false);$('refresh').hidden=false;$('next').hidden=!s.hasMore;}
  if(s.kind==='loading')message('Загрузка транспорта…','Подождите немного.',false);
  if(s.kind==='error')message('Транспорт недоступен','Не удалось подтвердить доступ к списку.',true);
  if(s.kind==='detail'){$('detail').hidden=false;$('selected').append(card(s.vehicle));const states={unknown:'неизвестно',stored:'нет активной записи',active:'активная запись',busy:'операция ожидается',unavailable:'недоступно'};$('detail-copy').textContent='Не удалось подтвердить местоположение автомобиля. Маршрут не построен. Доставка недоступна. Реестр: '+states[s.vehicle.registryState]+'.';}
  if(s.kind==='list'||s.kind==='detail')timer=setTimeout(()=>{if(state===s)render({kind:'error',seq:s.seq});},s.remainingMs);
 }
 function message(title,copy,retry){$('message').hidden=false;$('message-title').textContent=title;$('message-copy').textContent=copy;$('retry').hidden=!retry;}
 function parse(raw){if(typeof raw!=='string'||raw.length>160000)return null;try{const s=JSON.parse(raw);if(!s||!validSeq(s.seq)||!['lock','home','loading','list','detail','error',...messageKinds].includes(s.kind))return null;
   if(s.kind==='list'){if(Object.keys(s).sort().join(',')!=='hasMore,kind,remainingMs,seq,vehicles'||!Array.isArray(s.vehicles)||s.vehicles.length>25||!s.vehicles.every(validVehicle)||typeof s.hasMore!=='boolean')return null;}
   else if(s.kind==='detail'){if(Object.keys(s).sort().join(',')!=='kind,remainingMs,seq,vehicle'||!validVehicle(s.vehicle))return null;}
   else if(s.kind==='home'&&s.messagesEnabled===true){if(!exact(s,'kind,messagesEnabled,seq'))return null;}
   else if(s.kind==='threads'){if(!exact(s,'hasOlder,kind,remainingMs,seq,threads')||!Array.isArray(s.threads)||s.threads.length>25||!s.threads.every(m=>validMsg(m)&&validName(m.nickname)&&exact(m,'direction,nickname,text,timestamp,unread')&&[true,false,null].includes(m.unread))||typeof s.hasOlder!=='boolean')return null;}
   else if(s.kind==='dialogue'){if(!exact(s,'hasOlder,kind,messages,nickname,remainingMs,seq')||!validName(s.nickname)||!Array.isArray(s.messages)||s.messages.length>25||!s.messages.every(m=>validMsg(m)&&exact(m,'direction,text,timestamp'))||typeof s.hasOlder!=='boolean')return null;}
   else if(Object.keys(s).sort().join(',')!=='kind,seq')return null;
   if(['list','detail','threads','dialogue'].includes(s.kind)&&(!Number.isInteger(s.remainingMs)||s.remainingMs<1||s.remainingMs>8000))return null;
   return s;
 }catch(_){return null;}}
 if(window.mp&&mp.events&&typeof mp.events.add==='function'){
   mp.events.add(NS+'bind',g=>{if(!gen&&!retired&&token(g)){gen=g;seq=0;}});
   mp.events.add(NS+'state',(g,raw)=>{if(retired||g!==gen||!gen)return;const s=parse(raw);if(!s){hide();return;}if(s.seq<=seq)return;seq=s.seq;render(s);});
   mp.events.add(NS+'hide',g=>{if(gen&&g===gen)hide();});
 }
 $('open-messages').addEventListener('click',()=>send('messages'));for(const id of ['messages-back','dialogue-back'])$(id).addEventListener('click',()=>send('back'));$('messages-refresh').addEventListener('click',()=>send('messagesRefresh'));$('messages-more').addEventListener('click',()=>send(state.kind==='dialogue'?'olderMessages':'olderThreads'));
 $('unlock').addEventListener('click',()=>send('unlock'));$('open-garage').addEventListener('click',()=>send('garage'));$('back').addEventListener('click',()=>send('back'));$('home-button').addEventListener('click',()=>send('home'));for(const id of ['refresh','retry','refresh-detail'])$(id).addEventListener('click',()=>send('refresh'));$('close-detail').addEventListener('click',()=>send('back'));$('next').addEventListener('click',()=>send('next'));document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();send('close');}});
})();
