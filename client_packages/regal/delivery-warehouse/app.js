'use strict';
(()=>{
  const NS='regal:deliveryWarehouseUI:',$=id=>document.getElementById(id);
  const rows=[...document.querySelectorAll('.offer')];
  const labels={trainee:'СТАЖЁР',courier:'КУРЬЕР',senior:'СТАРШИЙ КУРЬЕР',forwarder:'ЭКСПЕДИТОР'};
  const baseText=rows.map(row=>row.querySelector('small').textContent);
  let offers=[],selected=null,pending=false,closed=false;
  const emit=(name,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name,...args);};
  const money=s=>'$'+String(s).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  function draw(){
    for(const [i,row] of rows.entries()){
      const o=offers.find(v=>v.type===row.dataset.kind);
      row.disabled=!o||pending;row.setAttribute('aria-pressed',String(!!o&&o.routeId===selected));
      row.querySelector('span').textContent=o?money(o.reward):'Недоступно';
      const small=row.querySelector('small');small.textContent=o?.type==='fragile'?'Берегите груз в дороге':o?.scope==='city'?'По городу • 1 адрес':baseText[i];small.title=o?.address||'';
    }
    $('start').disabled=!selected||pending;
    if(!pending&&offers.find(o=>o.routeId===selected)?.type==='fragile'&&!$('status').dataset.error)$('status').textContent='Повреждение груза: без оплаты и XP.';
    else if(!pending&&!$('status').dataset.error)$('status').textContent=offers.length?'Доступна одна посылка за выезд.':'Нет доступных заказов.';
    $('start').textContent='Загрузить 1 отправление';
  }
  function state(raw){if(closed)return;let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}if(!d||!Array.isArray(d.offers))return;
    offers=d.offers;pending=false;
    $('rank').textContent=Object.prototype.hasOwnProperty.call(labels,d.rank)?labels[d.rank]:'—';
    if(!offers.some(o=>o.routeId===selected))selected=offers[0]?.routeId??null;
    const message={monitorRequired:'Нужен исправный служебный транспорт.',rankRequired:'Нужен ранг Курьер или выше.',licenseRequired:'Нужна действующая категория прав.',full:'Нет свободного места в личном инвентаре.',busy:'Сначала завершите действующий заказ.',invalid:'Рейс недоступен.',position:'Подойдите к зоне выдачи.',missing:'Не найдена посылка. Обратитесь к диспетчеру.',conflict:'Повторите попытку.',unavailable:'Нет связи со складом.',denied:'Нет доступа к заказу.'}[d.error];
    $('status').dataset.error=message?'1':'';
    $('status').textContent=message||(offers.length?'Доступна одна посылка за выезд.':'Нет доступных заказов.');draw();
  }
  for(const row of rows)row.addEventListener('click',()=>{if(pending||closed)return;const o=offers.find(v=>v.type===row.dataset.kind);if(o){selected=o.routeId;$('status').dataset.error='';draw();}});
  $('start').addEventListener('click',()=>{if(selected&&!pending&&!closed)emit('start',selected);});
  const close=()=>{if(!closed){closed=true;emit('close');}};
  $('close').addEventListener('click',close);document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add){mp.events.add(NS+'state',state);mp.events.add(NS+'pending',()=>{pending=true;$('status').textContent='Подтверждение склада…';draw();});}
  emit('ready');
})();
