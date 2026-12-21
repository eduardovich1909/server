'use strict';
(function () {
  const ui='regal:inventoryUI:', bridge=window.mp;
  const get=id=>document.getElementById(id);
  const grid=get('slots'),status=get('status'),count=get('count'),retry=get('retry'),close=get('close');
  const transfer=get('transfer'),source=get('source'),target=get('target'),mode=get('mode');
  let current=null,drag=null;
  function message(text,retryable){
    current=null;drag=null;transfer.hidden=true;mode.textContent='Только просмотр';
    grid.replaceChildren();grid.hidden=true;count.textContent='—';status.textContent=text;retry.hidden=!retryable;
  }
  function error(){message('Не удалось получить вещи. Попробуйте ещё раз.',true);}
  function span(cls,text){const e=document.createElement('span');e.className=cls;e.textContent=text;return e;}
  function state(raw){
    let m;try{m=JSON.parse(raw);}catch{error();return;}
    if(!m || m.status!=='ready' || !Array.isArray(m.items) || m.items.length>100){error();return;}
    const slots=new Map();
    for(const i of m.items){
      if(!i || !Number.isInteger(i.slot) || i.slot<1 || i.slot>100 || slots.has(i.slot) ||
        typeof i.label!=='string' || i.label.length<1 || i.label.length>64 ||
        !Number.isInteger(i.quantity) || i.quantity<1 || i.quantity>9999){error();return;}
      slots.set(i.slot,i);
    }
    const writable=m.canMove===true && typeof m.version==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(m.version);
    current=writable ? {version:m.version,slots} : null;
    drag=null;
    transfer.hidden=!writable || slots.size===0 || slots.size===100;
    mode.textContent=writable?'Личные слоты':'Только просмотр';
    const choices=[];
    if(writable)for(const [n,it] of slots){const o=document.createElement('option');o.value=String(n);o.textContent=n+' · '+it.label;choices.push(o);}
    source.replaceChildren(...choices);
    if(writable && !transfer.hidden){const first=Array.from({length:100},(_,i)=>i+1).find(n=>!slots.has(n));target.value=String(first);}
    const cells=[];
    for(let n=1;n<=100;n++){
      const item=slots.get(n),cell=document.createElement('li');
      cell.className=item?'slot used':'slot';
      cell.setAttribute('aria-label',item?'Слот '+n+': '+item.label+', '+item.quantity:'Слот '+n+': пусто');
      cell.append(span('index',String(n).padStart(2,'0')));
      if(item)cell.append(span('item',item.label),span('qty','×'+item.quantity));
      if(writable){
        if(item){cell.draggable=true;cell.addEventListener('dragstart',e=>{
          drag={from:n,version:m.version};if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(n));}
        });cell.addEventListener('dragend',()=>{drag=null;});}
        else {
          cell.addEventListener('dragover',e=>{if(drag && current && drag.version===current.version){e.preventDefault();cell.classList.add('drop-target');}});
          cell.addEventListener('dragleave',()=>cell.classList.remove('drop-target'));
          cell.addEventListener('drop',e=>{e.preventDefault();cell.classList.remove('drop-target');if(drag && current && drag.version===current.version)move(drag.from,n);drag=null;});
        }
      }
      cells.push(cell);
    }
    grid.replaceChildren(...cells);grid.hidden=false;retry.hidden=true;count.textContent=slots.size+' / 100';
    const notes={moved:'Предмет перемещён.',replayed:'Перемещение уже выполнено.',stale:'Инвентарь изменился. Выберите слот заново.',occupied:'Слот уже занят.',empty:'Исходный слот пуст.',invalid:'Неверное перемещение.',denied:'Перемещение недоступно.'};
    status.textContent=notes[m.outcome] || (slots.size?(writable?'Перетащите предмет в свободный слот или используйте форму.':'Предметы выбранного персонажа'):'Пока нет предметов.');
  }
  function move(a,b){
    if(!current || !bridge)return;
    if(!Number.isInteger(a) || !Number.isInteger(b) || a<1 || a>100 || b<1 || b>100 || a===b || !current.slots.has(a) || current.slots.has(b)){status.textContent='Выберите занятый исходный и свободный целевой слот.';return;}
    const v=current.version; message('Сохранение перемещения…',false);
    bridge.trigger(ui+'move',v,a,b);
  }
  transfer.addEventListener('submit',e=>{e.preventDefault();move(Number(source.value),Number(target.value));});
  close.addEventListener('click',()=>{if(bridge)bridge.trigger(ui+'close');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();if(bridge)bridge.trigger(ui+'close');}});
  retry.addEventListener('click',()=>{if(bridge){message('Загрузка вещей…',false);bridge.trigger(ui+'retry');}});
  close.focus();
  if(bridge && bridge.events && typeof bridge.trigger==='function'){bridge.events.add(ui+'state',state);bridge.trigger(ui+'ready');}
  else message('Нет подключения к игровому клиенту.',false);
}());
