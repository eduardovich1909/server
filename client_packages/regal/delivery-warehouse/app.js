'use strict';
(()=>{
  const NS='regal:deliveryWarehouseUI:',$=id=>document.getElementById(id);
  const rows=[...document.querySelectorAll('.offer')];
  const labels={trainee:'СТАЖЁР',courier:'КУРЬЕР',senior:'СТАРШИЙ КУРЬЕР',forwarder:'ЭКСПЕДИТОР'};
  const baseText=rows.map(row=>row.querySelector('small').textContent);
  let offers=[],batches=[],selected=null,pending=false,closed=false;
  const emit=(name,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name,...args);};
  const money=s=>'$'+String(s).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  const currentBatch=()=>batches.find(o=>'batch:'+o.groupId===selected);
  const batchChoice=()=>currentBatch()||batches.slice().sort((a,b)=>b.count-a.count)[0];
  function draw(){
    for(const [i,row] of rows.entries()){
      const o=row.dataset.kind==='batch'?batchChoice():offers.find(v=>v.type===row.dataset.kind);
      row.disabled=!o||pending;row.setAttribute('aria-pressed',String(!!o&&(o.routeId||'batch:'+o.groupId)===selected));
      row.querySelector('span').textContent=o?money(o.reward):'Недоступно';
      const small=row.querySelector('small');small.textContent=row.dataset.kind==='batch'&&o?o.count+(o.count===5?' адресов':' адреса')+(batches.length>1&&currentBatch()?' • повторный выбор меняет объём':' • выберите порядок'):o?.type==='fragile'?'Берегите груз в дороге':o?.scope==='city'?'По городу • 1 адрес':baseText[i];small.title=o?.address||'';
    }
    $('start').disabled=!selected||pending;
    if(!pending&&offers.find(o=>o.routeId===selected)?.type==='fragile'&&!$('status').dataset.error)$('status').textContent='Повреждение груза: без оплаты и XP.';
    else if(!pending&&!$('status').dataset.error)$('status').textContent=currentBatch()?(batches.length>1?'Повторный выбор строки меняет объём.':'Выберите порядок доставки после загрузки.'):offers.length?'Доступна одна посылка за выезд.':'Нет доступных заказов.';
    $('start').textContent=currentBatch()?'Загрузить '+currentBatch().count+(currentBatch().count===5?' отправлений':' отправления'):'Загрузить 1 отправление';
  }
  function state(raw){if(closed)return;let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}if(!d||!Array.isArray(d.offers))return;
    offers=d.offers;batches=Array.isArray(d.batches)?d.batches:[];pending=false;
    $('rank').textContent=Object.prototype.hasOwnProperty.call(labels,d.rank)?labels[d.rank]:'—';
    if(!offers.some(o=>o.routeId===selected)&&!currentBatch())selected=offers[0]?.routeId??(batchChoice()?'batch:'+batchChoice().groupId:null);
    const message={recipientUnavailable:'Получатель сейчас недоступен.',monitorRequired:'Нужен исправный служебный транспорт.',rankRequired:'Нужен более высокий ранг.',licenseRequired:'Нужна действующая категория прав.',full:'Нет свободного места в личном инвентаре.',busy:'Сначала завершите действующий заказ.',invalid:'Рейс недоступен.',position:'Подойдите к зоне выдачи.',missing:'Не найдена посылка. Обратитесь к диспетчеру.',conflict:'Повторите попытку.',unavailable:'Нет связи со складом.',denied:'Нет доступа к заказу.'}[d.error];
    $('status').dataset.error=message?'1':'';
    $('status').textContent=message||(offers.length?'Доступна одна посылка за выезд.':'Нет доступных заказов.');draw();
  }
  for(const row of rows)row.addEventListener('click',()=>{if(pending||closed)return;const o=row.dataset.kind==='batch'?(currentBatch()&&batches.length>1?batches.find(v=>v.groupId!==currentBatch().groupId):batchChoice()):offers.find(v=>v.type===row.dataset.kind);if(o){selected=o.routeId||'batch:'+o.groupId;$('status').dataset.error='';draw();}});
  $('start').addEventListener('click',()=>{if(selected&&!pending&&!closed)emit(currentBatch()?'batchStart':'start',currentBatch()?.groupId??selected);});
  const close=()=>{if(!closed){closed=true;emit('close');}};
  $('close').addEventListener('click',close);document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add){mp.events.add(NS+'state',state);mp.events.add(NS+'pending',()=>{pending=true;$('status').textContent='Подтверждение склада…';draw();});}
  emit('ready');
})();
