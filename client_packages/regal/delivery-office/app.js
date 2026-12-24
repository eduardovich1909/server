'use strict';
(()=>{
  const NS='regal:deliveryOfficeUI:', $=id=>document.getElementById(id);
  const emit=(name,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name,...args);};
  const money=v=>'$'+String(v).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
  let closed=false,pending=false,action=null,mode='walk',current=null;
  const modes=['walk','scooter','van'];
  function selectOptions(d){
    const active=d.shift?.state==='active',service=d.service,assigned=service?.assigned===true,transportAvailable=service?.transportAvailable===true;
    if(active)mode=d.shift.transport||'walk';
    else if(mode!=='walk'&&service?.[mode]!==true)mode='walk';
    for(const key of modes){
      const button=$(key),allowed=key==='walk'||transportAvailable&&service?.[key]===true;
      const restore=active&&key!=='walk'&&key===mode&&allowed&&!assigned&&d.code!=='returnPending';
      const enabled=!pending&&(!active&&allowed||restore);
      button.disabled=!enabled;button.setAttribute('aria-disabled',String(!enabled));button.setAttribute('aria-pressed',String(key===mode));button.classList.toggle('active',key===mode);
      const badge=button.querySelector('span'),detail=button.querySelector('small');
      if(key==='walk')badge.textContent=active?(key===mode?'На смене':'После смены'):'Доступно';
      else{
        badge.textContent=!transportAvailable?'Недоступно':restore?'Восстановить':active&&key===mode?(assigned?'На смене':'Нет ТС'):allowed?(active?'После смены':'Доступно'):key==='van'&&service?.rank?.level!==4?'Ур. 4':key==='scooter'?'Права A':'Права B';
        detail.textContent=!transportAvailable?'Служебный транспорт недоступен':restore?'Получить служебный транспорт заново':allowed?'Короткие рейсы  •  Бесплатно':key==='scooter'?'Требуются права категории A':'Требуются права категории B';
      }
    }
  }
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  function draw(raw){
    if(closed)return;
    let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}
    if(!d)return;pending=false;current=d;
    const s=d.shift,r=d.report;
    if(s?.state==='ended'&&r&&['ended','replayed'].includes(d.code)){
      action=null;$('dispatcher').hidden=true;$('report').hidden=false;
      $('earned').textContent=money(r.earned);$('earned').title=money(r.earned);
      $('rate').textContent=r.seconds>0?money((BigInt(r.earned)*3600n/BigInt(r.seconds)).toString())+' / ч':'— / ч';$('rate').title=$('rate').textContent;
      $('deliveries').textContent=String(r.deliveries);
      $('duration').textContent=r.seconds<60?r.seconds+' с':Math.floor(r.seconds/60)+' мин';
      $('xp').textContent='+'+r.xp+' XP';
      $('report-subtitle').textContent=s.transport==='scooter'?'Смена на скутере завершена':s.transport==='van'?'Смена на фургоне завершена':'Пешая смена закрыта диспетчером';
      $('progress-note').textContent=d.service?d.service.rank.label+'  •  '+d.service.xp+' XP':'Ранги и пороги опыта пока недоступны на стенде.';return;
    }
    $('dispatcher').hidden=false;$('report').hidden=true;
    if(d.code==='notReady'){
      action=null;$('rank').textContent='—';$('title').textContent='Диспетчер недоступен';$('description').textContent='Подключение не подтверждено.';$('options').hidden=true;$('action').hidden=true;$('action').disabled=true;$('status').textContent='Закройте окно и обратитесь к диспетчеру снова.';return;
    }
    const active=s?.state==='active';
    const motorBlocked=active&&['scooter','van'].includes(s.transport)&&d.service?.transportAvailable!==true;
    action=active?(motorBlocked?null:'end'):d.code==='ready'||['activityBusy','invalid','denied','conflict','licenseRequired','rankRequired','capacity','blocked','occupied','busy'].includes(d.code)?'start':null;
    $('rank').textContent=(d.service?.rank?.label||'—').toUpperCase();selectOptions(d);
    $('title').textContent=active?'Смена начата':'Начать смену';
    $('description').textContent=active?(d.uniformStatus==='worn'?'Служебная форма надета.':d.uniformStatus==='unavailable'?'Форму надеть не удалось.':s.transport==='scooter'?'Смена на скутере сохранена.':s.transport==='van'?'Смена на фургоне сохранена.':'Пешая смена сохранена.'):(d.uniformStatus==='available'?'Форма выдаётся бесплатно на смену.':'Униформа пока недоступна на стенде.');
    $('options').hidden=false;$('action').hidden=!action;$('action').disabled=!action;
    $('action').textContent=active?'Завершить смену':'Выйти на смену   →';
    const error={activityBusy:'Завершите экзамен или другую рабочую операцию.',busy:'Завершите активный заказ.',denied:'Действие недоступно.',invalid:'Транспорт недоступен.',unavailable:'Нет связи. Повторите попытку.',conflict:'Повторите попытку.',licenseRequired:'Нет необходимых водительских прав.',rankRequired:'Недостаточный ранг профессии.',capacity:'Все служебные места заняты.',blocked:'Площадка занята. Попробуйте позже.',occupied:'Освободите площадку.',returnRequired:'Верните пустой транспорт на служебное место.',transportRequired:'Восстановите транспорт у диспетчера.',returnPending:'Транспорт возвращён. Завершите смену.'}[d.code];
    $('status').textContent=error||(motorBlocked?'Служебный транспорт недоступен. Обратитесь к диспетчеру позже.':active?(s.transport&&s.transport!=='walk'&&!d.service?.assigned?'Восстановите транспорт или завершите смену.':d.ordersReady===true?'Получите заказ на складе.':'Выдача заказов пока недоступна на стенде.'):'');
  }
  $('action').addEventListener('click',()=>{if(action&&!pending&&!closed){if(action==='start'&&mode!=='walk')emit(action,mode);else emit(action);}});
  for(const key of modes)$(key).addEventListener('click',()=>{
    if(pending||closed||!current||$(key).disabled)return;
    if(current.shift?.state==='active'){if(key===current.shift.transport&&key!=='walk')emit('restore');return;}
    mode=key;selectOptions(current);
  });
  const close=()=>{if(!closed){closed=true;emit('close');}};
  for(const id of ['close','report-close','done'])$(id).addEventListener('click',close);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add){mp.events.add(NS+'state',draw);mp.events.add(NS+'cooldown',()=>{$('status').textContent='Повторите через секунду.';});mp.events.add(NS+'pending',()=>{pending=true;$('action').disabled=true;if(current)selectOptions(current);$('status').textContent='Подтверждение…';});}
  emit('ready');
})();
