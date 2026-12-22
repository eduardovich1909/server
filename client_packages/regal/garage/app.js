'use strict';
(()=>{
  const NS='regal:garageUI:';
  const $=id=>document.getElementById(id);
  const fields={stored:'Не выдан',active:'Выдан',busy:'Выполняется операция',unavailable:'Недоступен'};
  const messages={stored:'Выдача на площадке',active:'Возврат на площадке',busy:'Повторите позже.',unavailable:'Состояние не подтверждено.'};
  const validId=(value,zero=false)=>typeof value==='string'&&(zero?/^(0|[1-9][0-9]{0,18})$/:/^[1-9][0-9]{0,18}$/).test(value)&&(value.length<19||value<='9223372036854775807');
  const emit=(kind,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+kind,...args);};
  let vehicles=[],cursor='0',next=null,selected=null,pending=false,closed=false;
  function show(){
    const v=vehicles.find(row=>row.id===selected);
    $('detail').hidden=!v;
    for(const node of $('rows').children){node.setAttribute('aria-pressed',String(node.dataset.id===selected));node.disabled=pending;}
    if(!v)return;
    $('model').textContent=v.label;
    $('state').textContent=fields[v.state];
    $('instruction').textContent=messages[v.state];
    $('action').hidden=v.state!=='stored'&&v.state!=='active';
    $('action').textContent=v.state==='active'?'Вернуть автомобиль':'Выдать автомобиль';
    $('action').disabled=pending;
  }
  function controls(){
    $('next').hidden=!next;$('first').hidden=cursor==='0';
    $('pagination').hidden=!next&&cursor==='0';
    $('next').disabled=pending;$('first').disabled=pending;
    $('retry').disabled=pending;
  }
  function draw(raw){
    if(closed)return;
    let data;try{data=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){data=null;}
    const focused=document.activeElement?.dataset?.id;
    pending=false;
    const ready=data?.status==='ready'&&Array.isArray(data.vehicles)&&data.vehicles.length<=25;
    if(!ready){
      vehicles=[];cursor='0';next=null;selected=null;
      $('empty').hidden=false;$('empty').textContent=data?.status==='loading'?'Загрузка…':'Гараж недоступен.';
      $('retry').hidden=data?.status==='loading';
    }else{
      const used=new Set();
      vehicles=data.vehicles.filter(row=>{
        if(!row||!validId(row.id)||typeof row.label!=='string'||row.label.length===0||row.label.length>64||!Object.hasOwnProperty.call(fields,row.state)||used.has(row.id))return false;
        used.add(row.id);return true;
      });
      cursor=validId(data.cursor,true)?data.cursor:'0';
      next=validId(data.nextCursor)&&data.nextCursor!==cursor?data.nextCursor:null;
      if(!vehicles.some(v=>v.id===selected))selected=vehicles[0]?.id??null;
      $('empty').hidden=!!vehicles.length;$('empty').textContent='Нет личных автомобилей';
      $('retry').hidden=true;
    }
    $('count').textContent=ready?(String(vehicles.length)+(next?'+':'')):'';
    document.querySelector('.list').classList.toggle('has-items',vehicles.length>0);
    $('rows').replaceChildren();
    for(const row of vehicles){
      const b=document.createElement('button');b.type='button';b.dataset.id=row.id;
      const title=document.createElement('strong');title.textContent=row.label;
      const status=document.createElement('small');status.textContent=fields[row.state];
      b.append(title,status);b.addEventListener('click',()=>{selected=row.id;show();});$('rows').append(b);
    }
    controls();show();
    if(focused)Array.from($('rows').children).find(n=>n.dataset.id===focused)?.focus({preventScroll:true});
    if(ready&&typeof data.message==='string'&&data.message.length<=100&&selected)$('instruction').textContent=data.message;
  }
  function list(after){
    if(pending||closed)return;
    pending=true;controls();show();emit('list',after);
  }
  $('retry').addEventListener('click',()=>list('0'));
  $('first').addEventListener('click',()=>list('0'));
  $('next').addEventListener('click',()=>{if(next)list(next);});
  $('action').addEventListener('click',()=>{
    const v=vehicles.find(row=>row.id===selected);
    if(!v||pending||closed||!['active','stored'].includes(v.state))return;
    pending=true;controls();show();emit('action',v.state==='active'?'return':'spawn',v.id,cursor);
  });
  const close=()=>{if(!closed){closed=true;emit('close');}};
  $('close').addEventListener('click',close);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add)mp.events.add(NS+'state',draw);
  draw({status:'loading'});
  emit('ready');
})();
