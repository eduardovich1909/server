'use strict';
(()=>{
  const NS='regal:jobsUI:', $=id=>document.getElementById(id);
  const emit=(name)=>{if(window.mp&&typeof mp.trigger==='function')mp.trigger(NS+name);};
  let ready=false,nativeMap=false,pending=false,closed=false;
  function resize(){document.documentElement.style.setProperty('--ui-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));}
  window.addEventListener('resize',resize);resize();
  function draw(raw){if(closed)return;let d;try{d=typeof raw==='string'?JSON.parse(raw):raw;}catch(_){}
    ready=d?.status==='ready'&&d.job==='courier';nativeMap=ready&&d.nativeMap===true;pending=false;
    $('native-map').hidden=!nativeMap;$('native-map').disabled=!nativeMap;
    $('office').hidden=!ready;$('mark').hidden=!ready;$('mark').disabled=!ready;
    $('status').hidden=ready;$('status').textContent=d?.status==='loading'?'Загрузка…':'Офис недоступен. Откройте меню заново.';
  }
  $('mark').addEventListener('click',()=>{if(!ready||pending||closed)return;pending=true;$('mark').disabled=true;$('native-map').disabled=true;emit('mark');});
  $('native-map').addEventListener('click',()=>{if(!nativeMap||pending||closed)return;pending=true;$('native-map').disabled=true;$('mark').disabled=true;emit('map');});
  const close=()=>{if(!closed){closed=true;emit('close');}};
  $('close').addEventListener('click',close);document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
  if(window.mp?.events?.add)mp.events.add(NS+'state',draw);
  draw({status:'loading'});emit('ready');
})();
