'use strict';
(function () {
  const panel=document.getElementById('identity'), id=document.getElementById('session-id');
  const label=document.getElementById('character-name');
  if (typeof mp==='undefined' || !mp.events) return;
  mp.events.add('regal:hud:draw',raw=>{
    let value;
    try {
      if(typeof raw!=='string' || raw.length>512) throw Error();
      value=JSON.parse(raw);
      if(!value || value.v!==1 || !Number.isSafeInteger(value.sessionId) || value.sessionId<0 ||
        (value.name!==undefined && (typeof value.name!=='string' || !value.name.length || value.name.length>49))) throw Error();
    } catch (_) {panel.hidden=true;id.textContent='';label.textContent='';label.hidden=true;return;}
    id.textContent=String(value.sessionId);
    label.textContent=value.name || '';
    label.hidden=!value.name;
    panel.hidden=false;
  });
}());
