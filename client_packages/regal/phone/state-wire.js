'use strict';
// One exact state-wire parser for the local native owner and the CEF receiver.
// Dispatch acceptance is validation only, not proof of presentation.
(function(){
 const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
 const validSeq=v=>Number.isSafeInteger(v)&&v>0;
 const validVehicle=v=>v&&Object.keys(v).sort().join(',')==='label,model,registryState'&&typeof v.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v.model)&&!/\s/.test(v.model)&&typeof v.label==='string'&&v.label.length>0&&v.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(v.registryState);
 const contactKinds=Object.freeze(['contacts','contactsLoading','contactsError','contactConfirm','contactPending','contactRecovery','contactUnavailable','contactNoTarget']);
 const messageKinds=Object.freeze(['threads','dialogue','compose','dialoguePending','dialogueUnknown','messagesError','messagesLoading']);
 const validName=v=>typeof v==='string'&&v.length>0&&v.length<=96;
 const validMsg=m=>m&&typeof m.text==='string'&&m.text.length>0&&m.text.length<=2048&&typeof m.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.timestamp)&&['incoming','outgoing'].includes(m.direction);
 const exact=(v,k)=>Object.keys(v).sort().join(',')===k;
function validDraft(v){
  if(typeof v!=='string'||v.length<1||v.length>2048||!v.trim()||/[\x00-\x09\x0b-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(v))return false;
  try{if(v!==v.normalize('NFC'))return false;let bytes=0;for(const c of v){const n=c.codePointAt(0);bytes+=n<=0x7f?1:n<=0x7ff?2:n<=0xffff?3:4;if(bytes>2048)return false;}return true;}catch(_){return false;}
}
 function parse(raw){if(typeof raw!=='string'||raw.length>160000)return null;try{const s=JSON.parse(raw);if(!s||!validSeq(s.seq)||!['lock','home','weather','calendar','loading','list','detail','error','routePending','routeUnknown',...messageKinds,...contactKinds].includes(s.kind))return null;
   if(s.kind==='list'){if(Object.keys(s).sort().join(',')!=='hasMore,kind,remainingMs,seq,vehicles'||!Array.isArray(s.vehicles)||s.vehicles.length>25||!s.vehicles.every(validVehicle)||typeof s.hasMore!=='boolean')return null;}
   else if(s.kind==='detail'||['routePending','routeUnknown'].includes(s.kind)){if(Object.keys(s).sort().join(',')!=='kind,remainingMs,seq,vehicle'||!(validVehicle(s.vehicle)||s.kind!=='detail'&&s.vehicle===null))return null;}
   else if(s.kind==='home'){if(!exact(s,['kind','seq',...(s.messagesEnabled===true?['messagesEnabled']:[]),...(s.contactsEnabled===true?['contactsEnabled']:[]),...(s.weatherEnabled===true?['weatherEnabled']:[]),...(s.calendarEnabled===true?['calendarEnabled']:[]),...(s.settingsEnabled===true?['settingsEnabled']:[])].sort().join(',')))return null;}
   else if(['contacts','contactConfirm','contactRecovery'].includes(s.kind)){if(!Array.isArray(s.contacts)||s.contacts.length>100||!s.contacts.every(validName))return null;
     if(s.kind==='contacts'&&!exact(s,'contacts,kind,remainingMs,seq'))return null;
     if(s.kind==='contactConfirm'&&(!exact(s,'contacts,kind,nickname,operation,remainingMs,seq')||!validName(s.nickname)||!['add','remove'].includes(s.operation)))return null;
     if(s.kind==='contactRecovery'&&(!exact(s,'contacts,kind,reason,remainingMs,seq')||!['unknown','stale'].includes(s.reason)))return null;
   }
   else if(s.kind==='threads'){if(!exact(s,['hasOlder','kind','remainingMs','seq','threads',...(s.composeEnabled===true?['composeEnabled']:[])].sort().join(','))||!Array.isArray(s.threads)||s.threads.length>25||!s.threads.every(m=>validMsg(m)&&validName(m.nickname)&&exact(m,'direction,nickname,text,timestamp,unread')&&[true,false,null].includes(m.unread))||typeof s.hasOlder!=='boolean')return null;}
   else if(['dialogue','dialogueUnknown','dialoguePending'].includes(s.kind)){
     if(!validName(s.nickname)||!Array.isArray(s.messages)||s.messages.length>25||!s.messages.every(m=>validMsg(m)&&exact(m,'direction,text,timestamp')))return null;
     if(s.kind==='dialogue'){if(typeof s.hasOlder!=='boolean'||!exact(s,['hasOlder','kind','messages','nickname','remainingMs','seq',...(s.sendEnabled===true?['sendEnabled']:[]),...(s.refreshEnabled===true?['refreshEnabled']:[]),...(s.sendRejected===true?['sendRejected']:[])].sort().join(','))||s.sendRejected===true&&(s.sendEnabled===true||s.refreshEnabled!==true))return null;}
     else if(!validDraft(s.draft)||!exact(s,['draft','kind','messages','nickname','remainingMs','seq',...(s.kind==='dialoguePending'&&s.checking===true?['checking']:[])].sort().join(',')))return null;
   }
   else if(s.kind==='compose'){if(!exact(s,'kind,nickname,remainingMs,sendEnabled,seq')||typeof s.sendEnabled!=='boolean'||(s.nickname===null?s.sendEnabled:!validName(s.nickname)||!s.sendEnabled))return null;}
   else if(Object.keys(s).sort().join(',')!=='kind,seq')return null;
   if(['list','detail','routePending','routeUnknown','threads','dialogue','compose','dialogueUnknown','dialoguePending','contacts','contactConfirm','contactRecovery'].includes(s.kind)&&(!Number.isInteger(s.remainingMs)||s.remainingMs<1||s.remainingMs>8000))return null;
   return s;
 }catch(_){return null;}}
 const weatherKinds=Object.freeze(['clear','cloudy','overcast','rain','clearing','storm','haze','fog','snow','blizzard','changing']);
 function daysInMonth(year,month){
  if(!Number.isInteger(year)||year<1||year>9999||!Number.isInteger(month)||month<1||month>12)return 0;
  const leap=year%4===0&&(year%100!==0||year%400===0);
  return [31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1];
 }
 function validWorldDate(v){
  if(typeof v!=='string'||v.length!==10||!/^(0[1-9]|[12][0-9]|3[01])\.(0[1-9]|1[0-2])\.[0-9]{4}$/.test(v))return false;
  return Number(v.slice(0,2))<=daysInMonth(Number(v.slice(6)),Number(v.slice(3,5)));
 }
 function parseWorld(raw){
  if(typeof raw!=='string'||raw.length>128)return null;
  try{const s=JSON.parse(raw);if(!s||typeof s!=='object'||Array.isArray(s)||Object.keys(s).some(k=>!['clock','date','weather'].includes(k)))return null;
   if('clock' in s&&(typeof s.clock!=='string'||!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(s.clock)||s.clock.length!==5))return null;
   if('date' in s&&!validWorldDate(s.date))return null;
   if('weather' in s&&!weatherKinds.includes(s.weather))return null;return s;
  }catch(_){return null;}
 }
 const api=Object.freeze({parse,parseWorld,validWorldDate,daysInMonth,token,validDraft,contactKinds,messageKinds});
 if(typeof module==='object'&&module.exports)module.exports=api;
 else window.regalPhoneStateWire=api;
})();
