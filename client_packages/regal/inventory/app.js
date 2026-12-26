'use strict';
(function () {
  const ui='regal:inventoryUI:', bridge=window.mp;
  const get=id=>document.getElementById(id);
  const grid=get('slots'),status=get('status'),count=get('count'),retry=get('retry'),close=get('close');
  const feedback=get('inventory-feedback');
  const detailSlot=get('detail-slot'),detailIcon=get('detail-icon'),detailName=get('detail-name'),detailQuantity=get('detail-quantity');
  const parcelButton=get('parcel-info'),parcelOverlay=get('parcel-overlay'),parcelClose=get('parcel-close'),parcelAddress=get('parcel-address'),parcelTitle=get('parcel-title'),parcelRoute=get('parcel-route'),parcelStatus=get('parcel-status'),shell=get('inventory-shell');
  const isParcel=i=>i?.item==='delivery_parcel', validParcel=i=>isParcel(i)&&i.quantity===1&&typeof i.parcelJobId==='string'&&/^[0-9a-f]{32}$/.test(i.parcelJobId);
  function resizeParcel(){document.documentElement?.style.setProperty('--parcel-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  if(typeof window.addEventListener==='function'){window.addEventListener('resize',resizeParcel);resizeParcel();}
  let parcelSlot=null,openParcel=null,parcelWaiting=false,parcelConfirmed=false;
  function hideParcel(restore=false){if(openParcel&&bridge)try{bridge.trigger(ui+'parcelCancel');}catch(_){}openParcel=null;parcelConfirmed=false;parcelWaiting=false;parcelOverlay.hidden=true;shell.hidden=false;document.body?.classList?.remove('parcel-open');if(restore)parcelButton.focus();}
  function showParcel(){const item=current?.slots.get(parcelSlot);if(!bridge||pending||!validParcel(item))return;
    clearSource();openParcel=item.parcelJobId;parcelWaiting=true;parcelTitle.textContent='Посылка #'+openParcel.slice(-6).toUpperCase();
    parcelAddress.textContent='Проверяем адрес…';parcelStatus.textContent='';parcelRoute.disabled=true;parcelOverlay.hidden=false;shell.hidden=true;document.body?.classList?.add('parcel-open');parcelClose.focus();
    try{bridge.trigger(ui+'parcelInfo',openParcel);}catch(_){parcelResult(JSON.stringify({jobId:openParcel,status:'unavailable'}));}
  }
  function parcelResult(raw){let result;try{result=JSON.parse(raw);}catch(_){return;}
    if(!openParcel||result?.jobId!==openParcel||!parcelWaiting)return;
    parcelWaiting=false;
    if(result.status==='busy'&&parcelConfirmed){parcelStatus.textContent='Подождите немного и повторите.';parcelRoute.disabled=pending;return;}
    const ok=result.status==='ready'&&typeof result.address==='string'&&result.address.length>=1&&result.address.length<=64;
    parcelConfirmed=ok;parcelAddress.textContent=ok?result.address:'Адрес не подтверждён';
    parcelStatus.textContent=ok?'':'Не удалось проверить заказ. Закройте карточку и попробуйте снова.';
    parcelRoute.disabled=pending||!ok;
  }
  const drinkButton=get('drink'),drinkReason=get('drink-reason');
  const panel=get('backpack-panel'),bagGrid=get('bag-slots'),bagCount=get('bag-count');
  const wearButton=get('wear-bag'),stowButton=get('stow-bag'),stowReason=get('stow-reason'),claimButton=get('claim-bag');
  const groundPanel=get('ground-panel'),groundGrid=get('ground-slots'),groundCount=get('ground-count');
  const groundName=get('ground-name'),pickGround=get('pick-ground'),dropGround=get('drop-ground');
  const ground='ground',groundSize=30;
  const previewUnavailable=Object.freeze({mode:'preview',status:'unavailable'});
  let previewLatched=false;
  const personal='personal',bag='backpack',bagKey='field_backpack',bagSize=30;
  const namespace='http://www.w3.org/2000/svg', icons=new Set(['water','bandage','toolkit',bagKey]);
  const size=100, columns=5;
  let current=null, pending=false, source=null, drag=null, cells=[], focusSlot=1, drinkSlot=null, drinkFocus=false, drinkRequested=false,moveRequested=false;
  let bagCells=[],bagFocus=1,wearSlot=null,bagAction=null;
  let groundCells=[],groundFocus=1,selectedDrop=null,explicitGround=false,dropSlot=null,groundAction=null;
  const cellsIn=c=>c===bag?bagCells:c===ground?groundCells:cells;
  const itemsIn=c=>c===bag?current?.bagSlots:current?.slots;
  const slotLimit=c=>c===bag?bagSize:c===ground?groundSize:size;
  const freePersonal=()=>{for(let n=1;n<=size;n++)if(!current?.slots.has(n))return n;return null;};
  const slotLabel=n=>String(n).padStart(2,'0');
  function icon(item) {
    const svg=document.createElementNS(namespace,'svg'), use=document.createElementNS(namespace,'use');
    svg.setAttribute('viewBox','0 0 40 40');svg.setAttribute('class','item-glyph');svg.setAttribute('aria-hidden','true');
    const key=icons.has(item?.item)?item.item:'generic';
    use.setAttribute('href','#item-'+key);svg.append(use);return svg;
  }
  function detail(n,allowAction=true,container=personal) {
    const item=itemsIn(container)?.get(n);
    detailSlot.textContent=n?(container===bag?'Рюкзак · ':'Ячейка ')+slotLabel(n):'Личные вещи';
    detailIcon.replaceChildren(icon(item));
    detailName.textContent=item?item.label:n?'Свободная ячейка':'Выберите ячейку';
    detailQuantity.textContent=item?'Количество: '+item.quantity:'';
    drinkSlot=allowAction && container===personal && current?.canDrink && item?.item==='water'?n:null;
    wearSlot=allowAction && container===personal && current?.canBackpack && !current.equipped &&
      item?.item===bagKey && item.quantity===1?n:null;
    parcelSlot=allowAction&&container===personal&&validParcel(item)?n:null;
    parcelButton.hidden=parcelSlot===null;parcelButton.disabled=pending||parcelSlot===null;
    dropSlot=allowAction && container===personal && current?.groundRows && item&&!isParcel(item)?n:null;
    renderDrink();renderBag();renderGround();
  }
  function renderDrink(){
    drinkButton.hidden=drinkSlot===null;
    const full=drinkSlot!==null && current.thirst===100;
    drinkButton.disabled=drinkSlot===null || pending || full;
    drinkReason.hidden=!full;
    drinkReason.textContent=full?'Жажда уже утолена.':'';
  }
  function renderBag(){
    const visible=current?.equipped===true;
    panel.hidden=!visible;
    if(document.body?.classList?.toggle)document.body.classList.toggle('has-backpack',visible);
    bagCount.textContent=(current?.bagSlots.size??0)+' / '+bagSize;
    wearButton.hidden=wearSlot===null;wearButton.disabled=pending || wearSlot===null;
    claimButton.hidden=current?.claimAvailable!==true;claimButton.disabled=pending || claimButton.hidden;
    const reason=!visible?'':current.bagSlots.size?'Сначала освободите рюкзак.':
      freePersonal()===null?'Нужна свободная ячейка в инвентаре.':'';
    stowButton.disabled=!visible || pending || !!reason;
    stowReason.hidden=!reason;stowReason.textContent=reason;
  }
  function renderGround(){
    const preview=previewLatched?(current?.groundPreview||previewUnavailable):null;
    const visible=!!preview||!!current?.groundRows;
    groundPanel.hidden=!visible;
    document.body?.classList?.toggle('has-ground',visible);
    if(preview){
      const confirmed=preview.status==='ready';
      groundCount.textContent=(confirmed?preview.items.length:'—')+' / '+groundSize;
      groundName.textContent=!confirmed?'Окружение недоступно':preview.items.length?'Только просмотр':'Рядом ничего нет';
      pickGround.hidden=true;pickGround.disabled=true;dropGround.hidden=true;dropGround.disabled=true;
      groundGrid.setAttribute('aria-busy',String(pending));return;
    }
    groundCount.textContent=visible?current.groundRows.length+' / '+groundSize:'';
    const item=visible?current.groundRows.find(row=>row.dropId===selectedDrop):null;
    groundName.textContent=item?item.label+' ×'+item.quantity:visible && !current.groundRows.length?'Рядом ничего нет':'';
    pickGround.hidden=!item;pickGround.disabled=pending || freePersonal()===null;
    dropGround.hidden=dropSlot===null;dropGround.disabled=pending;
    groundGrid.setAttribute('aria-busy',String(visible && pending));
  }
  function selectGround(id){
    explicitGround=id!==null;
    if(selectedDrop===id)return;
    selectedDrop=id;
    current?.groundRows?.forEach((row,i)=>groundCells[i]?.setAttribute('aria-pressed',String(row.dropId===id)));
    renderGround();
  }
  function groundMove(action,slot,id){
    if(previewLatched || !current?.groundRows || pending || !Number.isInteger(slot) || slot<1 || slot>size)return;
    if(action==='groundPick'){
      if(!targetAvailable(personal,slot) || !current.groundRows.some(row=>row.dropId===id))return;
    }else if(!current.slots.has(slot)||isParcel(current.slots.get(slot)))return;
    groundAction=action;
    submit(action,action==='groundPick'?[current.version,slot,id]:[current.version,slot]);
  }
  function report(text=''){
    status.textContent=text;
    feedback.hidden=!text;
    document.body?.classList?.toggle('inventory-has-feedback',!!text);
  }
  function message(text,retryable){
    hideParcel();current=null;pending=false;source=null;drag=null;cells=[];drinkFocus=false;drinkRequested=false;moveRequested=false;
    bagCells=[];wearSlot=null;bagAction=null;bagGrid.replaceChildren();bagGrid.setAttribute('aria-busy','false');
    groundCells=previewLatched?Array.from({length:groundSize},()=>previewCell(null,false)):[];selectedDrop=null;dropSlot=null;groundAction=null;groundGrid.replaceChildren(...groundCells);
    grid.replaceChildren();grid.hidden=true;grid.setAttribute('aria-busy','false');
    count.textContent='—';report(text);retry.hidden=!retryable;detail(null);
  }
  function error(){
    const recover=bagAction||bagCells.includes(document.activeElement)||drinkFocus||document.activeElement===drinkButton||document.activeElement===retry||cells.includes(document.activeElement);
    message('Не удалось получить вещи. Попробуйте ещё раз.',true);
    if(recover)retry.focus();
  }
  function span(cls,text){const e=document.createElement('span');e.className=cls;e.textContent=text;return e;}
  function clearSource(){
    if(source)cellsIn(source.container)[source.slot-1]?.setAttribute('aria-pressed','false');
    source=null;
  }
  function allowedRoute(from,to){
    return from===personal && to===personal?current?.writable:current?.equipped;
  }
  function canSelect(container,item){
    return (allowedRoute(container,personal) && current.slots.size<size) ||
      (allowedRoute(container,bag) && item.item!==bagKey && !isParcel(item) && current.bagSlots.size<bagSize);
  }
  function targetAvailable(container,n){
    return itemsIn(container) && !itemsIn(container).has(n);
  }
  function validTransfer(from,a,to,b){
    const item=itemsIn(from)?.get(a);
    return !!item && allowedRoute(from,to) && targetAvailable(to,b) && (from!==to || a!==b) && (to!==bag || (item.item!==bagKey&&!isParcel(item)));
  }
  function activate(n,container) {
    if(!current || pending)return;
    const item=itemsIn(container).get(n);
    detail(n,true,container);
    if(!item && container===personal && explicitGround && selectedDrop && !source){
      groundMove('groundPick',n,selectedDrop);return;
    }
    if(item)selectGround(null);
    if(item) {
      if(!canSelect(container,item))return;
      const wasSelected=source?.slot===n && source.container===container;
      clearSource();
      if(wasSelected){report();return;}
      source={slot:n,container};cellsIn(container)[n-1].setAttribute('aria-pressed','true');
      report(item.label+': выберите свободную ячейку.');
    } else if(source){
      if(container===bag && isParcel(itemsIn(source.container).get(source.slot))){report('Посылку нельзя положить в рюкзак.');return;}
      if(container===bag && itemsIn(source.container).get(source.slot)?.item===bagKey){
        report('Нельзя положить рюкзак в рюкзак.');return;
      }
      if(!allowedRoute(source.container,container)){
        report('Выберите свободную ячейку в рюкзаке.');return;
      }
      move(source.container,source.slot,container,n);
    }
  }
  function navigate(e,n,container) {
    let towards=n,newContainer=container;
    const limit=slotLimit(container);
    switch(e.key){
      case 'ArrowRight':
        if(n%columns!==0)towards=n+1;
        else if(container===bag){newContainer=personal;towards=n-columns+1;}
        break;
      case 'ArrowLeft':
        if((n-1)%columns!==0)towards=n-1;
        else if(container===personal && current.equipped && n<=bagSize){newContainer=bag;towards=n+columns-1;}
        break;
      case 'ArrowUp':towards=n-columns;break;
      case 'ArrowDown':towards=n+columns;break;
      case 'Home':towards=e.ctrlKey?1:n-(n-1)%columns;break;
      case 'End':towards=e.ctrlKey?limit:n+columns-1-(n-1)%columns;break;
      case 'Tab':return;
      default:return;
    }
    e.preventDefault();
    if(towards>=1 && towards<=slotLimit(newContainer))cellsIn(newContainer)[towards-1]?.focus();
  }
  function slotMode(container,item){
    if(!(current.writable || current.equipped || current.groundRows))return 'fixed';
    if(!item)return 'target';
    return canSelect(container,item) || (current.groundRows && container===personal&&!isParcel(item))?'source':'fixed';
  }
  function makeCell(n,container,item,mode) {
    const cell=document.createElement('button');
    cell.type='button';cell.tabIndex=n===(container===bag?bagFocus:focusSlot)?0:-1;
    cell.className=item?'slot used':'slot';
    const prefix=container===bag?'Рюкзак, ячейка ':'Ячейка ';
    cell.setAttribute('aria-label',prefix+n+': '+(item?item.label+', '+item.quantity:'пусто'));
    cell.append(span('index',slotLabel(n)));
    if(item)cell.append(icon(item),span('qty','×'+item.quantity));
    cell.addEventListener('focus',()=>{
      const slot=container===bag?bagFocus:focusSlot;
      if(cellsIn(container)[slot-1])cellsIn(container)[slot-1].tabIndex=-1;
      if(container===bag)bagFocus=n;else focusSlot=n;
      cell.tabIndex=0;detail(n,true,container);
    });
    cell.addEventListener('pointerenter',()=>{if(drinkSlot===null && wearSlot===null)detail(n,false,container);});
    cell.addEventListener('click',()=>activate(n,container));
    cell.addEventListener('keydown',e=>navigate(e,n,container));
    if(mode==='source'){
      cell.setAttribute('aria-pressed','false');cell.draggable=true;
      cell.addEventListener('dragstart',e=>{
        if(pending){e.preventDefault();return;}
        drag={from:n,container,version:current.version};if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(n));}
      });
      cell.addEventListener('dragend',()=>{
        drag=null;for(const entry of [...cells,...bagCells])entry.classList.remove('drop-target');
      });
    } else if(mode==='target'){
      cell.addEventListener('dragover',e=>{
        if(!pending && drag && drag.version===current?.version && (drag.container===ground?container===personal:validTransfer(drag.container,drag.from,container,n))){
          e.preventDefault();cell.classList.add('drop-target');
        }
      });
      cell.addEventListener('dragleave',()=>cell.classList.remove('drop-target'));
      cell.addEventListener('drop',e=>{
        e.preventDefault();cell.classList.remove('drop-target');
        if(!pending && drag && drag.version===current?.version){
          if(drag.container===ground){if(container===personal)groundMove('groundPick',n,drag.dropId);}
          else move(drag.container,drag.from,container,n);
        }
        drag=null;
      });
    }
    return cell;
  }
  function readSlots(items,limit){
    if(!Array.isArray(items) || items.length>limit)return null;
    const slots=new Map();
    for(const i of items){
      if(!i || !Number.isInteger(i.slot) || i.slot<1 || i.slot>limit || slots.has(i.slot) ||
        typeof i.label!=='string' || i.label.length<1 || i.label.length>64 ||
        !Number.isInteger(i.quantity) || i.quantity<1 || i.quantity>9999)return null;
      if(isParcel(i)&&(!validParcel(i)||limit!==size)||!isParcel(i)&&i.parcelJobId!==undefined)return null;
      slots.set(i.slot,i);
    }
    return slots;
  }
  function readGround(m,versioned){
    if(previewLatched || !versioned || m?.mode!==undefined || m?.status!=='ready' || !Array.isArray(m.items) || m.items.length>groundSize)return null;
    const ids=new Set();
    for(const row of m.items){
      const id=row?.dropId;
      if(typeof id!=='string' || !/^[1-9][0-9]{0,18}$/.test(id) || (id.length===19 && id>'9223372036854775807') || ids.has(id) ||
        typeof row.label!=='string' || row.label.length<1 || row.label.length>64 ||
        !Number.isInteger(row.quantity) || row.quantity<1 || row.quantity>9999)return null;
      ids.add(id);
    }
    return m.items;
  }
  function previewCell(row,confirmed){
    // Static visual cells: no focus/action handlers, no draggable payload or
    // transfer identifier. Unknown placeholders are not labelled empty.
    const cell=document.createElement('div');cell.className=row?'slot used preview-slot':'slot preview-slot';
    cell.draggable=false;cell.tabIndex=-1;
    cell.setAttribute('aria-label',!confirmed?'Окружение, данные недоступны':row?row.label+', '+row.quantity:'Окружение, пусто');
    if(row){cell.setAttribute('role','img');cell.setAttribute('title',row.label+' ×'+row.quantity);cell.append(icon(row),span('qty','×'+row.quantity));}
    return cell;
  }
  function groundCell(n,row){
    const cell=document.createElement('button');
    cell.type='button';cell.tabIndex=n===groundFocus?0:-1;cell.className=row?'slot used':'slot';
    cell.setAttribute('aria-label',row?row.label+', '+row.quantity:'Окружение, пусто');
    cell.addEventListener('keydown',e=>navigate(e,n,ground));
    cell.addEventListener('focus',()=>{
      if(groundCells[groundFocus-1])groundCells[groundFocus-1].tabIndex=-1;
      groundFocus=n;cell.tabIndex=0;
    });
    if(!row)return cell;
    cell.setAttribute('aria-pressed',String(row.dropId===selectedDrop));
    cell.append(icon(row),span('qty','×'+row.quantity));cell.draggable=true;
    cell.addEventListener('click',()=>{if(!pending){clearSource();selectGround(row.dropId);}});
    cell.addEventListener('dragstart',e=>{
      if(pending){e.preventDefault();return;}
      drag={container:ground,dropId:row.dropId,version:current.version};
      if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(n));}
    });
    cell.addEventListener('dragend',()=>{
      drag=null;for(const entry of cells)entry.classList.remove('drop-target');
    });
    return cell;
  }
  const renderKeys=new WeakMap();
  function updateGrid(grid,old,container,length){
    const sameLength=length===old.length,next=[];
    for(let i=0;i<length;i++){
      const preview=container===ground?current.groundPreview:null;
      const n=i+1,row=container===ground?(preview?preview.items?.[i]:current.groundRows[i]):itemsIn(container).get(n);
      const mode=preview?(preview.status==='ready'?'preview':'preview-unavailable'):container===ground?'ground':slotMode(container,row);
      // The key describes the rendered item and handlers, not the snapshot revision.
      // Drag callbacks read the current revision when the player starts the action.
      const key=row?JSON.stringify([mode,row.label,row.quantity,row.item,row.dropId,row.parcelJobId]):mode;
      const previous=old[i];
      let cell=previous;
      if(!sameLength || renderKeys.get(previous)!==key){
        cell=preview?previewCell(row,preview.status==='ready'):container===ground?groundCell(n,row):makeCell(n,container,row,mode);
        renderKeys.set(cell,key);
        if(sameLength)grid.replaceChild(cell,previous);
      }else cell.classList.remove('drop-target');
      if(container===ground && row&&!preview)cell.setAttribute('aria-pressed',String(row.dropId===selectedDrop));
      next.push(cell);
    }
    if(!sameLength)grid.replaceChildren(...next);
    return next;
  }
  function state(raw){
    let m;try{m=JSON.parse(raw);}catch{error();return;}
    if(m?.ground?.mode==='preview')previewLatched=true;
    const slots=readSlots(m?.items,size);
    if(m?.status!=='ready' || !slots){error();return;}
    const parcelRemoved=!!openParcel&&!Array.from(slots.values()).some(i=>i.parcelJobId===openParcel);
    if(parcelRemoved)hideParcel();
    const before=document.activeElement,restoreFocus=parcelRemoved||cells.includes(before)||before===retry;
    const restoreBag=bagCells.includes(before),restoreGround=groundCells.includes(before)||before===pickGround;
    const previousGroundAction=groundAction;groundAction=null;explicitGround=false;
    const previousBagAction=bagAction;
    bagAction=null;
    const restoreDrink=!restoreFocus && (document.activeElement===drinkButton || (drinkFocus && document.activeElement!==close));
    const previousDrinkSlot=drinkSlot;
    const versioned=typeof m.version==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(m.version);
    const thirst=Number.isInteger(m.thirst) && m.thirst>=0 && m.thirst<=100?m.thirst:null;
    const bagSlots=readSlots(m.backpack?.items,bagSize);
    const canBackpack=m.canBackpack===true && versioned && bagSlots!==null &&
      typeof m.backpack.equipped==='boolean' && (m.backpack.equipped || !bagSlots.size);
    const groundPreview=previewLatched?(window.RegalGroundPreviewWire?.validate(m.ground)||previewUnavailable):null;
    const groundRows=readGround(m.ground,versioned);
    if(!groundRows?.some(row=>row.dropId===selectedDrop))selectedDrop=groundRows?.[0]?.dropId??null;
    current={groundRows,groundPreview,version:m.version,slots,writable:m.canMove===true && versioned,canBackpack,
      bagSlots:canBackpack?bagSlots:new Map(),equipped:canBackpack && m.backpack.equipped,
      claimAvailable:canBackpack && m.backpack.claimAvailable===true,
      canDrink:m.canDrink===true && versioned && thirst!==null,thirst};
    drinkFocus=false;
    pending=false;clearSource();drag=null;
    if(openParcel)parcelRoute.disabled=parcelWaiting||!parcelConfirmed;
    cells=updateGrid(grid,cells,personal,size);
    bagCells=updateGrid(bagGrid,bagCells,bag,current.equipped?bagSize:0);
    groundCells=updateGrid(groundGrid,groundCells,ground,groundRows||groundPreview?groundSize:0);
    bagGrid.setAttribute('aria-busy','false');
    grid.hidden=false;grid.setAttribute('aria-busy','false');retry.hidden=true;count.textContent=slots.size+' / '+size;
    const notes={stale:'Инвентарь изменился. Выберите ячейку заново.',occupied:'Ячейка уже занята.',empty:'Исходная ячейка пуста.',invalid:'Неверное перемещение.',denied:'Перемещение недоступно.',full:'Жажда уже утолена.',not_water:'В этой ячейке нет воды.',unavailable:previousBagAction?'Действие с рюкзаком недоступно.':moveRequested?'Перемещение недоступно.':'Сейчас нельзя выпить воду.',
      not_backpack:'В этой ячейке нет рюкзака.',already_equipped:'Рюкзак уже надет.',
      not_equipped:'Рюкзак не надет.',not_empty:'Сначала освободите рюкзак.',
      no_slot:'Нужна свободная ячейка в инвентаре.',nested:'Нельзя положить рюкзак в рюкзак.',protected:'Посылку нельзя передать, открыть или выбросить.'};
    const groundNotes={full:'Достигнут лимит оставленных предметов.',missing:'Предмета больше нет рядом.',
      out_of_range:'Подойдите ближе к предмету.',unavailable:'Сейчас нельзя взаимодействовать с предметами на земле.'};
    report(previousGroundAction && Object.prototype.hasOwnProperty.call(groundNotes,m.outcome)?groundNotes[m.outcome]:
      m.outcome==='full' && previousBagAction?'Нужна свободная ячейка в инвентаре.':
      m.outcome==='empty' && drinkRequested?'В этой ячейке больше нет воды.':
      Object.prototype.hasOwnProperty.call(notes,m.outcome)?notes[m.outcome]:'');
    drinkRequested=false;moveRequested=false;
    detail(restoreDrink && previousDrinkSlot!==null?previousDrinkSlot:
      slots.has(focusSlot)?focusSlot:slots.keys().next().value);
    if(restoreGround){if(groundRows)groundCells[groundFocus-1]?.focus();else close.focus();}
    else if(restoreFocus){
      detail(focusSlot);cells[focusSlot-1]?.focus();
    }
    else if(restoreBag && current.equipped){
      detail(bagFocus,true,bag);bagCells[bagFocus-1]?.focus();
    }
    else if(previousBagAction && (before===document.body || before===previousBagAction.button)){
      if(current.equipped && previousBagAction.button===wearButton)bagCells[0]?.focus();
      else if(previousBagAction.button && !previousBagAction.button.hidden && !previousBagAction.button.disabled)previousBagAction.button.focus();
      else cells[(previousBagAction.slot??focusSlot)-1]?.focus();
    }
    else if(restoreDrink){
      if(!drinkButton.disabled)drinkButton.focus();
      else cells[(previousDrinkSlot??focusSlot)-1]?.focus();
    }
  }
  function suspendPreview(){
    if(previewLatched&&current){current.groundPreview=previewUnavailable;groundCells=updateGrid(groundGrid,groundCells,ground,groundSize);}
  }
  function refreshing(){
    if(!current||pending)return;
    clearSource();drag=null;pending=true;parcelButton.disabled=true;parcelRoute.disabled=true;
    suspendPreview();renderDrink();renderBag();renderGround();
    grid.setAttribute('aria-busy','true');if(current.equipped)bagGrid.setAttribute('aria-busy','true');
  }
  function submit(action,args,button=null,slot=null){
    if(!bridge || !current || pending)return;
    if(['bagMove','wear','stow','claimBag'].includes(action))bagAction={button,slot};
    moveRequested=action==='move';
    clearSource();pending=true;parcelButton.disabled=true;suspendPreview();renderDrink();renderBag();renderGround();grid.setAttribute('aria-busy','true');
    if(current.equipped)bagGrid.setAttribute('aria-busy','true');
    report();
    try{bridge.trigger(ui+action,...args);}catch(_){error();}
  }
  function move(from,a,to,b){
    if(!validTransfer(from,a,to,b))return;
    if(from===personal && to===personal)submit('move',[current.version,a,b]);
    else submit('bagMove',[current.version,from,a,to,b]);
  }
  pickGround.addEventListener('click',()=>groundMove('groundPick',freePersonal(),selectedDrop));
  dropGround.addEventListener('click',()=>groundMove('groundDrop',dropSlot));
  groundPanel.addEventListener('dragover',e=>{
    if(current?.groundRows && !pending && drag?.container===personal && drag.version===current.version&&!isParcel(current.slots.get(drag.from)))e.preventDefault();
  });
  groundPanel.addEventListener('drop',e=>{
    if(current?.groundRows && !pending && drag?.container===personal && drag.version===current.version){
      e.preventDefault();groundMove('groundDrop',drag.from);drag=null;
    }
  });
  wearButton.addEventListener('click',()=>{
    if(!current?.canBackpack || current.equipped || wearSlot===null)return;
    submit('wear',[current.version,wearSlot],wearButton,wearSlot);
  });
  stowButton.addEventListener('click',()=>{
    if(!current?.equipped || current.bagSlots.size)return;
    const free=freePersonal();if(free===null)return;
    submit('stow',[current.version,free],stowButton,free);
  });
  claimButton.addEventListener('click',()=>{
    if(current?.claimAvailable!==true)return;
    submit('claimBag',[],claimButton);
  });
  drinkButton.addEventListener('click',()=>{
    if(!bridge || !current?.canDrink || pending || current.thirst===100 || current.slots.get(drinkSlot)?.item!=='water')return;
    drinkFocus=document.activeElement===drinkButton;drinkRequested=true;
    clearSource();pending=true;parcelButton.disabled=true;suspendPreview();renderDrink();renderBag();renderGround();grid.setAttribute('aria-busy','true');
    report();
    try{bridge.trigger(ui+'drink',current.version,drinkSlot);}catch(_){error();}
  });
  parcelButton.addEventListener('click',showParcel);
  parcelClose.addEventListener('click',()=>hideParcel(true));
  parcelRoute.addEventListener('click',()=>{if(!bridge||!openParcel||pending||parcelWaiting||parcelRoute.disabled)return;parcelWaiting=true;parcelRoute.disabled=true;parcelStatus.textContent='Проверяем маршрут…';try{bridge.trigger(ui+'parcelRoute',openParcel);}catch(_){parcelResult(JSON.stringify({jobId:openParcel,status:'unavailable'}));}});
  hideParcel();
  close.addEventListener('click',()=>{if(bridge)bridge.trigger(ui+'close');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();if(openParcel){hideParcel(true);return;}if(bridge)bridge.trigger(ui+'close');}});
  retry.addEventListener('click',()=>{if(bridge){message('',false);close.focus();bridge.trigger(ui+'retry');}});
  function updateThirst(value){
    if(!current?.canDrink || !Number.isInteger(value) || value<0 || value>100)return;
    current.thirst=value;renderDrink();
  }
  detail(null);close.focus();
  if(bridge && bridge.events && typeof bridge.trigger==='function'){
    bridge.events.add(ui+'state',state);
    bridge.events.add(ui+'refreshing',refreshing);
    bridge.events.add(ui+'thirst',updateThirst);
    bridge.events.add(ui+'parcelResult',parcelResult);
    bridge.trigger(ui+'ready');
  }
  else message('Нет подключения к игровому клиенту.',false);
}());
