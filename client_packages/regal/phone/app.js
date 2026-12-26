'use strict';
(function(){
 const NS='regal:phoneUI:',$=id=>document.getElementById(id),phone=$('phone');let gen=null,retired=false,seq=0,state=null,timer=null,pending=false;
 const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
 const validSeq=v=>Number.isSafeInteger(v)&&v>0;
 const validVehicle=v=>v&&Object.keys(v).sort().join(',')==='label,model,registryState'&&typeof v.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v.model)&&!/\s/.test(v.model)&&typeof v.label==='string'&&v.label.length>0&&v.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(v.registryState);
 const contactKinds=['contacts','contactsLoading','contactsError','contactConfirm','contactPending','contactRecovery','contactUnavailable','contactNoTarget'];
 const messageKinds=['threads','dialogue','compose','dialoguePending','dialogueUnknown','messagesError','messagesLoading'];
 const validName=v=>typeof v==='string'&&v.length>0&&v.length<=96;
 const validMsg=m=>m&&typeof m.text==='string'&&m.text.length>0&&m.text.length<=2048&&typeof m.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.timestamp)&&['incoming','outgoing'].includes(m.direction);
 const exact=(v,k)=>Object.keys(v).sort().join(',')===k;
 function validDraft(v){return typeof v==='string'&&v.length>=1&&v.length<=2048&&v.trim().length>0&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(v)&&v===v.normalize('NFC')&&new TextEncoder().encode(v).length<=2048;}
 function readyToSend(){return !!state&&['dialogue','compose'].includes(state.kind)&&state.sendEnabled===true&&!pending&&validDraft($('message-input').value);}
 function updateSend(){$('message-send').disabled=!readyToSend();}
 function resetMessages(){$('message-threads').replaceChildren();$('message-history').replaceChildren();$('dialogue-avatar').textContent='';$('dialogue-name').textContent='';$('compose-name').textContent='';$('message-input').value='';}
 function avatar(n){return Array.from(n)[0].toUpperCase();}
 function utc(t){return t.slice(8,10)+'.'+t.slice(5,7)+' '+t.slice(11,16);}
 function element(tag,cls,copy){const e=document.createElement(tag);e.className=cls;e.textContent=copy;return e;}
 function messageNotice(title,copy){$('messages-notice').hidden=false;$('messages-notice-title').textContent=title;$('messages-notice-copy').textContent=copy;}
 function renderMessages(s){const uncertain=['dialoguePending','dialogueUnknown'].includes(s.kind),d=s.kind==='dialogue'||uncertain,compose=s.kind==='compose';
  $('messages-header').hidden=d||compose;$('messages-dialogue').hidden=!d;$('messages-compose-view').hidden=!compose;$('message-threads').hidden=s.kind!=='threads';$('messages-tools').hidden=d||compose;$('messages-tools').classList.toggle('dimmed',s.kind==='messagesLoading'||s.kind==='messagesError');$('open-compose').disabled=s.composeEnabled!==true;
  $('message-composer').hidden=!(d||compose);$('message-input').disabled=s.sendEnabled!==true;$('message-send').disabled=true;$('message-input').value='';$('messages-notice').hidden=true;$('messages-more').hidden=true;$('messages-refresh').hidden=true;$('dialogue-refresh').hidden=true;$('dialogue-empty').hidden=true;$('dialogue-back').disabled=uncertain;
  if(s.kind==='threads'){for(const [i,m] of s.threads.entries()){const row=element('button','thread-row','');if(m.unread===true){const dot=element('span','unread-dot','');dot.setAttribute('aria-label','Непрочитанные');row.append(dot);}row.append(element('span','thread-avatar',avatar(m.nickname)),element('span','thread-name',m.nickname),element('span','thread-time',utc(m.timestamp)),element('span','thread-preview'+(m.unread===true?' unread-preview':''),m.text),element('span','thread-chevron','›'));row.addEventListener('click',()=>send('thread',i));$('message-threads').append(row);}if(!s.threads.length)messageNotice('Пока нет сообщений','Подтверждённый список пуст.');$('messages-more').hidden=!s.hasOlder;}
  else if(compose){$('compose-name').textContent=s.nickname===null?'Контакт не подтверждён':s.nickname;$('compose-name').title=s.nickname||'';$('compose-name').setAttribute('aria-label',s.nickname||'Контакт не подтверждён');$('compose-name').tabIndex=s.nickname===null?-1:0;$('compose-name').classList.toggle('unverified',s.nickname===null);}
  else if(d){$('dialogue-avatar').textContent=avatar(s.nickname);$('dialogue-name').textContent=s.nickname;$('dialogue-name').title=s.nickname;
    for(const m of [...s.messages].reverse()){const item=element('div','bubble-wrap '+m.direction,'');item.append(element('div','bubble-time',utc(m.timestamp)+' UTC'),element('div','bubble',m.text));$('message-history').append(item);}
    if(uncertain){const item=element('div','bubble-wrap draft-bubble','');item.append(element('div','bubble',s.draft),element('p','draft-status',s.kind==='dialogueUnknown'?'Результат неизвестен':s.checking?'Проверяем результат…':'Подтверждаем отправку…'));if(s.kind==='dialogueUnknown'){const check=element('button','message-check','Проверить');check.addEventListener('click',()=>{check.disabled=true;send('recoverMessage');});item.append(check);}$('message-history').append(item);$('message-history').scrollTop=$('message-history').scrollHeight;}
    else{$('messages-more').hidden=!s.hasOlder;$('dialogue-refresh').hidden=s.refreshEnabled!==true;
      if(s.sendRejected===true)$('message-history').append(element('p','draft-status','Отправка не выполнена. Обновите переписку.'));
      else if(s.refreshEnabled!==true&&!s.messages.length){$('dialogue-empty').hidden=false;$('dialogue-empty-copy').textContent=s.sendEnabled?'Начните переписку.':'Подтверждённая переписка пуста.';}
      if(s.sendEnabled===true)$('message-history').scrollTop=$('message-history').scrollHeight;
    }}
  else{if(s.kind==='messagesLoading')messageNotice('Загрузка сообщений…','Ожидаем данные сервера.');else messageNotice('Не удалось загрузить','Проверьте подключение.');$('messages-refresh').hidden=s.kind!=='messagesError';}
  if(uncertain&&s.messages.length)timer=setTimeout(()=>{if(state===s)render({...s,messages:[]});},s.remainingMs);
  else if(s.kind==='threads'||s.kind==='dialogue'||compose)timer=setTimeout(()=>{if(state===s)render({kind:'messagesError',seq:s.seq});},s.remainingMs);
 }
 function resetContacts(){$('contacts-list').replaceChildren();$('contact-sheet-target').replaceChildren();$('contacts-search').value='';$('contact-background').removeAttribute('inert');}
 function contactRow(name,index,confirmation=false){const row=element(index===undefined?'div':'button','contact-row','');const label=element('span','contact-name',confirmation?'':name);row.append(element('span','thread-avatar',avatar(name)),label);if(confirmation){label.tabIndex=0;label.setAttribute('role','group');label.setAttribute('aria-label',name);label.append(element('span','contact-name-content',name));}if(index!==undefined){row.title=name;row.setAttribute('aria-label','Удалить из контактов: '+name);row.addEventListener('click',()=>send('contactRemove',index));}return row;}
 function contactNotice(title,copy){$('contact-notice').hidden=false;$('contact-notice-title').textContent=title;$('contact-notice-copy').textContent=copy;}
 function contactRows(s,query=''){const list=$('contacts-list');list.replaceChildren();const q=query.toLocaleLowerCase('ru-RU');const modal=s.kind!=='contacts';let previous='';
  for(const [i,name] of s.contacts.entries()){if(!modal&&!name.toLocaleLowerCase('ru-RU').includes(q))continue;
   if(modal&&avatar(name)!==previous){previous=avatar(name);list.append(element('div','contact-group',previous));}
   list.append(contactRow(name,modal?undefined:i));}
  if(!modal){$('contact-notice').hidden=true;if(s.contacts.length===0)contactNotice('Нет контактов','Сохранённые контакты появятся здесь.');else if(!list.children.length)contactNotice('Ничего не найдено','Поиск только среди сохранённых контактов.');}
 }
 function renderContacts(s){const modal=s.kind==='contactConfirm'||s.kind==='contactRecovery',list=s.kind==='contacts',pendingSave=s.kind==='contactPending';
  $('contact-background').toggleAttribute('inert',modal);$('contacts-back').disabled=pendingSave||s.kind==='contactsLoading'||modal;$('contacts-plus').hidden=!list;$('contacts-plus').disabled=modal;
  $('contact-own').hidden=!(modal||list&&!s.contacts.length);$('contact-own-label').textContent=s.kind==='contactRecovery'?'Последний список (не обновлён)':'Моя карточка недоступна';
  $('contacts-search').hidden=!list||!s.contacts.length;$('contact-search-help').hidden=$('contacts-search').hidden;$('contacts-list').hidden=!(list||modal);$('contacts-list').classList.toggle('modal-list',modal);
  $('contact-notice').hidden=true;$('contact-main-action').hidden=true;$('contact-main-action').disabled=false;$('contact-main-action').className='';$('contact-notice').className='';$('contact-dim').hidden=!modal;$('contact-sheet').hidden=!modal;
  if(list||modal)contactRows(s);
  if(modal){const confirm=s.kind==='contactConfirm',add=confirm&&s.operation==='add';$('contact-sheet').classList.toggle('recovery',!confirm);$('contact-sheet-target').hidden=!confirm;
    $('contact-sheet-title').textContent=confirm?(add?'Добавить контакт?':'Удалить контакт?'):(s.reason==='stale'?'Список изменился':'Не удалось подтвердить');
    $('contact-sheet-copy').textContent=confirm?(add?'Сохранить этот контакт в вашей адресной книге.':'Контакт будет удалён только из вашей адресной книги.'):(s.reason==='stale'?'Обновите контакты перед новым действием. Изменение не будет повторено.':'Обновите список, чтобы проверить его текущее состояние.');
    if(confirm)$('contact-sheet-target').append(contactRow(s.nickname,undefined,true));$('contact-sheet-primary').textContent=confirm?(add?'Добавить':'Удалить'):'Обновить';$('contact-sheet-primary').classList.toggle('destructive',confirm&&!add);
  }else if(!list){const button=$('contact-main-action');const mode=s.kind;
    if(mode==='contactsLoading')contactNotice('Загрузка контактов…','Подождите немного.');
    else if(mode==='contactsError'){contactNotice('Не удалось загрузить','Проверьте подключение и обновите список.');$('contact-notice').className='read-error';button.textContent='Обновить';button.className='read-error';button.hidden=false;}
    else if(mode==='contactNoTarget'){contactNotice('Добавление недоступно','Сначала нужен доступный контакт из подтверждённого источника.');button.textContent='Готово';button.className='no-target';button.hidden=false;}
    else{contactNotice(pendingSave?'Сохраняем изменение…':'Не удалось изменить список',pendingSave?'Подождите. Не повторяйте действие.':'Обновите контакты перед новым действием.');$('contact-notice').className='operation';button.textContent=pendingSave?'Подождите':'Обновить';button.hidden=false;button.className='operation';button.disabled=pendingSave;}
  }
  if(s.kind==='contactRecovery'&&s.contacts.length)timer=setTimeout(()=>{if(state===s)render({...s,contacts:[]});},s.remainingMs);
  if(list||s.kind==='contactConfirm')timer=setTimeout(()=>{if(state===s)render({kind:'contactUnavailable',seq:s.seq});},s.remainingMs);
 }
 function fit(){phone.style.setProperty('--scale',String(Math.min(innerWidth/1920,innerHeight/1080)));}fit();window.addEventListener('resize',fit);
 function hide(){clearTimeout(timer);phone.hidden=true;state=null;pending=false;retired=true;$('rows').replaceChildren();$('selected').replaceChildren();resetMessages();resetContacts();}
 function send(action,index){if(!gen||retired||!state||pending&&action!=='close'||!window.mp||typeof mp.trigger!=='function')return;try{pending=true;if(index===undefined)mp.trigger(NS+'action',gen,seq,action);else mp.trigger(NS+'action',gen,seq,action,index);}catch(_){hide();}}
 function card(v,i){const el=document.createElement(i===undefined?'div':'button');el.className='card';const thumb=document.createElement('span');thumb.className='thumb';thumb.textContent='—';const label=document.createElement('span');label.className='car-name';label.textContent=v?v.label:'Автомобиль';const owner=document.createElement('span');owner.className='ownership';owner.textContent=v?'Личный транспорт':'Принадлежность —';el.append(thumb,label,owner);if(i!==undefined){const ch=document.createElement('span');ch.className='chevron';ch.textContent='›';el.append(ch);el.addEventListener('click',()=>send('inspect',i));}return el;}
 function render(s){clearTimeout(timer);state=s;pending=false;phone.hidden=false;$('screen').classList.toggle('shell',s.kind==='home'||s.kind==='lock');$('lock').hidden=s.kind!=='lock';$('home').hidden=s.kind!=='home';$('garage').hidden=['lock','home',...messageKinds,...contactKinds].includes(s.kind);$('messages-app').hidden=!messageKinds.includes(s.kind);$('screen').classList.toggle('messages-screen',messageKinds.includes(s.kind)||contactKinds.includes(s.kind));$('contacts-app').hidden=!contactKinds.includes(s.kind);$('open-contacts').disabled=s.contactsEnabled!==true;$('open-contacts').setAttribute('aria-disabled',String(s.contactsEnabled!==true));$('open-contacts').setAttribute('aria-label',s.contactsEnabled?'Контакты':'Контакты — недоступно');resetContacts();$('open-messages').disabled=s.messagesEnabled!==true;$('open-messages').setAttribute('aria-disabled',String(s.messagesEnabled!==true));$('open-messages').setAttribute('aria-label',s.messagesEnabled?'Сообщения':'Сообщения — недоступно');resetMessages();$('home-button').disabled=['lock','contactPending','contactsLoading','contactConfirm','contactRecovery','dialoguePending','dialogueUnknown','routePending'].includes(s.kind);$('back').disabled=s.kind==='routePending';$('rows').replaceChildren();$('selected').replaceChildren();$('detail').hidden=true;$('garage-inline').hidden=false;$('route-status').hidden=true;$('message').hidden=true;$('retry').hidden=true;$('refresh').hidden=true;$('next').hidden=true;document.querySelector('.personal').classList.toggle('selected',s.kind==='list');
  if(messageKinds.includes(s.kind)){renderMessages(s);return;}
  if(contactKinds.includes(s.kind)){renderContacts(s);return;}
  if(s.kind==='list'){if(s.vehicles.length){for(let i=0;i<s.vehicles.length;i++)$('rows').append(card(s.vehicles[i],i));}else message('Нет личного транспорта','Список получен. Личные автомобили не найдены.',false);$('refresh').hidden=false;$('next').hidden=!s.hasMore;}
  if(s.kind==='loading')message('Загрузка транспорта…','Подождите немного.',false);
  if(s.kind==='error')message('Транспорт недоступен','Не удалось подтвердить доступ к списку.',true);
  if(s.kind==='detail'){$('detail').hidden=false;$('selected').append(card(s.vehicle));const states={unknown:'неизвестно',stored:'нет активной записи',active:'активная запись',busy:'операция ожидается',unavailable:'недоступно'};$('detail-copy').textContent='Не удалось подтвердить местоположение автомобиля. Маршрут не построен. Доставка недоступна. Реестр: '+states[s.vehicle.registryState]+'.';}
  if(['routePending','routeUnknown'].includes(s.kind)){$('detail').hidden=false;$('garage-inline').hidden=true;$('selected').append(card(s.vehicle));$('route-status').hidden=false;const checking=s.kind==='routePending';$('route-status-title').textContent=checking?'Проверяем маршрут…':'Результат неизвестен';$('route-status-copy').textContent=checking?'Телефон закроется только после подтверждения точки маршрута игрой.':'Проверьте сведения автомобиля. Не запрашивайте маршрут повторно.';$('route-status-refresh').textContent=checking?'Подождите':'Обновить сведения';$('route-status-refresh').disabled=checking;
    if(s.vehicle)timer=setTimeout(()=>{if(state===s)render({...s,vehicle:null});},s.remainingMs);}
  if(s.kind==='list'||s.kind==='detail')timer=setTimeout(()=>{if(state===s)render({kind:'error',seq:s.seq});},s.remainingMs);
 }
 function message(title,copy,retry){$('message').hidden=false;$('message-title').textContent=title;$('message-copy').textContent=copy;$('retry').hidden=!retry;}
 function parse(raw){if(typeof raw!=='string'||raw.length>160000)return null;try{const s=JSON.parse(raw);if(!s||!validSeq(s.seq)||!['lock','home','loading','list','detail','error','routePending','routeUnknown',...messageKinds,...contactKinds].includes(s.kind))return null;
   if(s.kind==='list'){if(Object.keys(s).sort().join(',')!=='hasMore,kind,remainingMs,seq,vehicles'||!Array.isArray(s.vehicles)||s.vehicles.length>25||!s.vehicles.every(validVehicle)||typeof s.hasMore!=='boolean')return null;}
   else if(s.kind==='detail'||['routePending','routeUnknown'].includes(s.kind)){if(Object.keys(s).sort().join(',')!=='kind,remainingMs,seq,vehicle'||!(validVehicle(s.vehicle)||s.kind!=='detail'&&s.vehicle===null))return null;}
   else if(s.kind==='home'){if(!exact(s,['kind','seq',...(s.messagesEnabled===true?['messagesEnabled']:[]),...(s.contactsEnabled===true?['contactsEnabled']:[])].sort().join(',')))return null;}
   else if(['contacts','contactConfirm','contactRecovery'].includes(s.kind)){if(!Array.isArray(s.contacts)||s.contacts.length>100||!s.contacts.every(validName))return null;
     if(s.kind==='contacts'&&!exact(s,'contacts,kind,remainingMs,seq'))return null;
     if(s.kind==='contactConfirm'&&(!exact(s,'contacts,kind,nickname,operation,remainingMs,seq')||!validName(s.nickname)||!['add','remove'].includes(s.operation)))return null;
     if(s.kind==='contactRecovery'&&(!exact(s,'contacts,kind,reason,remainingMs,seq')||!['unknown','stale'].includes(s.reason)))return null;
   }
   else if(s.kind==='threads'){if(!exact(s,['hasOlder','kind','remainingMs','seq','threads',...(s.composeEnabled===true?['composeEnabled']:[])].sort().join(','))||!Array.isArray(s.threads)||s.threads.length>25||!s.threads.every(m=>validMsg(m)&&validName(m.nickname)&&exact(m,'direction,nickname,text,timestamp,unread')&&[true,false,null].includes(m.unread))||typeof s.hasOlder!=='boolean')return null;}
   else if(['dialogue','dialogueUnknown','dialoguePending'].includes(s.kind)){
     if(!validName(s.nickname)||!Array.isArray(s.messages)||s.messages.length>25||!s.messages.every(m=>validMsg(m)&&exact(m,'direction,text,timestamp')))return null;
     if(s.kind==='dialogue'){if(typeof s.hasOlder!=='boolean'||!exact(s,['hasOlder','kind','messages','nickname','remainingMs','seq',...(s.sendEnabled===true?['sendEnabled']:[]),...(s.refreshEnabled===true?['refreshEnabled']:[]),...(s.sendRejected===true?['sendRejected']:[])].sort().join(','))||s.sendRejected===true&&(s.sendEnabled===true||s.refreshEnabled!==true))return null;}
     else if(!validDraft(s.draft)||!exact(s,['draft','kind','messages','nickname','remainingMs','seq',...(s.kind==='dialoguePending'&&s.checking===true?['checking']:[])].sort().join(',')))return null;
   }
   else if(s.kind==='compose'){if(!exact(s,'kind,nickname,remainingMs,sendEnabled,seq')||typeof s.sendEnabled!=='boolean'||(s.nickname===null?s.sendEnabled:!validName(s.nickname)||!s.sendEnabled))return null;}
   else if(Object.keys(s).sort().join(',')!=='kind,seq')return null;
   if(['list','detail','routePending','routeUnknown','threads','dialogue','compose','dialogueUnknown','dialoguePending','contacts','contactConfirm','contactRecovery'].includes(s.kind)&&(!Number.isInteger(s.remainingMs)||s.remainingMs<1||s.remainingMs>8000))return null;
   return s;
 }catch(_){return null;}}
 if(window.mp&&mp.events&&typeof mp.events.add==='function'){
   mp.events.add(NS+'bind',g=>{if(!gen&&!retired&&token(g)){gen=g;seq=0;}});
   mp.events.add(NS+'state',(g,raw)=>{if(retired||g!==gen||!gen)return;const s=parse(raw);if(!s){hide();return;}if(s.seq<=seq)return;seq=s.seq;render(s);});
   mp.events.add(NS+'hide',g=>{if(gen&&g===gen)hide();});
 }
 $('open-contacts').addEventListener('click',()=>send('contacts'));$('contacts-back').addEventListener('click',()=>send('back'));$('contacts-plus').addEventListener('click',()=>send('contactNoTarget'));$('contacts-search').addEventListener('input',()=>{if(state?.kind==='contacts'&&!pending)contactRows(state,$('contacts-search').value);});
 $('contact-main-action').addEventListener('click',()=>send(state.kind==='contactNoTarget'?'contactDone':'contactRefresh'));$('contact-sheet-primary').addEventListener('click',()=>send(state.kind==='contactConfirm'?'contactApply':'contactRefresh'));$('contact-sheet-cancel').addEventListener('click',()=>send('contactCancel'));
 $('open-messages').addEventListener('click',()=>send('messages'));$('open-compose').addEventListener('click',()=>send('compose'));$('compose-back').addEventListener('click',()=>send('back'));$('dialogue-refresh').addEventListener('click',()=>send('dialogueRefresh'));$('message-input').addEventListener('input',updateSend);$('message-send').addEventListener('click',()=>{if(readyToSend()){const text=$('message-input').value;$('message-input').disabled=true;$('message-send').disabled=true;send('sendMessage',text);}});for(const id of ['messages-back','dialogue-back'])$(id).addEventListener('click',()=>send('back'));$('messages-refresh').addEventListener('click',()=>send('messagesRefresh'));$('messages-more').addEventListener('click',()=>send(state.kind==='dialogue'?'olderMessages':'olderThreads'));
 $('unlock').addEventListener('click',()=>send('unlock'));$('open-garage').addEventListener('click',()=>send('garage'));$('back').addEventListener('click',()=>send('back'));$('home-button').addEventListener('click',()=>send('home'));for(const id of ['refresh','retry','refresh-detail','route-status-refresh'])$(id).addEventListener('click',()=>send('refresh'));$('close-detail').addEventListener('click',()=>send('back'));$('next').addEventListener('click',()=>send('next'));document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();send('close');}});
})();
