'use strict';
const {wardrobe}=require('./store');
const {apply}=require('./catalog');
// Existing characters retain their saved look. Appearance editing and saving
// are exclusively part of the authenticated character-creation draft flow.
function install(mp,getStore,options={}) {
  const sessions=new WeakMap();let init;
  const get=options.getWardrobe || (()=>init || (init=Promise.resolve(getStore()).then(s=>wardrobe(s.connection)).catch(e=>{init=null;throw e;})));
  const current=(p,s)=>sessions.get(p)===s;
  const supported=p=>(p.model>>>0)===(mp.joaat('mp_m_freemode_01')>>>0);
  async function selected(p,character,owner) {
    if(!character || typeof owner!=='string')return;
    const s={owner,id:character.id};sessions.set(p,s);
    try{
      const row=await (await get()).read(owner,s.id);
      if(!current(p,s)||!row.rev||!supported(p))return;
      let complete=false;
      try{apply(p,row.look);complete=true;}
      finally{if(current(p,s))try{options.onApplied?.(p,s.id,complete);}catch(_){}}
    }catch(_){if(current(p,s))try{options.onUnavailable?.(p);}catch(_){}}
  }
  mp.events.add('playerQuit',p=>sessions.delete(p));
  return {selected};
}
module.exports={install};
