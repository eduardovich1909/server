'use strict';
(()=>{
  const $=id=>document.getElementById(id),stage=$('stage'),ns='regal:fleecaUI:';
  const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740991n;
  const fmt=v=>money(v)?'$'+v.replace(/\B(?=(\d{3})+(?!\d))/g,' '):'—';
  const token=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
  let generation=null,revision=0,mode=null;
  function resize(){stage.style.setProperty('--scale',Math.min(innerWidth/1920,innerHeight/1080));}
  addEventListener('resize',resize);resize();
  const set=(id,v)=>{$(id).textContent=v;};
  function fit(id,size){const e=$(id);e.style.fontSize=size+'px';while((e.scrollWidth>e.clientWidth||e.scrollHeight>e.clientHeight)&&size>12)e.style.fontSize=--size+'px';}
  function render(v){
    const historical=v.kind==='receipt',atm=v.kind==='atm',unknown=v.kind==='unknown',recoverable=unknown&&v.canRecover===true;
    const cash=['deposit','withdraw'].includes(v.operation),deposit=v.operation==='deposit';
    const receipt=historical&&money(v.amount)&&money(v.fee)&&money(v.total)&&BigInt(v.amount)+BigInt(v.fee)===BigInt(v.total)&&money(v.account)&&
      (cash?v.amount!=='0'&&v.fee==='0':(v.operation===undefined||v.operation==='transfer')&&typeof v.recipient==='string'&&v.recipient.length<=128);
    const cashView=cash&&(receipt||recoverable);
    mode=receipt?'receipt':atm?'atm':unknown?'unknown':'unavailable';
    set('balance','Личный счёт · баланс '+fmt(mode==='unavailable'&&v.kind==='unavailable'?v.balance:null));
    set('caption',receipt?'Историческая квитанция':'Только чтение');
    set('title',receipt?(cash?(deposit?'Пополнение выполнено':'Снятие выполнено'):'Перевод выполнен'):atm?'Счёт не открыт':unknown?'Результат неизвестен':'Операции недоступны');
    set('label',receipt?(cash?'Операция · сохранённая квитанция':'Получатель · сохранённая квитанция'):atm?'Канал операции':'Банковская операция');
    set('recipient',receipt?(cash?(deposit?'Банковский счёт':'Наличные'):v.recipient):cashView?(deposit?'Пополнение счёта':'Снятие наличных'):atm?'Банкомат':'Доступ не подтверждён');
    set('account',receipt?'Счёт: '+v.account:atm?'Банковский счёт не открыт':'Условия обслуживания неизвестны');
    set('amount-label',receipt?(cash?'Сумма операции':'Переведённая сумма'):'Сумма операции');
    set('amount',fmt(receipt?v.amount:null));set('summary',fmt(receipt?v.amount:null));set('fee',fmt(receipt?v.fee:null));
    set('total-label',receipt?'Списано по квитанции':'К списанию');set('total',fmt(receipt?v.total:null));
    set('hint',receipt?'История · не текущий баланс':atm?'Операция недоступна':'Нет подтверждённых условий');
    set('status',receipt?'Сохранённая квитанция. Текущий баланс — только после свежего чтения.':atm?'В банкомате открыть счёт нельзя. Обратитесь в отделение Fleeca при доступности услуги.':unknown?(recoverable?'Есть незавершённый запрос. Проверьте результат без повторной оплаты.':'Ответ не получен. Повторная оплата недоступна.'):'Доступ к счёту и условия обслуживания не подтверждены.');
    set('primary',receipt?'Обновить данные':recoverable?'Проверить результат':atm?'Открытие недоступно':'Операции недоступны');
    $('primary').className=receipt||recoverable?'read':'';$('primary').disabled=!receipt&&!recoverable;
    $('icon').src=cashView?(deposit?'assets/deposit.svg':'assets/withdraw.svg'):'assets/transfer.svg';stage.hidden=false;
    for(const [id,size] of [['recipient',24],['amount',50],['total',50],['summary',20],['fee',20],['balance',17]])fit(id,size);
  }
  function send(action){if(generation&&window.mp&&typeof mp.trigger==='function')mp.trigger(ns+'command',generation,action,revision);}
  function close(){if(!generation)return;send('close');generation=null;stage.hidden=true;mode=null;}
  $('back').addEventListener('click',close);
  $('primary').addEventListener('click',()=>{if(!['receipt','unknown'].includes(mode)||$('primary').disabled)return;$('primary').disabled=true;$('primary').className='';set('primary',mode==='receipt'?'Обновляем данные…':'Проверяем результат…');send(mode==='receipt'?'refresh':'recover');});
  addEventListener('keydown',e=>{if(e.key==='Escape')close();});
  if(window.mp&&mp.events&&typeof mp.events.add==='function'){
    mp.events.add(ns+'bind',g=>{if(!token(g)||generation)return;generation=g;revision=0;stage.hidden=true;mp.trigger(ns+'ready',g);});
    mp.events.add(ns+'state',(g,raw)=>{if(!generation||g!==generation||typeof raw!=='string'||raw.length>8192)return;
      try{const v=JSON.parse(raw);if(!v||!Number.isSafeInteger(v.revision)||v.revision<=revision||v.payable!==false)return;
        revision=v.revision;render(v);
      }catch(_){}
    });
    mp.events.add(ns+'invalidate',g=>{if(g===generation){generation=null;stage.hidden=true;mode=null;}});
  }
})();
