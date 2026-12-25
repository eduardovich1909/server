(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.RegalCustomsView=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const CATEGORIES=Object.freeze([['performance','Характеристики'],['body','Кузов'],['appearance','Внешний вид'],['lightsSound','Свет и звук']].map(Object.freeze));
  const TECH=Object.freeze([['engine','Двигатель'],['turbo','Турбо'],['transmission','КПП'],['suspension','Подвеска'],['brakes','Тормоза']].map(Object.freeze));
  const ENGINE=Object.freeze([['stock','Сток'],['level1','Уровень 1'],['level2','Уровень 2'],['level3','Уровень 3']].map(Object.freeze));
  const key=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v)&&!/\s/.test(v);
  const version=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
  const label=v=>typeof v==='string'&&v.length>0&&v.length<=100&&v.trim()===v&&!/[\x00-\x1f\x7f<>]/.test(v);
  const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=9007199254740991n;
  function normalizeSnapshot(s){
    if(!s||s.code!=='ready'||s.installEnabled!==false||s.previewEnabled!==false||!version(s.catalogVersion)||!s.vehicle||!key(s.vehicle.model)||
      !label(s.vehicle.label)||!money(s.balance)||!Array.isArray(s.categories)||s.categories.length!==4)return null;
    const categories=[],slotKeys=new Set();
    for(const [category,caption] of CATEGORIES){
      const c=s.categories[categories.length];if(!c||c.key!==category||c.label!==caption||!Array.isArray(c.slots)||c.slots.length>32||
        category==='performance'&&c.slots.length!==TECH.length)return null;
      const slots=[];
      for(const a of c.slots){
        if(!a||!key(a.key)||slotKeys.has(a.key)||!label(a.label)||typeof a.available!=='boolean'||!(a.installed===null||key(a.installed))||
          !Array.isArray(a.options)||a.options.length>64||category==='performance'&&(a.key!==TECH[slots.length][0]||a.label!==TECH[slots.length][1])||
          category!=='performance'&&TECH.some(t=>t[0]===a.key)||a.key==='engine'&&a.options.length!==4||
          a.available===false&&a.installed!==null)return null;
        slotKeys.add(a.key);const options=[],seen=new Set();
        for(const o of a.options){
          if(!o||!key(o.key)||seen.has(o.key)||!label(o.label)||typeof o.available!=='boolean'||
            !(o.price===null||money(o.price))||o.affordable!==(o.price===null?null:BigInt(o.price)<=BigInt(s.balance))||
            typeof o.canEstimate!=='boolean'||o.available===false&&o.price!==null||!a.available&&o.available||
            a.key==='engine'&&(o.key!==ENGINE[options.length][0]||o.label!==ENGINE[options.length][1])||
            o.canEstimate!==(o.available&&a.installed!==null&&a.installed!==o.key&&o.price!==null))return null;
          seen.add(o.key);options.push({key:o.key,label:o.label,available:o.available,price:o.price,affordable:o.affordable,canEstimate:o.canEstimate});
        }
        if(a.installed!==null&&!options.some(o=>o.key===a.installed&&o.available))return null;
        if(a.available!==options.some(o=>o.available))return null;
        slots.push({key:a.key,label:a.label,available:a.available,installed:a.installed,options});
      }
      categories.push({key:category,label:caption,slots});
    }
    if(slotKeys.size>37)return null;
    return {code:'ready',catalogVersion:s.catalogVersion,vehicle:{model:s.vehicle.model,label:s.vehicle.label},balance:s.balance,installEnabled:false,previewEnabled:false,categories};
  }
  function findSlot(s,k){return s&&s.categories.flatMap(c=>c.slots).find(i=>i.key===k)||null;}
  function selection(s,k,o){const slot=findSlot(s,k),option=slot?.options.find(x=>x.key===o);return slot?.available&&option?.available?option:null;}
  function normalizeQuote(s,q){
    if(!s||!q||q.code!=='quoted'||q.catalogVersion!==s.catalogVersion||q.installEnabled!==false||q.previewEnabled!==false||
      !key(q.slot)||!key(q.option)||!money(q.price)||!Number.isInteger(q.remainingMs)||q.remainingMs<=0||q.remainingMs>30000)return null;
    const slot=findSlot(s,q.slot),o=selection(s,q.slot,q.option);
    if(!o?.canEstimate||q.price!==o.price||q.installed!==slot.installed)return null;
    return {code:'quoted',catalogVersion:q.catalogVersion,slot:q.slot,option:q.option,price:q.price,installed:q.installed,installEnabled:false,previewEnabled:false,remainingMs:q.remainingMs};
  }
  return Object.freeze({CATEGORIES,TECH,ENGINE,normalizeSnapshot,normalizeQuote,findSlot,selection});
});
