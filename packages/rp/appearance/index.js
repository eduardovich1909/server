'use strict';
const {wardrobe}=require('./store');
const {apply,choices,validate,renderCatalog}=require('./catalog');
const ns='regal:style:';
function install(mp,getStore,options={}) {
  const sessions=new Map(),now=options.now||Date.now;
  let init;
  const get=options.getWardrobe || (()=>init || (init=Promise.resolve(getStore()).then(s=>wardrobe(s.connection)).catch(e=>{init=null;throw e;})));
  const current=(p,s)=>sessions.get(p)===s;
  const supported=p=>(p.model>>>0)===(mp.joaat('mp_m_freemode_01')>>>0);
  function emit(p,s,action,data) { if(current(p,s)) p.call(ns+action,[JSON.stringify(data)]); }
  const notify=(p,text)=>{if(typeof p.outputChatBox==='function')p.outputChatBox(text);};
  function applyOutfit(p,s,look) {
    let complete=false;
    try { apply(p,look);complete=true; }
    finally {
      // Some native updates can reset equipment even if a later visual call fails.
      if(current(p,s)) {
        try { options.onApplied?.(p,s.id,complete); } catch (_) { /* Equipment is presentation only. */ }
      }
    }
  }
  async function selected(p,character,owner) {
    if(!character || typeof owner!=='string') return;
    const s={owner,id:character.id,opened:false,busy:true,last:-Infinity}; sessions.set(p,s);
    try {
      const row=await (await get()).read(owner,s.id);
      if(!current(p,s)) return;
      if(row.rev && supported(p)) applyOutfit(p,s,row.look);
    } catch { if(current(p,s)) notify(p,'Regal: образ временно не применён. Для повтора откройте /style.'); }
    finally {s.busy=false;}
  }
  mp.events.addCommand('style',async p=>{
    const s=sessions.get(p);
    if(!s){if(options.onNotSelected)options.onNotSelected(p);return;}
    if(s.busy || now()-s.last<1000) return;
    s.last=now(); s.busy=true;
    try {
      if(!supported(p)){notify(p,'Regal: для этой модели редактор пока недоступен.');return;}
      const row=await (await get()).read(s.owner,s.id);
      if(!current(p,s))return;
      s.opened=true;
      emit(p,s,'open',{...row,options:choices(),render:renderCatalog()});
    } catch {if(current(p,s)) notify(p,'Regal: не удалось открыть редактор. Повторите /style.');}
    finally{s.busy=false;}
  });
  mp.events.add(ns+'cancel',p=>{const s=sessions.get(p);if(s)s.opened=false;});
  mp.events.add(ns+'save',async (p,...args)=>{
    const s=sessions.get(p); if(!s || !s.opened || s.busy || (s.submit!==undefined && now()-s.submit<500))return;
    s.submit=now(); s.busy=true;
    try {
      const [rev,raw]=args;
      if(!supported(p)||args.length!==2||typeof raw!=='string'||raw.length>1024||!Number.isInteger(rev)||rev<0)throw Error('INPUT');
      let look; try{look=validate(JSON.parse(raw));}catch{throw Error('INPUT');}
      const db=await get(); if(!current(p,s)||!s.opened)return;
      const row=await db.save(s.owner,s.id,rev,look);
      if(!current(p,s))return;
      try{if(!supported(p))throw Error();applyOutfit(p,s,row.look);}
      catch {s.opened=false;emit(p,s,'close',{});notify(p,'Regal: образ сохранён, но не применён к модели. Переподключитесь.');return;}
      s.opened=false;emit(p,s,'close',{}); notify(p,'Regal: образ сохранён.');
    } catch(e) {emit(p,s,'error',{code:['STALE','INPUT'].includes(e.message)?e.message:'UNAVAILABLE'});}
    finally{s.busy=false;}
  });
  mp.events.add('playerQuit',p=>sessions.delete(p));
  return {selected};
}
module.exports={install};
