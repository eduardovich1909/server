'use strict';
(function () {
  const panel=document.getElementById('identity'), id=document.getElementById('session-id');
  const label=document.getElementById('character-name');
  const vitals=document.getElementById('hud-vitals');
  const indicators=['health','armour'].map(key=>({
    key,row:document.getElementById(key+'-row'),
    bar:document.getElementById(key+'-bar'),number:document.getElementById(key+'-value')
  }));
  function renderVitals(snapshot) {
    let count=0;
    for (const {key,row,bar,number} of indicators) {
      const n=snapshot[key], available=Number.isInteger(n) && n>=0 && n<=100;
      row.hidden=!available;
      bar.value=available?n:0;
      number.textContent=available?String(n):'';
      if (available) count++;
    }
    vitals.hidden=count===0;
  }
  if (typeof mp==='undefined' || !mp.events) return;
  mp.events.add('regal:hud:draw',raw=>{
    let value;
    try {
      if(typeof raw!=='string' || raw.length>512) throw Error();
      value=JSON.parse(raw);
      if(!value || value.v!==1 || !Number.isSafeInteger(value.sessionId) || value.sessionId<0 ||
        (value.name!==undefined && (typeof value.name!=='string' || !value.name.length || value.name.length>49))) throw Error();
    } catch (_) {panel.hidden=true;id.textContent='';label.textContent='';label.hidden=true;renderVitals({});return;}
    id.textContent=String(value.sessionId);
    label.textContent=value.name || '';
    label.hidden=!value.name;
    renderVitals(value);
    panel.hidden=false;
  });
}());
