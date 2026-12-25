(function(){
  'use strict';
  const V=window.RegalCustomsView,$=id=>document.getElementById(id),stage=$('stage'),ns='regal:customsUI:';
  if(!V||!window.mp||!mp.events||typeof mp.events.add!=='function'||typeof mp.trigger!=='function')return;
  const token=v=>typeof v==='string'&&v.length===32&&/^[0-9a-f]{32}$/.test(v);
  const time=()=>typeof performance==='object'&&typeof performance.now==='function'?performance.now():Date.now();
  let gen=null,kind='closed',snapshot=null,category=null,slot=null,option=null,quote=null,requested=null,deadline=0,closing=false,last=0,command=0;
  const send=(...args)=>{if(gen&&command<2147483647)mp.trigger(ns+'command',gen,String(++command),...args);};
  const messages={
    loading:['Проверяем сведения…','Дождитесь подтверждения автомобиля и доступных деталей.','Подождите',false],
    estimating:['Проверяем стоимость…','Дождитесь подтверждения выбранной детали.','Подождите',false],
    empty:['Тюнинг недоступен','Для автомобиля пока нет подтверждённых модификаций.','Установка недоступна',false],
    stale:['Условия изменились','Стоимость или доступность детали не подтверждены.','Обновить стоимость',true],
    unavailable:['Установка недоступна','Проверьте состояние автомобиля и актуальную стоимость.','Проверить сведения',true],
    insufficient:['Недостаточно наличных','Стоимость детали превышает доступную сумму.','Проверить сведения',true]
  };
  const currency=v=>v===null||v===undefined?'—':'$'+v;
  function button(id,text,disabled,selected,click){
    const b=document.createElement('button');b.id=id;b.textContent=text;b.title=text;b.disabled=disabled;b.classList.toggle('selected',selected);
    b.setAttribute('aria-pressed',String(selected));b.setAttribute('aria-label',text);b.addEventListener('click',click);return b;
  }
  function chosenCategory(){return snapshot?.categories.find(x=>x.key===category)||null;}
  function selectCategory(k){if(!snapshot||kind!=='ready')return;const c=snapshot.categories.find(x=>x.key===k);if(!c?.slots.some(x=>x.available))return;
    category=k;slot=c.slots.find(s=>s.available).key;option=null;quote=null;render();}
  function selectSlot(k){if(kind!=='ready'||!chosenCategory()?.slots.some(s=>s.key===k&&s.available))return;slot=k;option=null;quote=null;render();}
  function selectOption(k){
    if(kind!=='ready')return;const o=V.selection(snapshot,slot,k);if(!o)return;
    option=k;quote=null;
    if(o.canEstimate){requested={slot,option};kind='estimating';render();send('estimate',slot,option);}
    else render();
  }
  function render(){
    const focus=document.activeElement?.id;
    stage.hidden=kind==='closed';
    const panelReady=kind==='ready'||kind==='estimated',showStatus=Object.prototype.hasOwnProperty.call(messages,kind);
    const visibleSnapshot=panelReady||kind==='empty'?snapshot:null;
    $('vehicle').textContent='Автомобиль '+(visibleSnapshot?visibleSnapshot.vehicle.label:'—');$('cash').textContent='Наличные '+currency(visibleSnapshot?.balance);
    const categories=V.CATEGORIES.map(([k,label])=>button('category-'+k,label,kind!=='ready'||!visibleSnapshot?.categories.find(c=>c.key===k)?.slots.some(s=>s.available),panelReady&&category===k,()=>selectCategory(k)));
    $('categories').replaceChildren(...categories);$('categories').classList.toggle('dim',!panelReady);
    $('levels').hidden=!panelReady;$('tabs').hidden=!panelReady;$('summary').hidden=kind!=='ready';$('expanded').hidden=kind!=='estimated';$('status').hidden=!showStatus;
    if(panelReady){
      const s=V.findSlot(snapshot,slot),o=V.selection(snapshot,slot,option),installed=s?.options.find(x=>x.key===s.installed);
      $('slot-title').textContent=s?.label||'—';$('slot-title').title=$('slot-title').textContent;$('installed').textContent='Установлено: '+(installed?.label||'—');$('installed').title=$('installed').textContent;
      $('options').replaceChildren(...(s?.options||[]).map(x=>button('option-'+x.key,x.label,kind!=='ready'||!x.available,x.key===option,()=>selectOption(x.key))));
      $('tabs').replaceChildren(...(chosenCategory()?.slots||[]).map(x=>button('slot-'+x.key,x.label,kind!=='ready'||!x.available,x.key===slot,()=>selectSlot(x.key))));
      const caption=o&&s?s.label+' · '+o.label:'Выберите деталь';
      $('cost').textContent='Стоимость '+(kind==='estimated'?currency(quote.price):'—');
      $('summary-title').textContent=caption;$('summary-title').title=caption;$('summary-total').textContent='—';
      $('summary-install').disabled=true;$('estimate-install').disabled=true;
      $('estimate-title').textContent=caption;$('estimate-title').title=caption;$('estimate-total').textContent=kind==='estimated'?currency(quote.price):'—';$('estimate-total').classList.toggle('long',$('estimate-total').textContent.length>12);
    }
    if(showStatus){const [title,description,action,enabled]=messages[kind];$('status-title').textContent=title;$('status-description').textContent=description;$('status-action').textContent=action;$('status-action').disabled=!enabled;}
    if(focus){const next=document.getElementById(focus);if(next&&!next.disabled&&typeof next.focus==='function')next.focus({preventScroll:true});}
  }
  $('close').addEventListener('click',()=>{if(!gen||closing)return;closing=true;kind='closed';snapshot=null;quote=null;requested=null;render();send('close');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!stage.hidden){e.preventDefault();$('close').click();}});
  $('cancel').addEventListener('click',()=>{if(kind!=='estimated')return;kind='loading';snapshot=null;quote=null;requested=null;render();send('cancel');});
  $('status-action').addEventListener('click',()=>{if(!messages[kind]?.[3])return;kind='loading';snapshot=null;quote=null;requested=null;render();send('refresh');});
  mp.events.add(ns+'bind',g=>{if(!gen&&token(g)){gen=g;mp.trigger(ns+'ready',g);}});
  mp.events.add(ns+'state',(g,json)=>{
    if(!gen||g!==gen||typeof json!=='string'||json.length>524288)return;
    let d;try{d=JSON.parse(json);}catch(_e){return;}
    if(!d||typeof d.revision!=='string'||!/^[1-9][0-9]{0,15}$/.test(d.revision)||!Number.isSafeInteger(Number(d.revision))||Number(d.revision)<=last||
      !['closed','loading','ready','estimating','estimated','stale','unavailable','insufficient'].includes(d.kind)||closing&&d.kind!=='closed')return;
    let s=null,q=null;
    if(['ready','estimated'].includes(d.kind)){s=V.normalizeSnapshot(d.snapshot);if(!s)return;}
    if(d.kind==='estimated'){
      q=V.normalizeQuote(s,d.quote);if(!q||!requested||q.slot!==requested.slot||q.option!==requested.option)return;
    }
    last=Number(d.revision);kind=d.kind;snapshot=s;quote=q;
    if(kind==='ready'){
      const c=s.categories.find(c=>c.slots.some(x=>x.available));category=c?.key||null;slot=c?.slots.find(x=>x.available)?.key||null;option=null;requested=null;
      if(!c)kind='empty';
    }else if(kind==='estimated'){
      category=s.categories.find(c=>c.slots.some(x=>x.key===q.slot)).key;slot=q.slot;option=q.option;deadline=time()+q.remainingMs;requested=null;
    }else if(kind!=='estimating'){category=null;slot=null;option=null;requested=null;}
    render();
  });
  function size(){stage.style.setProperty('--scale',Math.min(innerWidth/1920,innerHeight/1080));}window.addEventListener('resize',size);size();
  setInterval(()=>{if(kind==='estimated'&&time()>=deadline){kind='stale';snapshot=null;quote=null;requested=null;render();}},250);
})();
