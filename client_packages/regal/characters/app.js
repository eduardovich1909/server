'use strict';
(function(){
  const U='regal:ui:', $=id=>document.getElementById(id);
  const api=window.mp;
  let rows=[],selected=null,mode='loading',pending=null,timer=null,seq=0;
  const F=$('form'), L=$('list'), status=$('status'), retry=$('retry'), play=$('play');
  function say(message,kind=''){status.textContent=message;status.className='status '+kind;}
  const newid=()=>Date.now().toString(36)+'-'+(++seq).toString(36);
  const shortName=s=>typeof s==='string' && s.length>=2 && s.length<=24 && /^(?:[A-Za-z]+(?:-[A-Za-z]+)?|[А-ЯЁа-яё]+(?:-[А-ЯЁа-яё]+)?)$/.test(s);
  function node(tag,cls,value){const e=document.createElement(tag);e.className=cls;if(value!==undefined)e.textContent=value;return e;}
  function send(event,...args){api.trigger(U+event,...args);}
  function stop(){clearTimeout(timer);pending=null;timer=null;}
  function uncertain(){
    stop();mode='uncertain';render();
    say('Ответ сервера не получен. Обновите список перед следующим действием.','error');
    retry.focus();
  }
  function wait(kind,id){stop();pending={kind,id};timer=setTimeout(uncertain,12000);}
  function render(){
    const formMode=mode==='create', listMode=mode==='list', busy=Boolean(pending);
    $('eyebrow').textContent=formMode?'НОВОЕ ЛИЧНОЕ ДЕЛО':'ЛИЧНОЕ ДЕЛО';
    $('heading').textContent=formMode?'Новый персонаж':'Персонажи';
    $('lead').textContent=formMode?'Введите имя, по которому вас будут знать в городе.':'Выберите, кем войти в город.';
    F.hidden=!formMode;L.hidden=!listMode;play.hidden=!listMode || !selected;retry.hidden=!(mode==='error'||mode==='uncertain');
    play.disabled=busy;$('back').disabled=busy;$('submit').disabled=busy;$('first').disabled=busy;$('last').disabled=busy;
    if(!listMode)return;
    L.replaceChildren();
    const next=[1,2].find(i=>!rows.some(r=>r.slot===i));
    for(let i=1;i<=3;i++){
      const row=rows.find(r=>r.slot===i), active=!!row||i===next, isSelected=!!row&&row.id===selected;
      const item=node(active?'button':'div','slot'+(isSelected?' chosen':'')+(active?'':' unavailable'));
      item.appendChild(node('span','slot-number','0'+i));
      const body=node('span','slot-body');item.appendChild(body);
      body.appendChild(node('span','slot-name',row?row.firstName+' '+row.lastName:i===3?'Дополнительный слот':i===next?'Создать персонажа':'Свободный слот'));
      body.appendChild(node('span','slot-meta',row?(isSelected?'ВЫБРАН':'ПЕРСОНАЖ'):i===3?'ЗАКРЫТ · ПОКУПКА НЕДОСТУПНА':i===next?'НОВОЕ ЛИЧНОЕ ДЕЛО':'ПОСЛЕ СОЗДАНИЯ ПЕРВОГО'));
      if(active){
        item.type='button';item.disabled=busy;
        item.appendChild(node('span','tail',row?(isSelected?'✓':'›'):'+'));
        item.lastChild.setAttribute('aria-hidden','true');
        if(row){
          item.setAttribute('aria-pressed',String(isSelected));
          item.addEventListener('click',()=>{selected=row.id;say('');render();play.focus();});
        } else item.addEventListener('click',()=>{
          mode='create';say('');F.reset();['first','last'].forEach(k=>$(k).removeAttribute('aria-invalid'));render();$('first').focus();
        });
      }
      L.appendChild(item);
    }
  }
  function back(){
    if(pending||mode!=='create')return;
    mode='list';render();say('');const btn=L.querySelector('button:not(:disabled)');if(btn)btn.focus();
  }
  function refresh(initial){
    if(pending)return;
    mode='loading';wait('list',null);render();say('Загрузка персонажей…');send(initial?'ready':'list');
  }
  $('back').addEventListener('click',back);
  retry.addEventListener('click',()=>refresh(false));
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&mode==='create'&&!pending){e.preventDefault();back();}});
  F.addEventListener('submit',e=>{
    e.preventDefault();if(mode!=='create'||pending)return;
    const a=$('first').value.trim(), b=$('last').value.trim();
    const fields=[['first',a],['last',b]];let bad;
    for(const [k,v] of fields){const valid=shortName(v);$(k).setAttribute('aria-invalid',String(!valid));if(!valid&&!bad)bad=$(k);}
    if(bad){say('Проверьте имя и фамилию: 2–24 буквы одного алфавита, без пробелов.','error');bad.focus();return;}
    const id=newid();wait('create',id);render();say('Сохраняем персонажа…');send('create',id,a,b);
  });
  play.addEventListener('click',()=>{
    if(mode!=='list'||!selected||pending)return;
    const id=newid();wait('select',id);render();say('Ожидаем подтверждения входа…');send('select',id,selected);
  });
  function receive(raw){
    let s;try{s=JSON.parse(raw);}catch(e){return;}
    // An unsolicited / old list cannot finish a mutation or a timed-out request.
    if(!s || !pending || (pending.id ? s.requestId!==pending.id : Boolean(s.requestId)))return;
    if(s.status==='error'){
      const kind=pending.kind;stop();mode=kind==='list'?'error':(kind==='create'?'create':'list');render();say(typeof s.message==='string'&&s.message?s.message:'Сервер не подтвердил действие.','error');
      if(!retry.hidden)retry.focus();else if(mode==='create')$('first').focus();else if(!play.hidden)play.focus();
      return;
    }
    if(s.status!=='ready'||!Array.isArray(s.characters)||pending.kind==='select')return;
    const slots=new Set(),ids=new Set(),next=[];
    for(const c of s.characters){
      if(!c||typeof c.id!=='string'||!c.id||!Number.isInteger(c.slot)||c.slot<1||c.slot>2||slots.has(c.slot)||ids.has(c.id)||typeof c.firstName!=='string'||typeof c.lastName!=='string')return;
      next.push(c);slots.add(c.slot);ids.add(c.id);
    }
    const kind=pending.kind;stop();const added=next.find(r=>!rows.some(o=>o.id===r.id));rows=next;
    selected=(kind==='create'&&added)?added.id:ids.has(selected)?selected:null;
    mode='list';render();say(kind==='create'?'Персонаж сохранён. Теперь можно войти в город.':rows.length?'':'У вас пока нет персонажей.',kind==='create'?'ok':'');
    if(kind==='create'&&!play.hidden)play.focus();else $('heading').focus();
  }
  if(api && typeof api.trigger==='function' && api.events && typeof api.events.add==='function'){
    api.events.add(U+'state',receive);refresh(true);
  } else {
    mode='offline';render();say('Нет соединения с игровым сервером. Откройте экран в клиенте Regal RP.','error');
  }
}());
