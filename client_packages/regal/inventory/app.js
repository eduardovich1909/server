'use strict';
(function () {
  const ui='regal:inventoryUI:', bridge=window.mp;
  const get=id=>document.getElementById(id);
  const grid=get('slots'),status=get('status'),count=get('count'),retry=get('retry'),close=get('close');
  const detailSlot=get('detail-slot'),detailIcon=get('detail-icon'),detailName=get('detail-name'),detailQuantity=get('detail-quantity');
  const drinkButton=get('drink'),drinkReason=get('drink-reason');
  const namespace='http://www.w3.org/2000/svg', icons=new Set(['water','bandage','toolkit']);
  const size=100, columns=5;
  let current=null, pending=false, source=null, drag=null, cells=[], focusSlot=1, drinkSlot=null, drinkFocus=false, drinkRequested=false;
  const slotLabel=n=>String(n).padStart(2,'0');
  function icon(item) {
    const svg=document.createElementNS(namespace,'svg'), use=document.createElementNS(namespace,'use');
    svg.setAttribute('viewBox','0 0 40 40');svg.setAttribute('class','item-glyph');svg.setAttribute('aria-hidden','true');
    const key=icons.has(item?.item)?item.item:'generic';
    use.setAttribute('href','#item-'+key);svg.append(use);return svg;
  }
  function detail(n,allowAction=true) {
    const item=current?.slots.get(n);
    detailSlot.textContent=n?'Ячейка '+slotLabel(n):'Личные вещи';
    detailIcon.replaceChildren(icon(item));
    detailName.textContent=item?item.label:n?'Свободная ячейка':'Выберите ячейку';
    detailQuantity.textContent=item?'Количество: '+item.quantity:'';
    drinkSlot=allowAction && current?.canDrink && item?.item==='water'?n:null;
    renderDrink();
  }
  function renderDrink(){
    drinkButton.hidden=drinkSlot===null;
    const full=drinkSlot!==null && current.thirst===100;
    drinkButton.disabled=drinkSlot===null || pending || full;
    drinkReason.hidden=!full;
    drinkReason.textContent=full?'Жажда уже утолена.':'';
  }
  function message(text,retryable){
    current=null;pending=false;source=null;drag=null;cells=[];drinkFocus=false;drinkRequested=false;
    grid.replaceChildren();grid.hidden=true;grid.setAttribute('aria-busy','false');
    count.textContent='—';status.textContent=text;retry.hidden=!retryable;detail(null);
  }
  function error(){
    const recover=drinkFocus||document.activeElement===drinkButton||document.activeElement===retry||cells.includes(document.activeElement);
    message('Не удалось получить вещи. Попробуйте ещё раз.',true);
    if(recover)retry.focus();
  }
  function span(cls,text){const e=document.createElement('span');e.className=cls;e.textContent=text;return e;}
  function guide() {
    if(!current?.slots.size)return 'Пока нет предметов.';
    if(!current.writable)return 'Просмотр личных вещей.';
    if(current.slots.size===size)return 'Все ячейки заняты.';
    return 'Перетащите вещь мышью или выберите две ячейки клавишей Enter.';
  }
  function clearSource(){
    if(source!==null)cells[source-1]?.setAttribute('aria-pressed','false');
    source=null;
  }
  function activate(n) {
    if(!current || pending)return;
    const item=current.slots.get(n);
    detail(n);
    if(!current.writable || current.slots.size===size)return;
    if(item) {
      const wasSelected=source===n;
      clearSource();
      if(wasSelected){status.textContent=guide();return;}
      source=n;cells[n-1].setAttribute('aria-pressed','true');
      status.textContent=item.label+': выберите свободную ячейку.';
    } else if(source!==null)move(source,n);
  }
  function navigate(e,n) {
    let towards=n;
    switch(e.key){
      case 'ArrowRight':if(n%columns!==0)towards=n+1;break;
      case 'ArrowLeft':if((n-1)%columns!==0)towards=n-1;break;
      case 'ArrowUp':towards=n-columns;break;
      case 'ArrowDown':towards=n+columns;break;
      case 'Home':towards=e.ctrlKey?1:n-(n-1)%columns;break;
      case 'End':towards=e.ctrlKey?size:n+columns-1-(n-1)%columns;break;
      case 'Tab':return;
      default:return;
    }
    e.preventDefault();
    if(towards>=1 && towards<=size)cells[towards-1]?.focus();
  }
  function makeCell(n) {
    const {slots,writable,version}=current,item=slots.get(n),cell=document.createElement('button');
    cell.type='button';cell.tabIndex=n===focusSlot?0:-1;
    cell.className=item?'slot used':'slot';
    cell.setAttribute('aria-label',item?'Ячейка '+n+': '+item.label+', '+item.quantity:'Ячейка '+n+': пусто');
    cell.append(span('index',slotLabel(n)));
    if(item)cell.append(icon(item),span('qty','×'+item.quantity));
    cell.addEventListener('focus',()=>{
      if(cells[focusSlot-1])cells[focusSlot-1].tabIndex=-1;
      focusSlot=n;cell.tabIndex=0;detail(n);
    });
    cell.addEventListener('pointerenter',()=>{if(drinkSlot===null)detail(n,false);});
    cell.addEventListener('click',()=>activate(n));
    cell.addEventListener('keydown',e=>navigate(e,n));
    if(writable && slots.size<size) {
      if(item){
        cell.setAttribute('aria-pressed','false');cell.draggable=true;
        cell.addEventListener('dragstart',e=>{
          if(pending){e.preventDefault();return;}
          drag={from:n,version};if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(n));}
        });
        cell.addEventListener('dragend',()=>{
          drag=null;for(const entry of cells)entry.classList.remove('drop-target');
        });
      } else {
        cell.addEventListener('dragover',e=>{
          if(!pending && drag?.version===current?.version){
            e.preventDefault();cell.classList.add('drop-target');
          }
        });
        cell.addEventListener('dragleave',()=>cell.classList.remove('drop-target'));
        cell.addEventListener('drop',e=>{
          e.preventDefault();cell.classList.remove('drop-target');
          if(!pending && drag && drag.version===current?.version)move(drag.from,n);
          drag=null;
        });
      }
    }
    return cell;
  }
  function state(raw){
    let m;try{m=JSON.parse(raw);}catch{error();return;}
    if(!m || m.status!=='ready' || !Array.isArray(m.items) || m.items.length>size){error();return;}
    const slots=new Map();
    for(const i of m.items){
      if(!i || !Number.isInteger(i.slot) || i.slot<1 || i.slot>size || slots.has(i.slot) ||
        typeof i.label!=='string' || i.label.length<1 || i.label.length>64 ||
        !Number.isInteger(i.quantity) || i.quantity<1 || i.quantity>9999){error();return;}
      slots.set(i.slot,i);
    }
    const restoreFocus=cells.includes(document.activeElement)||document.activeElement===retry;
    const restoreDrink=!restoreFocus && (document.activeElement===drinkButton || (drinkFocus && document.activeElement!==close));
    const previousDrinkSlot=drinkSlot;
    const versioned=typeof m.version==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(m.version);
    const thirst=Number.isInteger(m.thirst) && m.thirst>=0 && m.thirst<=100?m.thirst:null;
    current={version:m.version,slots,writable:m.canMove===true && versioned,
      canDrink:m.canDrink===true && versioned && thirst!==null,thirst};
    drinkFocus=false;
    pending=false;source=null;drag=null;
    cells=Array.from({length:size},(_,i)=>makeCell(i+1));
    grid.replaceChildren(...cells);grid.hidden=false;grid.setAttribute('aria-busy','false');retry.hidden=true;count.textContent=slots.size+' / '+size;
    const notes={moved:'Предмет перемещён.',replayed:'Перемещение уже выполнено.',stale:'Инвентарь изменился. Выберите ячейку заново.',occupied:'Ячейка уже занята.',empty:'Исходная ячейка пуста.',invalid:'Неверное перемещение.',denied:'Перемещение недоступно.',drank:'Выпито. Жажда уменьшилась.',full:'Жажда уже утолена.',not_water:'В этой ячейке нет воды.',unavailable:'Сейчас нельзя выпить воду.'};
    status.textContent=m.outcome==='replayed' && drinkRequested?'Действие уже выполнено.':
      m.outcome==='empty' && drinkRequested?'В этой ячейке больше нет воды.':
      Object.prototype.hasOwnProperty.call(notes,m.outcome)?notes[m.outcome]:guide();
    drinkRequested=false;
    detail(restoreDrink && previousDrinkSlot!==null?previousDrinkSlot:
      slots.has(focusSlot)?focusSlot:slots.keys().next().value);
    if(restoreFocus)cells[focusSlot-1]?.focus();
    else if(restoreDrink){
      if(!drinkButton.disabled)drinkButton.focus();
      else cells[(previousDrinkSlot??focusSlot)-1]?.focus();
    }
  }
  function move(a,b){
    if(!current?.writable || pending || !bridge || a===b || !current.slots.has(a) || current.slots.has(b))return;
    clearSource();pending=true;renderDrink();grid.setAttribute('aria-busy','true');status.textContent='Сохранение перемещения…';
    try{bridge.trigger(ui+'move',current.version,a,b);}catch(_){error();}
  }
  drinkButton.addEventListener('click',()=>{
    if(!bridge || !current?.canDrink || pending || current.thirst===100 || current.slots.get(drinkSlot)?.item!=='water')return;
    drinkFocus=document.activeElement===drinkButton;drinkRequested=true;
    clearSource();pending=true;renderDrink();grid.setAttribute('aria-busy','true');
    status.textContent='Пьём воду…';
    try{bridge.trigger(ui+'drink',current.version,drinkSlot);}catch(_){error();}
  });
  close.addEventListener('click',()=>{if(bridge)bridge.trigger(ui+'close');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();if(bridge)bridge.trigger(ui+'close');}});
  retry.addEventListener('click',()=>{if(bridge){message('Загрузка вещей…',false);close.focus();bridge.trigger(ui+'retry');}});
  function updateThirst(value){
    if(!current?.canDrink || !Number.isInteger(value) || value<0 || value>100)return;
    current.thirst=value;renderDrink();
  }
  detail(null);close.focus();
  if(bridge && bridge.events && typeof bridge.trigger==='function'){
    bridge.events.add(ui+'state',state);
    bridge.events.add(ui+'thirst',updateThirst);
    bridge.trigger(ui+'ready');
  }
  else message('Нет подключения к игровому клиенту.',false);
}());
