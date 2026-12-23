'use strict';
(()=>{
 const UI='regal:constructionOfficeUI:',$=id=>document.getElementById(id);
 const bridge=typeof window.mp?.trigger==='function'&&typeof window.mp?.events?.add==='function';
 const num=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,20})$/.test(v);
 const group=v=>String(v).replace(/\B(?=(\d{3})+(?!\d))/g,' ');
 const send=n=>{if(bridge)window.mp.trigger(UI+n);};
 const text=(id,t)=>{$(id).textContent=t;};
 const errors={activityBusy:'Заверши текущую работу или экзамен перед началом смены.',busy:'Сначала сдай взятый материал.',position:'Подойди к прорабу и попробуй снова.',unavailable:'Не удалось подтвердить действие. Открой меню у прораба снова.'};
 let action=null;
 function resize(){document.documentElement.style.setProperty('--ui-scale',Math.min(innerWidth/1440,innerHeight/810));}
 function update(raw){
  action=null;$('primary').disabled=true;$('primary').hidden=true;$('panel').hidden=true;
  let d;try{if(typeof raw==='string'&&raw.length<=1024)d=JSON.parse(raw);}catch(_){return;}
  if(!d||!['start','active','report','error'].includes(d.mode))return;
  $('details').hidden=true;$('totals').hidden=true;$('panel').classList.toggle('report',d.mode==='report');text('note','');
  if(d.mode==='report'){
   const r=d.report;if(!r||!Number.isSafeInteger(r.completed)||r.completed<0||!num(r.earned)||!num(r.xp)||!Number.isSafeInteger(r.seconds)||r.seconds<0)return;
   text('eyebrow','ОТЧЁТ');text('title','Смена завершена');text('description','Заработанное сохранено.');
   text('completed',group(r.completed));text('earned','$'+group(r.earned));text('report-xp','+'+group(r.xp)+' XP');text('duration',r.seconds<60?r.seconds+' сек':Math.floor(r.seconds/60)+' мин');
   for(const id of ['completed','earned','report-xp','duration'])$(id).title=$(id).textContent;
   $('totals').hidden=false;text('primary','Закрыть');action='close';
  }else if(d.mode==='error'){
   text('eyebrow','ПРОРАБ');text('title','Действие не завершено');text('description',errors[d.code]||errors.unavailable);
   text('primary','Закрыть');action='close';
  }else{
   if(typeof d.pending!=='boolean'||d.mode==='active'&&typeof d.canEnd!=='boolean')return;
   const start=d.mode==='start',status=d.uniformStatus;
   text('eyebrow','ПРОРАБ');text('title',start?'Начать смену':'Смена активна');
   text('description',start?'Возьми материалы на складе, отнеси их к указанной точке и выполни работу.':'Продолжай работу на стройплощадке или заверши смену у прораба.');
   text('experience',num(d.xp)?group(d.xp)+' XP':'Опыт недоступен');$('experience').title=$('experience').textContent;
   const kit=status==='available'?'Бесплатно':status==='worn'?'Выдана':'Недоступна';
   text('kit-status',kit);$('kit-status').classList.toggle('good',status==='available'||status==='worn');$('details').hidden=false;
   text('primary',d.pending?'Ожидание…':start?'Начать работу':'Завершить смену');
   text('note',start?'Смену можно завершить у прораба.':'Сначала сдай взятый материал, если он ещё у тебя.');
   if(!d.pending&&(start||d.canEnd))action=start?'start':'end';
  }
  $('primary').hidden=false;$('primary').disabled=!action||!bridge;$('panel').hidden=false;
 }
 $('primary').addEventListener('click',()=>{if(!action||$('primary').disabled)return;const next=action;action=null;$('primary').disabled=true;send(next);});
 $('escape').addEventListener('click',()=>send('close'));document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();send('close');}});
 resize();window.addEventListener('resize',resize);
 if(bridge){window.mp.events.add(UI+'state',update);send('ready');}
})();
