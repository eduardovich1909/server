'use strict';
// Render-only, uninstalled component. Neither an event handler nor a writer.
(function(){
 const {brightnessCss}=typeof module==='object'&&module.exports?require('./settings-contract'):window.regalPhoneBrightness;
 const ownedPanels=new WeakSet();
 const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 function parseSettings(raw){
  if(typeof raw!=='string'||raw.length>128)return null;
  try{
   const v=JSON.parse(raw);if(!object(v)||!Number.isSafeInteger(v.seq)||v.seq<1)return null;
   const known=v.kind==='ready'||v.kind==='pending';
   if(!known&&!['unknown','unavailable'].includes(v.kind))return null;
   if(Object.keys(v).sort().join(',')!==(known?'brightness,kind,seq':'kind,seq'))return null;
   if(known&&brightnessCss(v.brightness)===null)return null;
   return v;
  }catch(_){return null;}
 }
 const copy=Object.freeze({
  ready:['Только экран телефона','Для всех персонажей на этом устройстве'],
  pending:['Сохранение…','Не меняйте значение до завершения.'],
  unknown:['Не удалось подтвердить настройку','Текущее значение неизвестно.'],
  unavailable:['Яркость недоступна','Сохранение ещё не подключено.']
 });
 function createSettingsView({accepted,current,document,lease}={}){
  if(accepted!==true||typeof current!=='function'||!object(lease)||typeof document?.getElementById!=='function')return null;
  const $=id=>document.getElementById(id);
  const panel=$('settings-app'),value=$('settings-value'),track=$('settings-track'),fill=$('settings-fill'),ready=$('settings-ready-thumb'),pending=$('settings-pending-thumb'),status=$('settings-status'),detail=$('settings-detail'),back=$('settings-back');
  if([panel,value,track,fill,ready,pending,status,detail,back].some(x=>!x)||ownedPanels.has(panel))return null;
  ownedPanels.add(panel);
  let retired=false,seq=0;
  function valid(){try{return !retired&&current(lease)===true;}catch(_){return false;}}
  function clear(){
   panel.hidden=true;value.textContent='—';track.style.setProperty('--settings-fill','0%');fill.hidden=true;ready.hidden=true;pending.hidden=true;
   track.setAttribute('aria-valuetext','Значение неизвестно');track.removeAttribute?.('aria-valuenow');status.setAttribute('data-status','unavailable');status.textContent='Яркость недоступна';detail.textContent='Сохранение ещё не подключено.';back.disabled=true;
  }
  function retire(){if(retired)return false;retired=true;clear();ownedPanels.delete(panel);return true;}
  clear();if(!valid()){retire();return null;}
  function present(source,raw){
   if(source!==lease||retired)return false;
   if(!valid()){retire();return false;}
   const v=parseSettings(raw);if(!v){retire();return false;}
   if(v.seq<=seq)return false;
   if(v.seq!==seq+1){retire();return false;}
   seq=v.seq;const known='brightness' in v,percent=known?(v.brightness-50)*2:0;
   value.textContent=known?v.brightness+'%':'—';track.style.setProperty('--settings-fill',percent+'%');
   track.setAttribute('data-status',v.kind);track.setAttribute('aria-valuetext',known?v.brightness+'%'+(v.kind==='pending'?', результат ожидается':''):'Значение неизвестно');
   if(known)track.setAttribute('aria-valuenow',String(v.brightness));else track.removeAttribute?.('aria-valuenow');
   fill.hidden=!known;ready.hidden=v.kind!=='ready';pending.hidden=v.kind!=='pending';status.setAttribute('data-status',v.kind);status.textContent=copy[v.kind][0];detail.textContent=copy[v.kind][1];
   back.disabled=true;if(!valid()){retire();return false;}panel.hidden=false;return true;
  }
  function pulse(source){if(source!==lease||retired)return false;if(valid())return true;retire();return false;}
  function close(source){return source===lease&&retire();}
  return Object.freeze({present,pulse,close});
 }
 const api=Object.freeze({parseSettings,createSettingsView});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else window.regalPhoneSettingsView=api;
})();
