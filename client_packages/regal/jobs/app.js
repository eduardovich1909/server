'use strict';
(()=>{
  const NS='regal:jobsUI:', $=id=>document.getElementById(id);
  const emit=(name,...args)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name,...args);};
  let ready=false,nativeMap=false,pending=false,closed=false,courier=false,schools=[],exam=false,view='courier',category=null,mapPoints=null,mapPlayer=null,roadLayer=null;
  const mapView=window.RegalMapView?.create($('interactive-map'),id=>{
    if(!ready||pending||closed||!mapPoints?.some(p=>p.id===id))return;
    if(id==='courier'&&courier)view='courier';
    else if(id.startsWith('school:')&&schools.some(e=>e.category===id.slice(7))){view='school';category=id.slice(7);}
    render();
  },layer=>{if(layer)$('map-note').textContent='Карта • '+layer.attribution;});
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  function render(){
    const isSchool=ready&&view==='school',selected=schools.find(e=>e.category===category),usable=!!selected&&(!exam||selected.licensed===false);
    document.body.classList.toggle('school-mode',isSchool);document.body.classList.toggle('exam-mode',isSchool&&exam);
    $('brand-label').textContent=isSchool?'RP':'DELIVERY';$('tabs').hidden=!ready||exam||!courier||!schools.length;
    $('tab-work').setAttribute('aria-pressed',String(!isSchool));$('tab-important').setAttribute('aria-pressed',String(isSchool));
    $('title').textContent=isSchool?(exam?'Выбрать категорию':'Автошкола'):'Курьер';
    $('description').textContent=isSchool?(exam?'Практический экзамен на\nслужебном транспорте.':'Получите водительские права\nв автошколе Лос-Сантоса.'):'Забирайте заказы на складе\nи доставляйте их по городу.';
    $('description').style.whiteSpace='pre-line';
    $('native-map').hidden=!ready||isSchool||!nativeMap;$('native-map').disabled=pending||!ready||isSchool||!nativeMap;
    $('office').hidden=!ready||isSchool;$('school-panel').hidden=!isSchool;
    let mapped=false;
    $('map-note').textContent='Схема по координатам • дороги в GTA';
    if(ready&&!isSchool&&mapPoints&&mapView)mapped=mapView.set(mapPoints,'courier',mapPlayer,{courier:'Офис доставки','school:A':'A','school:B':'B'},roadLayer);
    else if(!mapPoints)mapView?.clear();
    $('office').classList.toggle('embedded',mapped);$('decorative-map').hidden=mapped;
    if(!mapped)$('map-note').textContent='Иллюстрация • реальные точки в GTA';

    $('school-heading').textContent=exam?'Доступные категории':'Категория экзамена';$('school-help').hidden=!exam;$('school-help').textContent=exam&&!usable?'Все доступные категории уже открыты.':'Перед экзаменом необходимо завершить рабочую смену.';
    for(const key of ['A','B']){
      const button=$('category-'+key),entry=schools.find(e=>e.category===key);button.hidden=!entry;button.disabled=pending||!entry||exam&&entry.licensed===true;button.setAttribute('aria-pressed',String(key===category));
      button.querySelector('small').textContent=exam?'Практический экзамен':key==='A'?'Права на скутер и мотоцикл':'Права на легковые автомобили';
      button.querySelector('span').textContent=exam&&entry?.licensed?'Права получены':exam&&category===key?'Выбрано':'';
    }
    $('mark').textContent=isSchool?(exam?'Начать экзамен':'Отметить автошколу'):'Отметить офис на карте';$('mark').hidden=!ready||isSchool&&!usable;$('mark').disabled=pending||!ready||isSchool&&!usable;
    $('school-map').hidden=!isSchool||exam||!nativeMap;$('school-map').disabled=pending||!usable||!nativeMap;
    $('status').hidden=ready;
  }
  function draw(raw){if(closed)return;let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}
    courier=d?.job==='courier';schools=Array.isArray(d?.schools)?d.schools.filter(e=>['A','B'].includes(e?.category)):[];exam=d?.mode==='exam';
    mapPoints=window.RegalMapGeometry?.validate(d?.mapPoints)||null;mapPlayer=d?.mapPlayer||null;roadLayer=d?.roadLayer||null;
    ready=d?.status==='ready'&&(courier||schools.length>0);nativeMap=ready&&!exam&&d.nativeMap===true;pending=false;view=courier&&!exam?'courier':'school';category=schools.find(e=>!exam||e.licensed===false)?.category??null;
    $('status').textContent=d?.status==='loading'?'Загрузка…':'Объект недоступен. Откройте меню заново.';render();
  }
  $('tab-work').addEventListener('click',()=>{if(!pending&&courier){view='courier';render();}});
  $('tab-important').addEventListener('click',()=>{if(!pending&&schools.length){view='school';render();}});
  for(const key of ['A','B'])$('category-'+key).addEventListener('click',()=>{if(!pending&&schools.some(e=>e.category===key&&(!exam||e.licensed===false))){category=key;render();}});
  $('mark').addEventListener('click',()=>{if(!ready||pending||closed||$('mark').disabled)return;pending=true;render();if(view==='courier')emit('mark');else emit(exam?'startExam':'mark',category);});
  $('native-map').addEventListener('click',()=>{if(!nativeMap||pending||closed||view!=='courier')return;pending=true;render();emit('map');});
  $('school-map').addEventListener('click',()=>{if(!nativeMap||pending||closed||view!=='school'||$('school-map').disabled)return;pending=true;render();emit('map',category);});
  const close=()=>{if(!closed){closed=true;emit('close');}};
  $('close').addEventListener('click',close);document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add)mp.events.add(NS+'state',draw);
  draw({status:'loading'});emit('ready');
})();
