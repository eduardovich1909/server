'use strict';
(()=>{
 const UI='regal:dealerUI:',$=id=>document.getElementById(id);
 // No browser-local demo catalog. The UI remains hidden without the native
 // channel; browser tests provide its snapshots explicitly.
 const bridge=typeof window.mp?.trigger==='function'&&typeof window.mp?.events?.add==='function';
 if(!bridge)return;
 let generation=null,disposed=false,timer=null;
 const send=(name,...args)=>{if(generation)window.mp.trigger(UI+name,generation,...args);};
 const view=window.RegalDealerView.createDealerView({emit:send});
 const names={premium:'Premium Deluxe',albany:'Albany',benefactor:'Benefactor',vapid:'Vapid',luxury:'Luxury Autos',jobuilt:'JoBuilt',regal:'Regal Motors'};
 const states={
  opening:['Получаем предложения','Ожидаем подтверждённый список автомобилей от сервера.'],
  empty:['Нет предложений','В этом автосалоне сейчас нет доступных автомобилей. Закройте окно и попробуйте позже.'],
  insufficient:['Недостаточно наличных','Для покупки необходимо иметь полную сумму.'],
  confirm:['Подтвердите покупку','Оплата только наличными. Цена действует до истечения предложения.','Купить за наличные','confirm'],
  buying:['Проверяем покупку','Запрос отправлен. Дождитесь подтверждения сервера.'],
  settling:['Уточняем результат','Проверяем квитанцию. Не отправляйте новую покупку.'],
  unknown:['Результат не подтверждён','Списание пока не удалось подтвердить или опровергнуть. Повторить можно только проверку.','Проверить покупку','retry'],
  purchased:['Автомобиль приобретён','Подтвердите, что ознакомились с квитанцией.','Понятно','acknowledge'],
  acknowledging:['Подтверждаем квитанцию','Ожидаем ответ сервера. Новая покупка недоступна.'],
  recovering:['Проверяем квитанцию','Восстанавливаем подтверждённые данные предыдущей покупки.'],
  recoveryUnknown:['Не удалось проверить квитанцию','Новые покупки недоступны до подтверждённой сверки.','Проверить квитанцию','retry'],
  error:['Предложение недоступно','Не удалось получить или использовать актуальное предложение. Закройте окно и откройте салон заново.']
 };
 const money=v=>'$'+v.replace(/\B(?=(\d{3})+(?!\d))/g,' ');
 const countdown=ms=>{const secs=Math.ceil(ms/1000);return 'Предложение: 00:'+String(secs).padStart(2,'0');};
 function set(id,value){const n=$(id);if(n.textContent!==value)n.textContent=value;}
 function field(id,value,limit){const n=$(id);n.hidden=!value;set(id,value||'');if(limit){n.classList.toggle('long',!!value&&value.length>limit);if(id==='vehicle')n.classList.toggle('very-long',!!value&&value.length>35);}}
 let action=null,lastKind='hidden',lastPaint=null,lastDealer=null;
 function dots(index,count){const n=$('dots');n.replaceChildren();if(count>10)return;for(let i=1;i<=count;i++){const img=document.createElement('img');img.alt='';img.src=i===index?'assets/dot-active.svg':'assets/dot-idle.svg';n.appendChild(img);}}
 function renderControls(){
  const c=view.controls(),n=$('preview-controls'),focused=n.contains(document.activeElement);
  n.hidden=!c;
  $('zoom-out').disabled=!c||c.zoom===0;$('zoom-in').disabled=!c||c.zoom===100;
  if(focused&&(n.hidden||document.activeElement.disabled))($('primary').hidden?$('close'):$('primary')).focus({preventScroll:true});
 }
 function render(){
  const s=view.sample(),kind=s.kind,previous=lastKind;
  const paint=JSON.stringify({...s,...(s.remainingMs!==undefined?{remainingMs:Math.ceil(s.remainingMs/1000)}:{})});if(paint===lastPaint){renderControls();return;}lastPaint=paint;lastKind=kind;action=null;
  $('shop').hidden=kind==='hidden';if(kind==='hidden'){renderControls();return;}
  const receipt=s.receipt,shown=['offer','insufficient','confirm'].includes(kind);
  const p=$('primary'),cockpit=$('cockpit');
  cockpit.className='panel cockpit '+kind+(receipt?' receipt':'');
  $('selection').hidden=!shown&&!receipt;$('navigation').hidden=!shown;$('receipt-label').hidden=!receipt;
  $('specs').hidden=!['offer','insufficient'].includes(kind);
  if(s.dealerId)lastDealer=s.dealerId;
  set('dealer-title',receipt||['recovering','recoveryUnknown','acknowledging','purchased'].includes(kind)?'Квитанция':Object.prototype.hasOwnProperty.call(names,lastDealer)?names[lastDealer]:'Выбор автомобиля');
  if(shown){field('vehicle',s.model.label,18);set('selection-label','Каталог');set('index',s.index+' / '+s.count);dots(s.index,s.count);$('prev').disabled=$('next').disabled=s.count<2||kind==='confirm';}
  else if(receipt){field('vehicle',receipt.vehicle.label,18);set('selection-label','Предыдущая покупка');set('index','');dots(0,0);}
  else{field('vehicle','',18);set('selection-label','');set('index','');dots(0,0);}
  let title='',price='',balance='',note='',lifetime='',cta='',priceLabel='';
  if(kind==='offer'){
   priceLabel='Стоимость';price=money(s.price);balance='Наличные: '+money(s.balance);lifetime=countdown(s.remainingMs);cta='Купить';action='begin';
  }else{
   const item=states[kind]||states.error;let method;[title,note,cta,method]=item;
   if(kind==='recovering'&&receipt)note='Сверяем подтверждение. Сумма и автомобиль уже сохранены.';
   if(kind==='recoveryUnknown'&&receipt){title='Квитанция сохранена';note='Не удалось подтвердить ознакомление. Проверим состояние, не повторяя оплату.';}
   if(kind==='confirm'||kind==='insufficient'){if(kind==='confirm'){priceLabel='К оплате наличными';note='Сумма действует до истечения предложения.';}price=money(s.price);balance=(kind==='confirm'?'Наличные: ':'Доступно: ')+money(s.balance);}
   if(kind==='insufficient')lifetime=countdown(s.remainingMs);
   if(receipt){priceLabel='Оплачено';price=money(receipt.price);balance='После покупки: '+money(receipt.balanceAfter)+' наличными';}
   if(cta)action=method;
  }
  field('state-title',title);field('price-label',priceLabel);field('price',price,12);field('balance',balance);field('note',note);field('lifetime',lifetime);set('primary',cta||'');
  p.classList.toggle('accent',['begin','confirm','acknowledge'].includes(action));
  $('secondary').hidden=kind!=='confirm';p.hidden=!action;p.disabled=!action;
  // Do not move focus on timer/snapshot refresh. On a state transition,
  // focus the new primary control only if the previous control disappeared.
  if(previous!==kind){
   const active=document.activeElement;
   if(active===document.body||active?.hidden||active?.disabled||active?.closest('[hidden]'))(action?p:$('close')).focus({preventScroll:true});
  }
  view.present();renderControls();
 }
 function call(method,...args){if(disposed)return;if(typeof view[method]==='function')view[method](...args);render();if(method==='close'){disposed=true;window.clearInterval(timer);}}
 for(const [id,action] of [['rotate-left','left'],['rotate-right','right'],['zoom-out','out'],['zoom-in','in']])$(id).addEventListener('click',()=>{if(!disposed&&!$(id).disabled&&view.control(action))renderControls();});
 $('prev').addEventListener('click',()=>call('move',-1));$('next').addEventListener('click',()=>call('move',1));
 $('primary').addEventListener('click',()=>{if(action&&!$('primary').disabled)call(action);});
 $('secondary').addEventListener('click',()=>call('cancel'));
 $('close').addEventListener('click',()=>call('close'));
 document.addEventListener('keydown',e=>{
  if($('shop').hidden)return;
  if(e.repeat){if(e.key==='Enter'||e.key===' '||e.key==='Escape')e.preventDefault();return;}
  if(e.key==='Escape'){e.preventDefault();call('close');}
  else if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&!$('preview-controls').contains(document.activeElement)){if(view.move(e.key==='ArrowLeft'?-1:1)){e.preventDefault();render();}}
 });
 // The native owner binds this browser only after its exact DOM-ready event.
 // Old browser events cannot act in a newer generation. The generation is
 // a correlation value, not authority to buy or an account credential.
 const current=g=>!disposed&&generation!==null&&g===generation;
 window.mp.events.add(UI+'bind',(g,...extra)=>{
  if(disposed||extra.length||typeof g!=='string'||!/^[0-9a-f]{32}$/.test(g)||generation!==null&&generation!==g)return;
  generation=g;send('ready');
 });
 window.mp.events.add(UI+'state',(g,raw,...extra)=>{if(current(g)&&!extra.length){view.update(raw);render();}});
 window.mp.events.add(UI+'previewStatus',(g,raw,...extra)=>{if(current(g)&&!extra.length){view.previewStatus(raw);renderControls();}});
 window.mp.events.add(UI+'rejected',(g,id,...extra)=>{if(current(g)&&!extra.length){view.rejected(id);render();}});
 timer=window.setInterval(render,200);
})();
