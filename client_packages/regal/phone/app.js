'use strict';
(function(){
 const NS='regal:phoneUI:',$=id=>document.getElementById(id),phone=$('phone');let gen=null,retired=false,seq=0,state=null,timer=null,pending=false;
 const {parse,parseWorld,token,validDraft,contactKinds,messageKinds}=window.regalPhoneStateWire;
 let worldTimer=null,settings=null,settingsCount=0,lastCalendarDate=null,garageScroll=null;
 const calendarMonths=Object.freeze(['ЯНВ','ФЕВ','МАР','АПР','МАЙ','ИЮН','ИЮЛ','АВГ','СЕН','ОКТ','НОЯ','ДЕК']);
 const calendarFullMonths=Object.freeze(['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']);
 const calendarDayMonths=Object.freeze(['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']);
 function calendarLabel(){const enabled=state?.calendarEnabled===true;$('calendar-preview').disabled=!enabled;$('calendar-preview').setAttribute('aria-disabled',String(!enabled));$('calendar-preview').setAttribute('aria-label',(lastCalendarDate?'Игровая дата '+lastCalendarDate+'. ':'')+(enabled?'Календарь':'Календарь — недоступно'));}
 function displayCalendar(date){
  if(date===lastCalendarDate){calendarLabel();return;}
  lastCalendarDate=date;
  const c=window.regalPhoneCalendar.calendarFromWorld(JSON.stringify(date?{date}:{})),grid=$('calendar-grid');
  grid.replaceChildren();grid.hidden=!c;$('calendar-weekdays').hidden=!c;
  $('calendar-month-title').textContent=c?calendarFullMonths[c.month-1]+' '+String(c.year).padStart(4,'0'):'Дата неизвестна';
  $('calendar-today-title').textContent=c?'Сегодня, '+c.day+' '+calendarDayMonths[c.month-1]:'Игровая дата недоступна';
  $('calendar-today-date').textContent=c?date:'Дата неизвестна';
  if(c)for(const [i,day] of c.cells.entries()){const cell=element('span','calendar-cell'+(i===c.currentIndex?' current':''),day===null?'':String(day));if(day===null)cell.setAttribute('aria-hidden','true');else if(i===c.currentIndex)cell.setAttribute('aria-current','date');grid.append(cell);}
  calendarLabel();
 }
 const weatherLabels=new Map([['clear','Ясно'],['cloudy','Облачно'],['overcast','Пасмурно'],['rain','Дождь'],['clearing','Проясняется'],['storm','Гроза'],['haze','Дымка'],['fog','Туман'],['snow','Снег'],['blizzard','Метель'],['changing','Смена погоды']]);
 function displayWorld(s){
  clearTimeout(worldTimer);const time=s.clock||'—:—',date=s.date||'Дата неизвестна',weather=weatherLabels.get(s.weather);
  $('world-status-clock').textContent=s.clock||'—';$('world-status-clock').setAttribute('aria-label',s.clock?'Игровое время '+s.clock:'Время недоступно');
  for(const id of ['world-lock-clock','world-home-clock'])$(id).textContent=time;
  for(const id of ['world-lock-date','world-home-date'])$(id).textContent=date;
  // The icon and current month use the same validated game date.
  $('calendar-day').textContent=s.date?calendarMonths[Number(s.date.slice(3,5))-1]:'—';
  $('calendar-number').textContent=s.date?s.date.slice(0,2):'—';
  displayCalendar(s.date||null);
  $('world-lock-weather-label').textContent=weather?'Погода в игре':'Погода недоступна';
  for(const id of ['world-lock-weather','world-home-weather'])$(id).textContent=weather||'—';
  $('weather-condition').textContent=weather||'Погода недоступна';
  $('weather-condition').classList.toggle('weather-compact',!weather||weather.length>10);
  $('weather-condition').classList.toggle('weather-unknown',!weather);
  $('weather-observation').textContent=weather?'Текущие условия':'Нет свежих данных';
  $('weather-time').textContent=time;$('weather-date').textContent=date;
  if(Object.keys(s).length)worldTimer=setTimeout(()=>displayWorld({}),2500);
 }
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
   list.append(contactRow(name,modal||s.readOnly===true?undefined:i));}
  if(!modal){$('contact-notice').hidden=true;if(s.contacts.length===0)contactNotice('Нет контактов','Сохранённые контакты появятся здесь.');else if(!list.children.length)contactNotice('Ничего не найдено','Поиск только среди сохранённых контактов.');}
 }
 function renderContacts(s){const modal=s.kind==='contactConfirm'||s.kind==='contactRecovery',list=s.kind==='contacts',pendingSave=s.kind==='contactPending';
  $('contact-background').toggleAttribute('inert',modal);$('contacts-back').disabled=pendingSave||s.kind==='contactsLoading'||modal;$('contacts-plus').hidden=!list||s.readOnly===true;$('contacts-plus').disabled=modal||s.readOnly===true;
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
  if(list||s.kind==='contactConfirm')timer=setTimeout(()=>{if(state===s)render({kind:s.readOnly===true?'contactsError':'contactUnavailable',seq:s.seq});},s.remainingMs);
 }
 function fit(){phone.style.setProperty('--scale',String(Math.min(innerWidth/1920,innerHeight/1080)));}fit();window.addEventListener('resize',fit);
 function closeSettings(){$('settings-range').hidden=true;$('settings-range').disabled=true;$('settings-track').setAttribute('aria-disabled','true');if(settings){const old=settings;settings=null;old.view.close(old.lease);}}
 function hide(){garageScroll=null;closeSettings();$('screen').style.filter='';displayWorld({});clearTimeout(timer);phone.hidden=true;state=null;pending=false;retired=true;$('rows').replaceChildren();$('selected').replaceChildren();resetMessages();resetContacts();}
 function send(action,index){if(!gen||retired||!state||pending&&action!=='close'||!window.mp||typeof mp.trigger!=='function')return;try{pending=true;if(index===undefined)mp.trigger(NS+'action',gen,seq,action);else mp.trigger(NS+'action',gen,seq,action,index);}catch(_){hide();}}
 function card(v,i){const el=document.createElement(i===undefined?'div':'button');el.className='card';const thumb=document.createElement('span');thumb.className='thumb';thumb.textContent='—';const label=document.createElement('span');label.className='car-name';label.textContent=v?v.label:'Автомобиль';const owner=document.createElement('span');owner.className='ownership';owner.textContent=v?'Личный транспорт':'Принадлежность —';el.append(thumb,label,owner);if(i!==undefined){const ch=document.createElement('span');ch.className='chevron';ch.textContent='›';el.append(ch);el.addEventListener('click',()=>send('inspect',i));}return el;}
 function render(s){
  // Preserve only presentation position for a direct, still-confirmed
  // list -> detail -> identical list transition. Never retain row authority
  // or scroll across a fresh read, another page, expiry, or app switch.
  const rows=$('rows'),prior=state;
  const samePage=(a,b)=>a.hasMore===b.hasMore&&a.vehicles.length===b.vehicles.length&&a.vehicles.every((v,i)=>v.model===b.vehicles[i].model&&v.label===b.vehicles[i].label&&v.registryState===b.vehicles[i].registryState);
  let restore=0;
  if(prior?.kind==='list'&&s.kind==='detail'&&s.seq===prior.seq+1&&Number.isFinite(rows.scrollTop)&&rows.scrollTop>=0)garageScroll={page:prior,top:rows.scrollTop,detailSeq:s.seq};
  else{
   if(prior?.kind==='detail'&&s.kind==='list'&&garageScroll?.detailSeq===prior.seq&&s.seq===prior.seq+1&&samePage(garageScroll.page,s))restore=garageScroll.top;
   garageScroll=null;
  }
  closeSettings();clearTimeout(timer);state=s;pending=false;if(s.kind==='lock')$('screen').style.filter='appearanceBrightness' in s?window.regalPhoneBrightness.brightnessCss(s.appearanceBrightness):'';phone.hidden=false;$('screen').classList.toggle('shell',s.kind==='home'||s.kind==='lock');$('lock').hidden=s.kind!=='lock';$('home').hidden=s.kind!=='home';$('garage').hidden=['lock','home','weather','calendar',...messageKinds,...contactKinds].includes(s.kind);$('weather-app').hidden=s.kind!=='weather';$('calendar-app').hidden=s.kind!=='calendar';calendarLabel();$('open-settings').disabled=s.settingsEnabled!==true;$('open-settings').setAttribute('aria-disabled',String(s.settingsEnabled!==true));$('open-settings').setAttribute('aria-label',s.settingsEnabled?'Настройки':'Настройки — недоступно');$('open-weather').disabled=s.weatherEnabled!==true;$('open-weather').setAttribute('aria-disabled',String(s.weatherEnabled!==true));$('open-weather').setAttribute('aria-label',s.weatherEnabled?'Погода':'Погода — недоступно');$('messages-app').hidden=!messageKinds.includes(s.kind);$('screen').classList.toggle('messages-screen',messageKinds.includes(s.kind)||contactKinds.includes(s.kind));$('contacts-app').hidden=!contactKinds.includes(s.kind);$('open-contacts').disabled=s.contactsEnabled!==true;$('open-contacts').setAttribute('aria-disabled',String(s.contactsEnabled!==true));$('open-contacts').setAttribute('aria-label',s.contactsEnabled?'Контакты':'Контакты — недоступно');resetContacts();$('open-messages').disabled=s.messagesEnabled!==true;$('open-messages').setAttribute('aria-disabled',String(s.messagesEnabled!==true));$('open-messages').setAttribute('aria-label',s.messagesEnabled?'Сообщения':'Сообщения — недоступно');resetMessages();$('home-button').disabled=['lock','home','contactPending','contactsLoading','contactConfirm','contactRecovery','dialoguePending','dialogueUnknown','routePending'].includes(s.kind);$('back').disabled=s.kind==='routePending';$('rows').replaceChildren();$('selected').replaceChildren();$('detail').hidden=true;$('garage-inline').hidden=false;$('route-status').hidden=true;$('message').hidden=true;$('retry').hidden=true;$('refresh').hidden=true;$('next').hidden=true;document.querySelector('.personal').classList.toggle('selected',s.kind==='list');
  if(messageKinds.includes(s.kind)){renderMessages(s);return;}
  if(contactKinds.includes(s.kind)){renderContacts(s);return;}
  if(s.kind==='list'){if(s.vehicles.length){for(let i=0;i<s.vehicles.length;i++)$('rows').append(card(s.vehicles[i],i));}else message('Нет личного транспорта','Список получен. Личные автомобили не найдены.',false);$('refresh').hidden=false;$('next').hidden=!s.hasMore;rows.scrollTop=restore;}
  if(s.kind==='loading')message('Загрузка транспорта…','Подождите немного.',false);
  if(s.kind==='error')message('Транспорт недоступен','Не удалось подтвердить доступ к списку.',true);
  if(s.kind==='detail'){$('detail').hidden=false;$('selected').append(card(s.vehicle));const states={unknown:'неизвестно',stored:'нет активной записи',active:'активная запись',busy:'операция ожидается',unavailable:'недоступно'};$('detail-copy').textContent='Не удалось подтвердить местоположение автомобиля. Маршрут не построен. Доставка недоступна. Реестр: '+states[s.vehicle.registryState]+'.';}
  if(['routePending','routeUnknown'].includes(s.kind)){$('detail').hidden=false;$('garage-inline').hidden=true;$('selected').append(card(s.vehicle));$('route-status').hidden=false;const checking=s.kind==='routePending';$('route-status-title').textContent=checking?'Проверяем маршрут…':'Результат неизвестен';$('route-status-copy').textContent=checking?'Телефон закроется только после подтверждения точки маршрута игрой.':'Проверьте сведения автомобиля. Не запрашивайте маршрут повторно.';$('route-status-refresh').textContent=checking?'Подождите':'Обновить сведения';$('route-status-refresh').disabled=checking;
    if(s.vehicle)timer=setTimeout(()=>{if(state===s)render({...s,vehicle:null});},s.remainingMs);}
  if(s.kind==='list'||s.kind==='detail')timer=setTimeout(()=>{if(state===s)render({kind:'error',seq:s.seq});},s.remainingMs);
 }
 function message(title,copy,retry){$('message').hidden=false;$('message-title').textContent=title;$('message-copy').textContent=copy;$('retry').hidden=!retry;}
 if(window.mp&&mp.events&&typeof mp.events.add==='function'){
   mp.events.add(NS+'bind',g=>{if(!gen&&!retired&&token(g)){gen=g;seq=0;}});
   mp.events.add(NS+'state',(g,raw)=>{if(retired||g!==gen||!gen)return;const s=parse(raw);if(!s){hide();return;}if(s.seq<=seq)return;seq=s.seq;render(s);});
   mp.events.add(NS+'world',(g,raw)=>{if(retired||g!==gen||!state)return;displayWorld(parseWorld(raw)||{});});
   // Frames require the explicit current QA Home capability and exact owning channel. Outgoing CEF Settings events are untrusted hints only.
   mp.events.add(NS+'settingsFrame',(g,homeSeq,id,raw)=>{
    if(retired||g!==gen||!state||state.kind!=='home'||state.settingsEnabled!==true||seq!==homeSeq||!Number.isSafeInteger(id)||id<1)return;
    const v=window.regalPhoneSettingsView.parseSettings(raw);if(!v)return;
    if(!settings){
     if(id<=settingsCount||v.seq!==1)return;
     const lease={},entry={id,lease,view:null};settings=entry;settingsCount=id;
     entry.view=window.regalPhoneSettingsView.createSettingsView({accepted:true,lease,document,current:l=>!retired&&settings===entry&&l===lease&&gen===g&&seq===homeSeq});
     if(!entry.view){settings=null;return;}
    }
    if(settings.id!==id)return;
    if(!settings.view.present(settings.lease,raw)){if(!settings.view.pulse(settings.lease)){closeSettings();$('screen').style.filter='';render(state);}return;}
    pending=false;settings.revision=v.seq;settings.kind=v.kind;
    const qa=state.settingsEnabled===true;
    $('settings-back').disabled=!qa;$('settings-back').setAttribute('aria-label',qa?'Назад':'Назад — недоступно');
    const range=$('settings-range');range.hidden=!qa||v.kind!=='ready';range.disabled=range.hidden;$('settings-track').setAttribute('aria-disabled',String(range.disabled));if('brightness' in v)range.value=String(v.brightness);
    $('home').hidden=true;$('home-button').disabled=true;$('screen').classList.toggle('shell',false);
    // Only confirmed local readback changes the phone screen, not GTA, HUD or the game world.
    if(v.kind==='ready')$('screen').style.filter=window.regalPhoneBrightness.brightnessCss(v.brightness);
    else if(v.kind==='unknown'||v.kind==='unavailable')$('screen').style.filter='';
   });
   mp.events.add(NS+'settingsClose',(g,homeSeq,id)=>{if(!retired&&g===gen&&seq===homeSeq&&settings?.id===id){closeSettings();render(state);}});
   mp.events.add(NS+'hide',g=>{if(gen&&g===gen)hide();});
 }
 $('open-contacts').addEventListener('click',()=>send('contacts'));$('contacts-back').addEventListener('click',()=>send('back'));$('contacts-plus').addEventListener('click',()=>send('contactNoTarget'));$('contacts-search').addEventListener('input',()=>{if(state?.kind==='contacts'&&!pending)contactRows(state,$('contacts-search').value);});
 $('contact-main-action').addEventListener('click',()=>send(state.kind==='contactNoTarget'?'contactDone':'contactRefresh'));$('contact-sheet-primary').addEventListener('click',()=>send(state.kind==='contactConfirm'?'contactApply':'contactRefresh'));$('contact-sheet-cancel').addEventListener('click',()=>send('contactCancel'));
 $('open-messages').addEventListener('click',()=>send('messages'));$('open-compose').addEventListener('click',()=>send('compose'));$('compose-back').addEventListener('click',()=>send('back'));$('dialogue-refresh').addEventListener('click',()=>send('dialogueRefresh'));$('message-input').addEventListener('input',updateSend);$('message-send').addEventListener('click',()=>{if(readyToSend()){const text=$('message-input').value;$('message-input').disabled=true;$('message-send').disabled=true;send('sendMessage',text);}});for(const id of ['messages-back','dialogue-back'])$(id).addEventListener('click',()=>send('back'));$('messages-refresh').addEventListener('click',()=>send('messagesRefresh'));$('messages-more').addEventListener('click',()=>send(state.kind==='dialogue'?'olderMessages':'olderThreads'));
 function settingsHint(name,...args){
  if(retired||!state?.settingsEnabled||!settings||!window.mp||typeof mp.trigger!=='function')return;
  try{mp.trigger(NS+'action',gen,seq,name,settings.id,...args);}catch(_){hide();}
 }
 $('open-settings').addEventListener('click',()=>send('settings'));
 $('settings-back').addEventListener('click',()=>settingsHint('settingsClose'));
 $('settings-range').addEventListener('change',()=>{if(settings?.kind==='ready'&&!$('settings-range').disabled)settingsHint('settingsHint',settings.revision,Number($('settings-range').value));});
 $('calendar-preview').addEventListener('click',()=>send('calendar'));$('calendar-back').addEventListener('click',()=>send('back'));
 $('open-weather').addEventListener('click',()=>send('weather'));$('weather-back').addEventListener('click',()=>send('back'));
 $('unlock').addEventListener('click',()=>send('unlock'));$('open-garage').addEventListener('click',()=>send('garage'));$('back').addEventListener('click',()=>send('back'));$('home-button').addEventListener('click',()=>{if(!$('home-button').disabled)send('home');});for(const id of ['refresh','retry','refresh-detail','route-status-refresh'])$(id).addEventListener('click',()=>send('refresh'));$('close-detail').addEventListener('click',()=>send('back'));$('next').addEventListener('click',()=>send('next'));document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();send('close');}});
})();
