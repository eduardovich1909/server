'use strict';
(()=>{
const mp=window.mp,keys=['face','hair','tone','kit'],captions=['Черты лица','Причёска','Цвет волос','Комплект одежды'];
const $=s=>document.querySelector(s),box=$('#options'),save=$('#save'),msg=$('#status');
let rev=null,busy=false,timer=null;const selects={};
function stop(){if(timer!==null)clearTimeout(timer);timer=null;busy=false;}
function status(text){msg.textContent=text;}
function message(raw){if(typeof raw!=='string'||raw.length>4096)return null;try{return JSON.parse(raw);}catch{return null;}}
const featureNames=['Ширина носа','Высота носа','Длина носа','Переносица','Кончик носа','Смещение переносицы','Высота бровей','Выступ бровей','Высота скул','Ширина скул','Объём щёк','Разрез глаз','Объём губ','Ширина челюсти','Высота челюсти','Длина подбородка','Выступ подбородка','Ширина подбородка','Форма подбородка','Ширина шеи'];
const presetValues={'01':[0,21,35,40],'02':[3,24,55,50],'03':[7,31,70,60]};
let detail={},faceControls=[],previewFrame=null,canPreview=false;
function controlRow(parent,key,label,el){const row=document.createElement('div'),lab=document.createElement('label');
 row.className='row';lab.textContent=label;lab.htmlFor=key;el.id=key;row.append(lab,el);parent.appendChild(row);return el;}
function range(parent,id,label,min,max,value,changed){
 const row=document.createElement('div'),lab=document.createElement('label'),out=document.createElement('output'),input=document.createElement('input');row.className='tuner';
 lab.htmlFor=id;lab.textContent=label;input.type='range';input.min=min;input.max=max;input.step=1;input.id=id;input.value=value;out.textContent=value;
 input.addEventListener('input',()=>{out.textContent=input.value;changed();});row.append(lab,out,input);parent.appendChild(row);
 return {el:input,set(v){input.value=v;out.textContent=v;}};
}
function buildDetail(s){
 const family=$('#family'),features=$('#features'),cams=$('#camera');family.textContent='';features.textContent='';cams.textContent='';detail={};faceControls=[];
 const fallback=presetValues[s.look.face]||presetValues['01'];
 const adv=s.look.advanced||{father:fallback[0],mother:fallback[1],shape:fallback[2],skin:fallback[3],features:Array(20).fill(0)};
 for(const [key,caption,min,max] of [['father','Отец',0,20],['mother','Мать',21,41]]){
  const sel=controlRow(family,'parent-'+key,caption,document.createElement('select'));
  for(let n=min;n<=max;n++){const opt=document.createElement('option');opt.value=String(n);opt.textContent=caption+' '+String(n-min+1).padStart(2,'0');sel.appendChild(opt);}
  sel.value=String(adv[key]);detail[key]=sel;sel.addEventListener('change',queuePreview);
 }
 detail.shape=range(family,'blend-shape','Сходство черт · отец / мать',0,100,adv.shape,queuePreview);
 detail.skin=range(family,'blend-skin','Сходство тона кожи · отец / мать',0,100,adv.skin,queuePreview);
 faceControls=featureNames.map((name,i)=>range(features,'feature-'+i,name,-100,100,adv.features[i],queuePreview));
 const orient=()=>{if(mp&&detail.angle&&detail.zoom)mp.trigger('regal:styleUI:camera',Number(detail.angle.el.value),Number(detail.zoom.el.value));};
 detail.angle=range(cams,'camera-angle','Поворот, °',0,360,0,orient);detail.zoom=range(cams,'camera-zoom','Приближение',0,100,45,orient);
 selects.face.addEventListener('change',()=>{const v=presetValues[selects.face.value];detail.father.value=v[0];detail.mother.value=v[1];detail.shape.set(v[2]);detail.skin.set(v[3]);faceControls.forEach(c=>c.set(0));queuePreview();});
 keys.filter(k=>k!=='face').forEach(k=>selects[k].addEventListener('change',queuePreview));
}
function draft(){
 const look={};for(const k of keys)look[k]=selects[k].value;
 look.advanced={father:Number(detail.father.value),mother:Number(detail.mother.value),shape:Number(detail.shape.el.value),skin:Number(detail.skin.el.value),features:faceControls.map(c=>Number(c.el.value))};return look;
}
function queuePreview(){
 if(!canPreview||!mp||busy||rev===null||previewFrame!==null)return;
 previewFrame=requestAnimationFrame(()=>{previewFrame=null;if(!busy)mp.trigger('regal:styleUI:preview',JSON.stringify(draft()));});
}
function fill(raw){const s=message(raw);
 if(!s||!Number.isInteger(s.rev)||s.rev<0||!s.look||!s.options)return;
 if(!keys.every(k=>Array.isArray(s.options[k])&&s.options[k].length>0&&s.options[k].length<=12&&s.options[k].every(v=>v&&typeof v.id==='string'&&typeof v.label==='string')&&s.options[k].some(v=>v.id===s.look[k])))return;
 stop();rev=s.rev;box.textContent='';
 keys.forEach((k,i)=>{const row=document.createElement('div'),lab=document.createElement('label'),sel=document.createElement('select');
 row.className='row';lab.textContent=captions[i];lab.htmlFor=k;sel.id=k;for(const opt of s.options[k]){const e=document.createElement('option');e.value=opt.id;e.textContent=opt.label;sel.appendChild(e);}sel.value=s.look[k];selects[k]=sel;
 row.append(lab,sel);box.appendChild(row);});
 buildDetail(s);status('Изменения применятся в игре после сохранения.');save.disabled=false;selects.face.focus();}
function cancel(){if(busy)return;if(mp&&typeof mp.trigger==='function')mp.trigger('regal:styleUI:cancel');}
$('#cancel').addEventListener('click',cancel);document.addEventListener('keydown',e=>{if(e.key==='Escape')cancel();});
$('form').addEventListener('submit',e=>{e.preventDefault();if(!mp||rev===null||busy||save.disabled)return;
 const look=draft();busy=true;save.disabled=true;
 status('Сохраняем образ…');
 timer=setTimeout(()=>{stop();save.disabled=true;status('Ответ не получен. Закройте окно и откройте /style, чтобы проверить образ.');},10000);
 mp.trigger('regal:styleUI:save',rev,JSON.stringify(look));});
if(mp&&mp.events&&typeof mp.events.add==='function'&&typeof mp.trigger==='function'){
 mp.events.add('regal:styleUI:state',fill);
 mp.events.add('regal:styleUI:view',raw=>{const state=message(raw)||{};canPreview=state.preview===true;$('#view').hidden=!state.camera;
 if(!busy)status(canPreview?'Примерка на копии. Сохраните, чтобы применить образ.':'Изменения применятся в игре после сохранения.');});
 mp.events.add('regal:styleUI:error',raw=>{const e=message(raw);stop();save.disabled=rev===null||e?.code==='STALE';status(e?.code==='STALE'?'Образ уже изменён. Закройте окно и повторите /style.':'Не удалось сохранить. Проверьте варианты и повторите.');});
 mp.trigger('regal:styleUI:ready');
}else status('Редактор доступен после выбора персонажа в игре.');
})();
