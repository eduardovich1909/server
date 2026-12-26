'use strict';
(()=>{
const mp=window.mp,$=s=>document.querySelector(s),keys=['face','hair','tone','kit'];
const tabs=Array.from(document.querySelectorAll('[data-page]'));
const rail=$('#controls'), detail=$('#detail'), scene=$('#scene'), save=$('#finish'), cancel=$('#cancel'), msg=$('#status');
const meta={
 heritage:['01','Генетика','Смешайте черты двух родителей.','head',68],
 face:['02','Черты лица','Настройте форму по отдельным зонам.','head',78],
 hair:['03','Причёска','','head',66],
 kit:['04','Одежда','Выберите стартовый комплект.','body',22]
};
const preset={'01':[0,21,35,40],'02':[3,24,55,50],'03':[7,31,70,60]};
const featureNames=['Ширина носа','Высота носа','Длина носа','Переносица','Кончик носа','Смещение переносицы','Высота бровей','Выступ бровей','Высота скул','Ширина скул','Объём щёк','Разрез глаз','Объём губ','Ширина челюсти','Высота челюсти','Длина подбородка','Выступ подбородка','Ширина подбородка','Форма подбородка','Ширина шеи'];
const regions=[['Нос',0,6],['Брови и глаза',6,8,11],['Скулы и щёки',8,11],['Губы',12,13],['Челюсть',13,19],['Шея',19,20]];
const names={tone:{'01':'Чёрный','02':'Тёмно-каштановый','03':'Медно-каштановый'},face:{'01':'Мягкий','02':'Сбалансированный','03':'Выраженный'}};
let rev=null, value=null, options=null, creation=false, page='hair', group=0, chooser=null, timer=null, busy=false, locked=false;
let preview=false, camera=false, frame=null, camFrame=null, angle=0, zoom=68, area='head', drag=null;
const number=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,Math.round(v)));
const normalizeAngle=n=>((n%360)+360)%360;
const trigger=(event,...args)=>{if(mp&&typeof mp.trigger==='function')mp.trigger('regal:styleUI:'+event,...args);};
const dom=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;};
function json(raw){if(typeof raw!=='string'||raw.length>4096)return null;try{return JSON.parse(raw);}catch{return null;}}
function validDetail(a){return a&&number(a.father,0,20)&&number(a.mother,21,41)&&number(a.shape,0,100)&&number(a.skin,0,100)&&Array.isArray(a.features)&&a.features.length===20&&a.features.every(n=>number(n,-100,100));}
function detailFor(face){const a=preset[face]||preset['01'];return {father:a[0],mother:a[1],shape:a[2],skin:a[3],features:Array(20).fill(0)};}
function status(text,error){msg.textContent=text;msg.dataset.error=error?'true':'false';}
function finishState(){save.disabled=rev===null||busy||locked;cancel.disabled=busy;rail.setAttribute('aria-busy',String(busy));}
function stop(){if(timer!==null)clearTimeout(timer);timer=null;busy=false;finishState();}
function draft(){return {...value,advanced:{...value.advanced,features:value.advanced.features.slice()}};}
function queuePreview(){
 if(!preview||busy||!value||frame!==null)return;
 frame=requestAnimationFrame(()=>{frame=null;if(preview&&!busy&&value)trigger('preview',JSON.stringify(draft()));});
}
function queueCamera(){
 if(!camera||camFrame!==null)return;
 camFrame=requestAnimationFrame(()=>{camFrame=null;if(camera)trigger('camera',angle,zoom,area);});
}
function aim(zone,level){
 area=zone;zoom=level;
 $('#view-head').setAttribute('aria-pressed',String(area==='head'));
 $('#view-body').setAttribute('aria-pressed',String(area==='body'));
 queueCamera();
}
function cameraView(raw){
 const s=json(raw)||{};const first=s.camera===true&&!camera;
 camera=s.camera===true;preview=s.preview===true;
 $('#view').hidden=!camera;scene.dataset.enabled=String(camera);
 if(camera){scene.tabIndex=0;scene.removeAttribute('aria-hidden');scene.setAttribute('aria-label','Камера: стрелки влево и вправо вращают, плюс и минус приближают.');}
 else{scene.tabIndex=-1;scene.setAttribute('aria-hidden','true');}
 if(first)aim(meta[page][3],meta[page][4]);
 const diagnostic={'camera-api':'Камера недоступна (API).','camera-busy':'Камера игры сейчас занята.','camera-position':'Не удалось определить позицию камеры.','camera-create':'Не удалось создать камеру.','camera-activate':'Не удалось включить камеру.','camera-render':'Не удалось вывести камеру.','camera-aim':'Не удалось навести камеру.','ped-stream':'Ожидаем модель для примерки.','ped-create':'Не удалось создать модель.','ped-paint':'Не удалось применить образ к модели.'};
 const reason=typeof s.reason==='string'&&Object.prototype.hasOwnProperty.call(diagnostic,s.reason)?diagnostic[s.reason]:'';
 if(!busy&&!locked&&value)status(preview?'Изменения видны на примерке.':(reason?reason+' ':'')+'Образ применится после сохранения.');
 if(preview)queuePreview();
}
function switchPage(p){
 if(!Object.prototype.hasOwnProperty.call(meta,p))return;
 page=p;chooser=null;const m=meta[p];$('#chapter').textContent=m[0];$('#category').textContent=m[1];$('#subtitle').textContent=m[2];$('#subtitle').hidden=!m[2];
 tabs.forEach(b=>{const on=b.dataset.page===p;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
 rail.setAttribute('aria-labelledby','tab-'+p);render();aim(m[3],m[4]);
}
tabs.forEach((b,i)=>{
 b.addEventListener('click',()=>switchPage(b.dataset.page));
 b.addEventListener('keydown',e=>{const offset=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
 if(offset||e.key==='Home'||e.key==='End'){e.preventDefault();const n=offset?(i+offset+tabs.length)%tabs.length:e.key==='Home'?0:tabs.length-1;tabs[n].focus();switchPage(tabs[n].dataset.page);}});
});
function button(parent,text,label,action,cls){
 const b=dom('button',cls,text);b.type='button'; b.setAttribute('aria-label',label||text);b.addEventListener('click',()=>{if(!busy&&!locked)action(b);});parent.appendChild(b);return b;
}
function block(label){const p=dom('section','block');p.appendChild(dom('h3','section-label',label));detail.appendChild(p);return p;}
function choices(p,list,active,choose,cls){
 const row=dom('div',cls||'trio');p.appendChild(row);
 const controls=list.map(item=>{
  const b=button(row,item.text,item.label,()=>{
   choose(item.id);
   Array.from(row.children).forEach(n=>n.setAttribute('aria-pressed',String(n.dataset.id===String(item.id))));
  },cls==='color-group'?'swatch':'');
  if(item.color){const c=dom('span');c.dataset.color=item.id;c.setAttribute('aria-hidden','true');b.appendChild(c);b.title=item.label;}
  b.dataset.id=String(item.id);b.setAttribute('aria-pressed',String(item.id===active));return b;
 });
 controls.forEach((b,i)=>b.addEventListener('keydown',e=>{const step=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;if(step){e.preventDefault();controls[(i+step+controls.length)%controls.length].focus();}}));
 return row;
}
function parents(p,key,min,max,label){
 const p0=dom('div','stepper');p.appendChild(p0);const grid=dom('div','parent-grid');p.appendChild(grid);
 let summary;
 const select=n=>{value.advanced[key]=n;sync();queuePreview();};
 function sync(){
  const n=String(value.advanced[key]-min+1);summary.textContent=n+' / '+String(max-min+1);
  summary.setAttribute('aria-label',label+': '+n+' из '+(max-min+1)+'. Показать варианты');
  summary.setAttribute('aria-expanded',String(chooser===key));
  grid.hidden=chooser!==key;
  Array.from(grid.querySelectorAll('button')).forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.id)===value.advanced[key])));
 }
 function step(d){const x=(value.advanced[key]-min+d+max-min+1)%(max-min+1);select(min+x);}
 button(p0,'‹','Предыдущий: '+label,()=>step(-1));
 summary=button(p0,'',label,()=>{chooser=chooser===key?null:key;render();const e=$('#parent-'+key);if(e)e.focus();},'summary');summary.id='parent-'+key;
 button(p0,'›','Следующий: '+label,()=>step(1));
 if(chooser===key){
  choices(grid,Array.from({length:max-min+1},(_,i)=>({id:i+min,text:String(i+1),label:label+' '+String(i+1)})),value.advanced[key],select,'choice-grid');
 }
 sync();
}
function slider(p,id,label,min,max,get,set,ends){
 const section=dom('div','slider-block'), head=dom('div','slider-head'), title=dom('span',null,label), output=dom('output');
 title.id='label-'+id;head.append(title,output);
 const el=dom('div','slider'), track=dom('span','slider-track');track.appendChild(dom('i'));el.appendChild(track);
 el.id=id;el.tabIndex=0;el.setAttribute('role','slider');el.setAttribute('aria-labelledby',title.id);
 el.setAttribute('aria-valuemin',min);el.setAttribute('aria-valuemax',max);
 section.append(head,el);
 if(ends){const end=dom('div','extremes');end.append(dom('span',null,ends[0]),dom('span',null,ends[1]));section.appendChild(end);}
 p.appendChild(section);
 function paint(){const val=get();output.textContent=String(val);el.setAttribute('aria-valuenow',val);section.style.setProperty('--value',((val-min)*100/(max-min))+'%');}
 function put(val){if(busy||locked)return;val=clamp(val,min,max);if(get()!==val){set(val);paint();queuePreview();}}
 function mouse(e){const r=track.getBoundingClientRect();if(r.width>0)put(min+(e.clientX-r.left)*(max-min)/r.width);}
 el.addEventListener('pointerdown',e=>{if(e.button!==0||busy||locked)return;e.preventDefault();el.focus();el.setPointerCapture(e.pointerId);mouse(e);});
 el.addEventListener('pointermove',e=>{if(el.hasPointerCapture(e.pointerId))mouse(e);});
 el.addEventListener('keydown',e=>{const changes={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,PageUp:10,PageDown:-10};
 if(e.key==='Home'||e.key==='End'||Object.prototype.hasOwnProperty.call(changes,e.key)){e.preventDefault();put(e.key==='Home'?min:e.key==='End'?max:get()+changes[e.key]);}});
 paint();
}
function render(){
 detail.textContent='';detail.scrollTop=0;if(!value||!options)return;
 const adv=value.advanced;
 if(page==='heritage'){
  parents(block('Отец'),'father',0,20,'Отец');parents(block('Мать'),'mother',21,41,'Мать');
  const b=block('Сходство');slider(b,'shape','Черты лица',0,100,()=>adv.shape,n=>adv.shape=n,['Отец','Мать']);
  slider(b,'skin','Тон кожи',0,100,()=>adv.skin,n=>adv.skin=n,['Отец','Мать']);
 }else if(page==='face'){
  const p=block('Зона');const row=choices(p,regions.map((r,i)=>({text:r[0],id:i})),group,i=>{group=i;render();const found=$('#detail [data-id="'+i+'"]');if(found)found.focus();},'trio groups');row.setAttribute('aria-label','Зона лица');
  const [name,start,end,extra]=regions[group];const v=block(name);
  for(let i=start;i<end;i++)slider(v,'feature-'+i,featureNames[i],-100,100,()=>adv.features[i],n=>adv.features[i]=n);
  if(extra!==undefined)slider(v,'feature-'+extra,featureNames[extra],-100,100,()=>adv.features[extra],n=>adv.features[extra]=n);
  choices(block('Готовая форма'),options.face.map(x=>({id:x.id,text:names.face[x.id]||x.label})),value.face,id=>{
    value.face=id;value.advanced=detailFor(id);render();queuePreview();
  });
 }else if(page==='hair'){
  const hair=dom('section','block hair-block');detail.appendChild(hair);
  const variants=options.hair.map((x,i)=>({id:x.id,label:'Примерить причёску '+String(i+1)}));
  const row=choices(hair,variants,value.hair,id=>{value.hair=id;queuePreview();},'hair-grid');
  Array.from(row.children).forEach(b=>{
   const art=document.createElementNS('http://www.w3.org/2000/svg','svg');
   art.setAttribute('viewBox','0 0 96 96');art.setAttribute('aria-hidden','true');
   const add=(cls,d)=>{const a=document.createElementNS('http://www.w3.org/2000/svg','path');a.setAttribute('class',cls);a.setAttribute('d',d);art.appendChild(a);};
   add('profile','M13 95c0-15 12-28 33-31l4-13c-7-8-10-15-9-24 0-15 11-27 28-24 16 3 20 17 20 31l5 8-8 2-1 13c-1 6-7 10-14 8l-1 11c11 5 17 12 20 19z');
   const strokes={'01':'M41 25c1-14 11-22 26-21 10 1 17 6 20 16','02':'M41 29c0-14 9-24 20-26 12-2 24 6 27 19l-15-6-15 2-9 10z','03':'M40 31C32 19 41 8 48 7c7-8 21-8 29-3 7 3 13 9 14 17l-15-11-16 7-11 13z'};
   add('cut',strokes[b.dataset.id]||strokes['01']);
   const mark=dom('span','check');mark.setAttribute('aria-hidden','true');
   const tick=document.createElementNS('http://www.w3.org/2000/svg','svg');tick.setAttribute('viewBox','0 0 20 20');
   const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','m5 10 3 3 7-7');tick.appendChild(path);mark.appendChild(tick);b.append(art,mark);
  });
  choices(block('Цвет волос'),options.tone.map(x=>({id:x.id,label:names.tone[x.id]||x.label,color:true})),value.tone,id=>{value.tone=id;queuePreview();},'color-group');
 }else{
  choices(block('Стартовый комплект'),options.kit.map(x=>({id:x.id,text:x.label})),value.kit,id=>{value.kit=id;queuePreview();});
 }
}
function fill(raw){
 const s=json(raw);
 if(!s||!number(s.rev,0,2147483647)||!s.look||!s.options)return;
 if(!keys.every(k=>Array.isArray(s.options[k])&&s.options[k].length>0&&s.options[k].length<=12&&s.options[k].every(v=>v&&typeof v.id==='string'&&typeof v.label==='string')&&s.options[k].some(v=>v.id===s.look[k])))return;
 value={};keys.forEach(k=>value[k]=s.look[k]);
 value.advanced=validDetail(s.look.advanced)?{...s.look.advanced,features:s.look.advanced.features.slice()}:detailFor(value.face);
 creation=s.mode==='creation';
 $('#atelier-title').textContent=creation?'Образ персонажа':'Внешность';
 $('#entry-progress').hidden=!creation;
 $('#finish-label').textContent=creation?'К выбору места':'Сохранить образ';
 options=s.options;rev=s.rev;locked=false;stop();switchPage(creation?'heritage':page);
 status(creation?'Внешность и стартовая одежда сохранятся перед входом.':'Выберите параметры образа.');
}
function saveNow(){
 if(!value||rev===null||busy||locked)return;
 busy=true;finishState();status('Сохраняем образ…');
 timer=setTimeout(()=>{locked=true;stop();status(creation?'Нет подтверждения. Вернитесь к списку, чтобы проверить результат.':'Нет подтверждения. Закройте ателье и откройте его снова.',true);},10000);
 trigger('save',rev,JSON.stringify(draft()));
}
function close(){if(!busy)trigger('cancel');}
function error(raw){
 const e=json(raw);locked=!!e&&e.code==='STALE';stop();
 const message=creation&&e&&typeof e.message==='string'&&e.message.length<=160?e.message:'';
 status(message||(locked?(creation?'Образ уже изменён. Вернитесь к списку, чтобы проверить результат.':'Образ уже изменён. Откройте ателье снова.'):creation?'Не удалось сохранить персонажа. Проверьте параметры и повторите.':'Не удалось сохранить образ. Повторите попытку.'),true);
}
save.addEventListener('click',saveNow);cancel.addEventListener('click',close);
document.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});
$('#view-head').addEventListener('click',()=>aim('head',68));$('#view-body').addEventListener('click',()=>aim('body',22));
scene.addEventListener('pointerdown',e=>{if(!camera||e.button!==0)return;e.preventDefault();scene.focus();scene.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,a:angle};scene.dataset.dragging='true';});
scene.addEventListener('pointermove',e=>{if(camera&&drag&&e.pointerId===drag.id){angle=normalizeAngle(Math.round(drag.a+(e.clientX-drag.x)*.58));queueCamera();}});
function endDrag(){drag=null;scene.dataset.dragging='false';}
scene.addEventListener('lostpointercapture',endDrag);scene.addEventListener('pointercancel',endDrag);scene.addEventListener('pointerup',endDrag);
scene.addEventListener('wheel',e=>{if(camera&&e.deltaY){e.preventDefault();zoom=clamp(zoom+(e.deltaY<0?6:-6),0,100);queueCamera();}},{passive:false});
scene.addEventListener('keydown',e=>{if(!camera)return;
 if(e.key==='ArrowLeft'||e.key==='ArrowRight')angle=normalizeAngle(angle+(e.key==='ArrowRight'?10:-10));
 else if(['+','=','-'].includes(e.key))zoom=clamp(zoom+(e.key==='-'?-6:6),0,100);
 else return;e.preventDefault();queueCamera();});
if(mp&&mp.events&&typeof mp.events.add==='function'&&typeof mp.trigger==='function'){
 mp.events.add('regal:styleUI:state',fill);mp.events.add('regal:styleUI:view',cameraView);mp.events.add('regal:styleUI:error',error);trigger('ready');
}else status('Редактор внешности доступен при создании персонажа.');
})();
