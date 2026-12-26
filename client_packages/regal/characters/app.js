'use strict';
(function(){
  const U='regal:ui:', $=id=>document.getElementById(id);
  const api=window.mp;
  let rows=[],points=[],spawnId=null,selected=null,mode='loading',pending=null,timer=null,seq=0;
  let guided=false,guidedArrival=false;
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
    if(document.body)document.body.className=formMode?'creation-mode':'roster-mode';
    $('eyebrow').textContent=formMode?'Создание персонажа':'Лос-Сантос';
    $('heading').textContent=formMode?'Новый персонаж':'Персонажи';
    $('lead').textContent=formMode?(guided?'Начните с имени, затем настройте внешность.':'Введите имя, по которому вас будут знать в городе.'):(guidedArrival?(points.length?'Персонаж готов. Выберите место входа.':'Персонаж готов. Можно войти в город.'):'Выберите, кем войти в город.');
    $('submit-label').textContent=guided?'К внешности':'Создать персонажа';
    $('entry-steps').hidden=!(guided && (formMode || (listMode && guidedArrival)));
    for(const id of ['step-name','step-look','step-place'])$(id).removeAttribute('aria-current');
    if(guided && formMode)$('step-name').setAttribute('aria-current','step');
    if(guided && listMode && guidedArrival)$('step-place').setAttribute('aria-current','step');
    F.hidden=!formMode;L.hidden=!listMode;play.hidden=!listMode || !selected;retry.hidden=!(mode==='error'||mode==='uncertain');
    const spawn=$('spawn-options');spawn.replaceChildren();
    $('spawn-wrap').hidden=!listMode || !selected || points.length===0;
    if(!$('spawn-wrap').hidden){
      points.forEach((p,i)=>{
        const card=node('label','spawn-card'), radio=node('input','spawn-radio'), body=node('span','spawn-card-inner');
        radio.type='radio';radio.name='arrival';radio.value=p.id;radio.checked=p.id===spawnId;radio.disabled=busy;
        radio.addEventListener('change',()=>{if(!pending){spawnId=p.id;$('spawn-hint').textContent=p.hint;}});
        const number=node('span','spawn-index',String(i+1).padStart(2,'0'));number.setAttribute('aria-hidden','true');
        body.appendChild(number);
        body.appendChild(node('span','spawn-title',p.label));
        card.appendChild(radio);card.appendChild(body);spawn.appendChild(card);
      });
      $('spawn-hint').textContent=points.find(p=>p.id===spawnId)?.hint || '';
    }
    play.disabled=busy;$('back').disabled=busy;$('submit').disabled=busy;$('first').disabled=busy;$('last').disabled=busy;
    if(!listMode)return;
    L.replaceChildren();
    const next=[1,2].find(i=>!rows.some(r=>r.slot===i));
    for(let i=1;i<=3;i++){
      const row=rows.find(r=>r.slot===i), active=!!row||i===next, isSelected=!!row&&row.id===selected;
      const item=node(active?'button':'div','slot'+(isSelected?' chosen':'')+(active?'':' unavailable'));
      item.appendChild(node('span','slot-number','0'+i));
      const body=node('span','slot-body');item.appendChild(body);
      body.appendChild(node('span','slot-name',row?row.firstName+' '+row.lastName:i===3?'Третий слот':i===next?'Создать персонажа':'Свободный слот'));
      body.appendChild(node('span','slot-meta',row?(isSelected?'Выбран':'Войти за персонажа'):i===3?'Заблокирован':i===next?(guided?'Имя, внешность и одежда':'Новый персонаж'):'Откроется после первого'));
      if(!active)item.setAttribute('aria-disabled','true');
      if(active){
        item.type='button';item.disabled=busy;
        item.appendChild(node('span','tail',row?(isSelected?'✓':'›'):'+'));
        item.lastChild.setAttribute('aria-hidden','true');
        if(row){
          item.setAttribute('aria-pressed',String(isSelected));
          item.addEventListener('click',()=>{if(selected!==row.id)guidedArrival=false;selected=row.id;say('');render();const first=$('spawn-options').querySelector(':checked');(first || play).focus();});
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
    const id=newid();wait('create',id);render();say(guided?'Открываем редактор внешности…':'Сохраняем персонажа…');send('create',id,a,b);
  });
  play.addEventListener('click',()=>{
    if(mode!=='list'||!selected||pending)return;
    const id=newid();wait('select',id);render();say('Ожидаем подтверждения входа…');send('select',id,selected,...(points.length?[spawnId]:[]));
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
    if(s.spawnPoints!==undefined && (!Array.isArray(s.spawnPoints) || s.spawnPoints.length<1 || s.spawnPoints.length>6 ||
      !s.spawnPoints.every(p=>p && typeof p.id==='string' && /^[a-z0-9_-]{1,24}$/.test(p.id) &&
        typeof p.label==='string' && p.label.length>0 && p.label.length<=48 && typeof p.hint==='string' && p.hint.length<=60) ||
      new Set(s.spawnPoints.map(p=>p.id)).size!==s.spawnPoints.length))return;
    points=s.spawnPoints || [];
    if(!points.some(p=>p.id===spawnId))spawnId=points[0]?.id || null;
    const kind=pending.kind;stop();const added=next.find(r=>!rows.some(o=>o.id===r.id));rows=next;
    guided=s.creationEnabled===true;
    const recommendation=typeof s.recommendedCharacterId==='string' && ids.has(s.recommendedCharacterId) ? s.recommendedCharacterId : null;
    guidedArrival=guided && Boolean(recommendation);
    selected=recommendation??((kind==='create'&&added)?added.id:ids.has(selected)?selected:null);
    mode='list';render();say(kind==='create'?'Персонаж сохранён. Теперь можно войти в город.':rows.length?'':'У вас пока нет персонажей.',kind==='create'?'ok':'');
    if(guidedArrival){const first=$('spawn-options').querySelector(':checked');(first || play).focus();}
    else if(kind==='create'&&!play.hidden)play.focus();else $('heading').focus();
  }
  if(api && typeof api.trigger==='function' && api.events && typeof api.events.add==='function'){
    api.events.add(U+'state',receive);refresh(true);
  } else {
    mode='offline';render();say('Нет соединения с игровым сервером. Откройте экран в клиенте Regal RP.','error');
  }
}());
