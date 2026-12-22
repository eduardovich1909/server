'use strict';
(()=>{
  const NS='regal:deliveryOfficeUI:', $=id=>document.getElementById(id);
  const emit=(name)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name);};
  const money=v=>'$'+String(v).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
  let closed=false,pending=false,action=null;
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  function draw(raw){
    if(closed)return;
    let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}
    if(!d)return;pending=false;
    const s=d.shift,r=d.report;
    if(s?.state==='ended'&&r&&['ended','replayed'].includes(d.code)){
      action=null;$('dispatcher').hidden=true;$('report').hidden=false;
      $('earned').textContent=money(r.earned);$('earned').title=money(r.earned);
      $('rate').textContent=r.seconds>0?money((BigInt(r.earned)*3600n/BigInt(r.seconds)).toString())+' / ч':'— / ч';$('rate').title=$('rate').textContent;
      $('deliveries').textContent=String(r.deliveries);
      $('duration').textContent=r.seconds<60?r.seconds+' с':Math.floor(r.seconds/60)+' мин';
      $('xp').textContent='+'+r.xp+' XP';return;
    }
    $('dispatcher').hidden=false;$('report').hidden=true;
    if(d.code==='notReady'){
      action=null;$('title').textContent='Диспетчер недоступен';$('description').textContent='Подключение не подтверждено.';$('options').hidden=true;$('action').hidden=true;$('action').disabled=true;$('status').textContent='Закройте окно и обратитесь к диспетчеру снова.';return;
    }
    const active=s?.state==='active';
    action=active?'end':d.code==='ready'||['invalid','denied','unavailable','conflict'].includes(d.code)?'start':null;
    $('title').textContent=active?'Смена начата':'Начать смену';
    $('description').textContent=active?(d.uniformStatus==='worn'?'Служебная форма надета.':d.uniformStatus==='unavailable'?'Форму надеть не удалось.':'Пешая смена сохранена.'):(d.uniformStatus==='available'?'Форма выдаётся бесплатно на смену.':'Униформа пока недоступна на стенде.');
    $('options').hidden=false;$('action').hidden=!action;$('action').disabled=!action;
    $('action').textContent=active?'Завершить смену':'Выйти на смену   →';
    const error={busy:'Завершите активный заказ.',denied:'Действие недоступно.',invalid:'Транспорт недоступен.',unavailable:'Нет связи. Повторите попытку.',conflict:'Повторите попытку.'}[d.code];
    $('status').textContent=error||(active?(d.ordersReady===true?'Получите заказ на складе.':'Выдача заказов пока недоступна на стенде.'):'');
  }
  $('action').addEventListener('click',()=>{if(action&&!pending&&!closed)emit(action);});
  const close=()=>{if(!closed){closed=true;emit('close');}};
  for(const id of ['close','report-close','done'])$(id).addEventListener('click',close);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add){mp.events.add(NS+'state',draw);mp.events.add(NS+'cooldown',()=>{$('status').textContent='Повторите через секунду.';});mp.events.add(NS+'pending',()=>{pending=true;$('action').disabled=true;$('status').textContent='Подтверждение…';});}
  emit('ready');
})();
