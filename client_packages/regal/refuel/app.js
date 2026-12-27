(function(){
  'use strict';
  const V=window.RegalRefuelView,$=id=>document.getElementById(id),panel=$('panel'),ns='regal:refuelUI:';
  if(!V||!window.mp||!mp.events||typeof mp.events.add!=='function'||typeof mp.trigger!=='function')return;
  const validQuote=q=>q&&typeof q.revision==='string'&&/^[1-9][0-9]{0,15}$/.test(q.revision)&&V.types.includes(q.type)&&q.type!=='Electro'&&V.isPolicyVersion(q.policyVersion)&&V.exactCost(q.quantityMl,q.pricePerLitre)===q.expectedCost&&q.expectedCost!==null&&Number.isInteger(q.remainingMs)&&q.remainingMs>=0&&q.remainingMs<=30000;
  const token=s=>typeof s==='string'&&/^[0-9a-f]{32}$/.test(s);
  let gen=null,closing=false,kind='closed',snap=null,type=null,quantity=0,mode='litres',quote=null,receipt=null,deadline=0,awaiting=false,historical=false;
  const send=(...args)=>{if(gen)mp.trigger(ns+'command',gen,...args);};
  const L=n=>Number.isInteger(n)?String(n/1000)+' л':'—',money=n=>n===null||n===undefined?'—':'$'+n;
  const current=()=>snap&&snap.fuels.find(f=>f.type===type);
  const payableQuote=()=>kind==='quoted'&&quote&&snap&&quote.policyVersion===snap.quotePolicyVersion&&V.select(snap,quote.type,quote.quantityMl)&&Date.now()<deadline;
  const frozen=()=>['quoting','paying','unknown','recovering','settled','stale','rejected','insufficient','capacity'].includes(kind)||awaiting;
  const messages={opening:'Проверяем доступность…',unavailable:'Недоступно',quoting:'Проверяем стоимость…',quoteError:'Не удалось получить стоимость',expired:'Предложение истекло',stale:'Условия изменились',insufficient:'Недостаточно наличных',capacity:'Недостаточно места в баке',rejected:'Оплата отклонена',paying:'Проверяем оплату…',unknown:'Результат оплаты неизвестен',recovering:'Проверяем результат…',settled:'Оплата подтверждена'};
  const buttons={};
  for(const t of V.types){const b=document.createElement('button');b.className='fuel';const n=document.createElement('strong'),price=document.createElement('span'),sub=document.createElement('span'),dot=document.createElement('i');n.textContent=t;price.className='price';sub.className='sub';sub.textContent=t==='Electro'?'Зарядка · кВт·ч':t==='Diesel'?'Дизель':'Бензин';dot.className='dot';b.append(n,price,sub,dot);$('fuels').append(b);buttons[t]={b,price,sub,dot};b.addEventListener('click',()=>{if(frozen())return;const f=snap&&snap.fuels.find(x=>x.type===t);if(!f||!f.bounds)return;type=t;quantity=f.bounds.maxQuantityMl?f.bounds.stepMl:0;quote=null;kind='selected';render();});}
  function render(){
    panel.hidden=kind==='closed';panel.classList.toggle('expanded',!!type);$('quantity').hidden=!type;
    $('station-no').textContent=snap?'АЗС №'+String(snap.station.displayNumber).padStart(2,'0'):'АЗС —';
    $('station-name').textContent=snap?snap.station.name:'—';$('vehicle-name').textContent=snap?snap.vehicle.name:'Модель —';$('recommended').textContent='Рекомендуемое топливо: '+(snap&&snap.vehicle.recommendedFuel||'—');
    const tank=historical?null:kind==='settled'&&receipt?receipt:snap&&snap.tank;$('zero').textContent=tank?'0 л':'—';$('capacity').textContent=tank?L(tank.capacityMl):'—';$('fuel-level').setAttribute('stroke-dasharray',tank?(tank.remainingMl/tank.capacityMl*100)+' 100':'0 100');
    // Expose the factual gauge value without adding the removed visual labels.
    const knownTank=tank&&Number.isInteger(tank.capacityMl)&&tank.capacityMl>0&&Number.isInteger(tank.remainingMl)&&tank.remainingMl>=0&&tank.remainingMl<=tank.capacityMl;
    $('tank').setAttribute('aria-label',knownTank?'Уровень топлива: '+L(tank.remainingMl)+' из '+L(tank.capacityMl):'Уровень топлива неизвестен');
    $('status').textContent=kind==='opening'||kind==='unavailable'?messages[kind]:'Выберите топливо';
    for(const t of V.types){const f=snap&&snap.fuels.find(r=>r.type===t),{b,price,sub,dot}=buttons[t];b.disabled=frozen()||!f||!f.bounds;b.classList.toggle('selected',type===t);b.setAttribute('aria-pressed',String(type===t));price.textContent=f&&f.pricePerLitre?money(f.pricePerLitre)+'/л':'—';price.title=price.textContent;sub.textContent=f&&f.recommended===true?'Рекомендуется':t==='Electro'?'Зарядка · кВт·ч':t==='Diesel'?'Дизель':'Бензин';dot.className='dot '+(!f?'':f.available?'available':'unavailable');b.setAttribute('aria-label',t+', '+(!f?'доступность неизвестна':f.available?'доступно':'недоступно')+(f&&f.recommended===true?', рекомендуется':'')+', '+(f&&f.pricePerLitre?money(f.pricePerLitre)+' за литр':'цена не подтверждена'));}
    if(!type)return;const f=current(),bounds=f&&f.bounds,hideBounds=historical||['capacity','unknown','recovering','settled'].includes(kind),visibleBounds=hideBounds?null:bounds,visibleQuantity=kind==='capacity'?0:quantity,usable=!!bounds&&bounds.maxQuantityMl>0&&!frozen(),full=usable&&bounds.full;
    $('quantity-title').textContent=type+' · '+(messages[kind]||(!bounds?'Недоступно':bounds.headroomMl===0?'Бак заполнен':!bounds.maxQuantityMl?'Недостаточно средств или допустимого объёма':'Выберите объём заправки'));
    $('litres').classList.toggle('active',mode==='litres');$('sum').classList.toggle('active',mode==='sum');$('litres').setAttribute('aria-pressed',String(mode==='litres'));$('sum').setAttribute('aria-pressed',String(mode==='sum'));$('litres').disabled=!usable;$('sum').disabled=!usable;
    const cost=f&&V.exactCost(visibleQuantity,f.pricePerLitre);$('amount-label').textContent=kind==='settled'?'Заправлено':mode==='sum'?(visibleQuantity?'Сумма за '+L(visibleQuantity):'Сумма'):'Количество';$('amount').textContent=visibleQuantity?(kind==='settled'?L(visibleQuantity):mode==='sum'?money(cost===null&&quote?quote.expectedCost:cost):L(visibleQuantity)):'—';
    $('range').min=visibleBounds&&visibleBounds.maxQuantityMl?visibleBounds.stepMl:0;$('range').max=visibleBounds?visibleBounds.maxQuantityMl:0;$('range').step=visibleBounds?visibleBounds.stepMl:1;$('range').value=visibleBounds?visibleQuantity:0;$('range').disabled=!usable;
    const min=Number($('range').min),max=Number($('range').max),fraction=max>min&&visibleQuantity>=min&&visibleQuantity<=max?(visibleQuantity-min)/(max-min):0;
    $('range').style.setProperty('--range-fill',String(fraction*100)+'%');$('range').classList.toggle('no-bounds',!visibleBounds||max<=0);
    $('range').setAttribute('aria-label',mode==='sum'?'Допустимая сумма':'Допустимый объём');
    $('range').setAttribute('aria-valuetext',visibleBounds&&visibleQuantity?(mode==='sum'?money(cost)+' за '+L(visibleQuantity):L(visibleQuantity)):'—');
    $('min').textContent=visibleBounds&&visibleBounds.maxQuantityMl?(mode==='sum'?money(V.exactCost(visibleBounds.stepMl,f.pricePerLitre)):L(visibleBounds.stepMl)):'—';$('max').textContent=visibleBounds&&visibleBounds.maxQuantityMl?(mode==='sum'?money(visibleBounds.maxCost):L(visibleBounds.maxQuantityMl)):'—';$('limit-label').textContent=hideBounds?'—':mode==='sum'?'Допустимая сумма':'Допустимый объём';
    $('full').disabled=!full;$('full').textContent=full?'До полного':'До полного недоступно';
    const confirmed=kind==='settled'&&receipt,shown=confirmed?receipt:['expired','stale','capacity'].includes(kind)?null:quote;
    $('formula').textContent=shown?L(shown.quantityMl)+' × '+money(shown.pricePerLitre):'—';$('total').textContent=shown?money(confirmed?receipt.cost:quote.expectedCost):'—';$('total-label').textContent=confirmed?'Списано наличными':(historical||['unknown','recovering','paying','insufficient'].includes(kind))?'Сумма запроса':'К оплате';$('message').textContent=historical&&confirmed?'Историческая квитанция':messages[kind]||(kind==='quoted'?'Действует ещё':'');$('timer').textContent=kind==='quoted'?Math.max(0,Math.ceil((deadline-Date.now())/1000))+' с':'';
    $('primary').textContent=kind==='paying'?'Проверяем оплату…':kind==='recovering'?'Проверяем результат…':kind==='quoting'?'Проверяем стоимость…':kind==='selected'&&bounds&&bounds.headroomMl===0?'Бак заполнен':kind==='quoted'?'Оплатить наличными':kind==='unknown'?'Проверить результат':['settled','stale','rejected','insufficient','capacity'].includes(kind)?'Обновить данные':'Получить стоимость';
    $('primary').disabled=awaiting||!(payableQuote()||kind==='unknown'||['settled','stale','rejected','insufficient','capacity'].includes(kind)||usable&&V.select(snap,type,quantity));
  }
  function change(){quote=null;kind='selected';render();}
  $('range').addEventListener('input',()=>{if(frozen())return;const n=Number($('range').value);if(V.select(snap,type,n)){quantity=n;change();}});
  $('litres').addEventListener('click',()=>{if(!frozen()){mode='litres';render();}});$('sum').addEventListener('click',()=>{if(!frozen()){mode='sum';render();}});
  $('full').addEventListener('click',()=>{const f=current();if(!frozen()&&f&&f.bounds&&f.bounds.full){quantity=f.bounds.maxQuantityMl;change();}});
  $('primary').addEventListener('click',()=>{if($('primary').disabled||awaiting)return;let args;if(payableQuote())args=['pay',quote.revision];else if(kind==='unknown')args=['recover',quote.revision];else if(['settled','stale','rejected','insufficient','capacity'].includes(kind))args=['refresh'];else if(V.select(snap,type,quantity))args=['quote',type,quantity];if(args){awaiting=true;render();send(...args);}});
  $('close').addEventListener('click',()=>{closing=true;send('close');kind='closed';render();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){e.preventDefault();$('close').click();}});
  mp.events.add(ns+'bind',g=>{if(!gen&&token(g)){gen=g;mp.trigger(ns+'ready',g);}});
  mp.events.add(ns+'state',(g,json)=>{if(!gen||g!==gen||typeof json!=='string'||json.length>16000)return;let d;try{d=JSON.parse(json);}catch(_e){return;}if(closing&&d&&d.kind!=='closed')return;if(!d||!['closed','opening','ready','unavailable','quoting','quoteError','quoted','expired','stale','rejected','insufficient','capacity','paying','unknown','recovering','settled'].includes(d.kind))return;
    const s=d.snapshot?V.normalizeSnapshot(d.snapshot):null;if(d.snapshot&&!s)return;if(['ready','quoted','quoting','quoteError'].includes(d.kind)&&!s)return;
    if(['quoted','paying','unknown','recovering','settled','expired','stale','rejected','insufficient','capacity'].includes(d.kind)&&!validQuote(d.quote))return;
    if(d.kind==='quoted'){const selected=V.select(s,d.quote.type,d.quote.quantityMl);if(!selected||d.quote.policyVersion!==s.quotePolicyVersion||selected.cost!==d.quote.expectedCost||!d.quote.remainingMs)return;}
    if(d.kind==='settled'&&(!d.receipt||d.receipt.type!==d.quote.type||d.receipt.policyVersion!==d.quote.policyVersion||d.receipt.quantityMl!==d.quote.quantityMl||d.receipt.pricePerLitre!==d.quote.pricePerLitre||d.receipt.cost!==d.quote.expectedCost))return;
    if(d.historical===true&&(s||!['settled','rejected'].includes(d.kind)))return;
    awaiting=false;historical=d.historical===true;kind=d.kind;snap=s;quote=d.quote||null;receipt=d.receipt||null;
    if(['closed','ready','opening','unavailable'].includes(kind)){type=null;quantity=0;mode='litres';}
    else if(quote){type=quote.type;quantity=quote.quantityMl;deadline=Date.now()+Math.min(30000,Math.max(0,quote.remainingMs||0));}
    else if(d.type){type=d.type;quantity=d.quantityMl;}
    render();
  });
  function size(){panel.style.setProperty('--scale',Math.min(innerWidth/1920,innerHeight/1080));}window.addEventListener('resize',size);size();setInterval(()=>{if(kind==='quoted'&&Date.now()>=deadline&&!awaiting){kind='expired';quote=null;}if(kind==='quoted'||kind==='expired')render();},250);
})();
