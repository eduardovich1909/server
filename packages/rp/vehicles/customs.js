'use strict';
// Closed LS Customs A2 read/estimate foundation. No native setters, debit,
// installation, preview, public event, migration or actual operator defaults.
const {createHash,randomBytes}=require('crypto');
const {normalizeStationLocations,createStationObserver,sameStationDriver}=require('./station-context');
const {readOwned}=require('./ownership');
const {readCash}=require('../economy/cash');
const TTL=30000,READ_TTL=8000,MAX_PENDING=4;
const CATEGORIES=Object.freeze(['performance','body','appearance','lightsSound']);
const TECH=Object.freeze(['engine','turbo','transmission','suspension','brakes']);
const ENGINE=Object.freeze(['stock','level1','level2','level3']);
const CATEGORY_LABELS=Object.freeze({performance:'Характеристики',body:'Кузов',appearance:'Внешний вид',lightsSound:'Свет и звук'});
const TECH_LABELS=Object.freeze({engine:'Двигатель',turbo:'Турбо',transmission:'КПП',suspension:'Подвеска',brakes:'Тормоза'});
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const key=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v)&&!/\s/.test(v);
const modelKey=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v)&&!/\s/.test(v);
const version=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(v)&&!/\s/.test(v);
const label=v=>typeof v==='string'&&v.length>0&&v.length<=100&&v.trim()===v&&!/[\x00-\x1f\x7f<>]/.test(v);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=9007199254740991n;
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const nativeValue=(kind,v)=>kind==='toggle'?typeof v==='boolean':Number.isInteger(v)&&v>=-1&&v<=65535;
function normalized(raw){
  if(!exact(raw,['version','locations','models'])||!version(raw.version)||!Array.isArray(raw.locations)||
    raw.locations.some(s=>!exact(s,['id','point','radius'])||!exact(s.point,['x','y','z','dimension']))||!Array.isArray(raw.models)||raw.models.length<1||raw.models.length>512)return null;
  const locations=normalizeStationLocations(raw.locations);if(!locations)return null;
  const models=[],modelKeys=new Set();
  for(const m of raw.models){
    if(!exact(m,['model','slots'])||!modelKey(m.model)||modelKeys.has(m.model)||!Array.isArray(m.slots)||m.slots.length>32)return null;
    const slots=[],slotKeys=new Set(),nativeSlots=new Set();modelKeys.add(m.model);
    for(const s of m.slots){
      if(!exact(s,['key','category','label','nativeSlot','kind','options'])||!key(s.key)||slotKeys.has(s.key)||!CATEGORIES.includes(s.category)||
        (s.category==='performance')!==TECH.includes(s.key)||!label(s.label)||!Number.isInteger(s.nativeSlot)||s.nativeSlot<0||s.nativeSlot>65535||
        nativeSlots.has(s.nativeSlot)||!['index','toggle'].includes(s.kind)||s.key==='engine'&&s.kind!=='index'||!Array.isArray(s.options)||s.options.length<1||s.options.length>64)return null;
      slotKeys.add(s.key);nativeSlots.add(s.nativeSlot);const options=[],optionKeys=new Set(),nativeValues=new Set();
      for(const o of s.options){
        if(!exact(o,['key','label','nativeValue','price'])||!key(o.key)||optionKeys.has(o.key)||s.key==='engine'&&!ENGINE.includes(o.key)||
          !label(o.label)||!nativeValue(s.kind,o.nativeValue)||nativeValues.has(o.nativeValue)||(o.price!==null&&!money(o.price)))return null;
        optionKeys.add(o.key);nativeValues.add(o.nativeValue);options.push(Object.freeze({key:o.key,label:o.label,nativeValue:o.nativeValue,price:o.price}));
      }
      slots.push(Object.freeze({key:s.key,category:s.category,label:s.label,nativeSlot:s.nativeSlot,kind:s.kind,options:Object.freeze(options)}));
    }
    models.push(Object.freeze({model:m.model,slots:Object.freeze(slots)}));
  }
  return Object.freeze({version:raw.version,locations,models:Object.freeze(models)});
}
const digestOf=c=>createHash('sha256').update(JSON.stringify(c),'utf8').digest('hex');
function customsDigest(raw){try{const c=normalized(raw);return c?digestOf(c):null;}catch(_e){return null;}}
function createCustomsCatalog(raw,approved){
  try{
    const c=normalized(raw);
    if(!c||!exact(approved,['version','digest','registeredModels'])||approved.version!==c.version||approved.digest!==digestOf(c)||
      !Array.isArray(approved.registeredModels)||approved.registeredModels.length<1||approved.registeredModels.length>2048||
      new Set(approved.registeredModels).size!==approved.registeredModels.length||[...approved.registeredModels].some(k=>!modelKey(k)))return null;
    const registered=new Set(approved.registeredModels);if(c.models.some(m=>!registered.has(m.model)))return null;
    const map=new Map(c.models.map(m=>[m.model,m]));
    return Object.freeze({version:c.version,digest:approved.digest,locations:c.locations,read:m=>map.get(m)||null});
  }catch(_e){return null;}
}
const engineLabel=k=>k==='stock'?'Сток':'Уровень '+k.slice(-1);
function project(model,installed,balance){
  const slots=model?.slots||[],map=new Map(slots.map(s=>[s.key,s]));
  function slot(key,category){
    const s=map.get(key),selected=installed?.values.get(key)??null;
    const options=key==='engine'?ENGINE.map(k=>s?.options.find(o=>o.key===k)||{key:k,label:engineLabel(k),price:null}):s?.options||[];
    return {key,label:TECH.includes(key)?TECH_LABELS[key]:s?.label??null,available:!!s,installed:selected,options:options.map(o=>({key:o.key,label:key==='engine'?engineLabel(o.key):o.label,
      available:!!s&&s.options.includes(o),price:o.price??null,affordable:o.price===null?null:BigInt(o.price)<=BigInt(balance),canEstimate:!!s&&s.options.includes(o)&&selected!==null&&selected!==o.key&&o.price!==null}))};
  }
  return CATEGORIES.map(category=>({key:category,label:CATEGORY_LABELS[category],slots:(category==='performance'?TECH:slots.filter(s=>s.category===category).map(s=>s.key)).map(k=>slot(k,category))}));
}
function createCustomsSession({catalog:raw,approved,nativeReadAccepted,garage,getIdentity,canTune,readInstalled,db,now=clock}={}){
  const catalog=createCustomsCatalog(raw,approved);
  if(!catalog||nativeReadAccepted!==true||!garage||typeof garage.observeDriver!=='function'||typeof getIdentity!=='function'||
    typeof canTune!=='function'||typeof readInstalled!=='function'||!db||typeof db.query!=='function'||typeof now!=='function')throw new TypeError('Missing accepted customs read contract');
  function driver(p){
    try{const selected=getIdentity(p),d=garage.observeDriver(p);
      return selected&&d&&d.identity===selected&&canTune(p,d)===true&&getIdentity(p)===selected?d:null;
    }catch(_e){return null;}
  }
  const observe=createStationObserver(catalog.locations,driver),sessions=new WeakMap(),pending=new WeakSet(),actors=new Set();
  const actor=s=>JSON.stringify([s.owner,s.characterId]);
  function time(){try{const t=now();return Number.isSafeInteger(t)&&t>=0&&t<=Number.MAX_SAFE_INTEGER-TTL?t:null;}catch(_e){return null;}}
  function current(p,s){
    const t=time();if(sessions.get(p)!==s||t===null||t<s.last||t>=s.deadline||t>=s.readDeadline||!sameStationDriver(observe(p),s)){
      if(sessions.get(p)===s)sessions.delete(p);return false;
    }s.last=t;return true;
  }
  function installed(p,s,m){
    if(!m||!current(p,s))return null;
    try{
      // The host must independently supply an authoritative, immutable revision
      // that changes for every installed-state change (including ABA).
      const obs=readInstalled(p,{identity:s.identity,generation:s.generation,vehicleId:s.vehicleId},m.model,m.slots);
      if(!current(p,s)||!exact(obs,['revision','values'])||!version(obs.revision)||!Array.isArray(obs.values)||obs.values.length>m.slots.length)return null;
      const values=new Map(),seen=new Set();
      for(const row of obs.values){
        if(!exact(row,['slot','nativeValue'])||seen.has(row.slot))return null;
        const slot=m.slots.find(x=>x.key===row.slot);if(!slot||!nativeValue(slot.kind,row.nativeValue))return null;
        seen.add(row.slot);const option=slot.options.find(o=>o.nativeValue===row.nativeValue);
        if(option)values.set(slot.key,option.key); // Unsupported observed values remain unknown, not stock.
      }
      return {revision:obs.revision,values};
    }catch(_e){return null;}
  }
  function sameInstalled(a,b){
    return a===null&&b===null||!!a&&!!b&&a.revision===b.revision&&a.values.size===b.values.size&&[...a.values].every(([k,v])=>b.values.get(k)===v);
  }
  async function terms(p,s){
    const owned=await readOwned(db,s.owner,s.characterId,s.vehicleId);
    if(!current(p,s)||!owned||owned.id!==s.vehicleId)return {code:'denied'};
    const m=catalog.read(owned.model),before=installed(p,s,m);
    if(!current(p,s))return {code:'denied'};
    const balance=await readCash(db,s.owner,s.characterId);
    if(!current(p,s)||!money(balance))return {code:'denied'};
    const after=installed(p,s,m);
    if(!current(p,s))return {code:'denied'};
    if(!sameInstalled(before,after))return {code:'stale'};
    return {code:'ready',owned,m,installed:after,balance};
  }
  function dto(d){return {code:'ready',catalogVersion:catalog.version,vehicle:{model:d.owned.model,label:d.owned.label},balance:d.balance,
    categories:project(d.m,d.installed,d.balance),installEnabled:false,previewEnabled:false};}
  function busy(p,k){return pending.has(p)||actors.has(k)||actors.size>=MAX_PENDING;}
  function begin(p,k){pending.add(p);actors.add(k);}
  function finish(p,k){pending.delete(p);actors.delete(k);}
  function resolve(p,id){const s=p&&typeof p==='object'&&sessions.get(p);return s&&token(id)&&s.id===id?s:null;}
  async function execute(p,s,fn){
    const k=actor(s);if(busy(p,k))return {code:'busy'};
    const t=time();if(t===null||t<s.last||t>=s.deadline){if(sessions.get(p)===s)sessions.delete(p);return {code:'denied'};}
    s.readDeadline=Math.min(s.deadline,t+READ_TTL);if(!current(p,s))return {code:'denied'};
    begin(p,k);try{const d=await terms(p,s);if(!current(p,s))return {code:'denied'};return fn(d);}
    catch(_e){return {code:'unavailable'};}finally{finish(p,k);}
  }
  async function open(p,...extra){
    if(extra.length||!p||typeof p!=='object')return {code:'invalid'};
    const d=observe(p),t=time();if(!d||t===null)return {code:'denied'};
    const k=actor(d);if(busy(p,k))return {code:'busy'};
    const s={...d,id:randomBytes(16).toString('hex'),deadline:t+TTL,last:t,readDeadline:t+READ_TTL,quote:null};
    sessions.set(p,s);
    const result=await execute(p,s,r=>r.code==='ready'?{code:'opened',sessionId:s.id,snapshot:dto(r)}:r);
    if(result.code==='opened'&&!current(p,s))return {code:'denied'};
    if(result.code!=='opened'&&sessions.get(p)===s)sessions.delete(p);return result;
  }
  async function refresh(p,id,...extra){
    if(extra.length)return {code:'invalid'};const s=resolve(p,id);if(!s)return {code:'denied'};
    if(busy(p,actor(s)))return {code:'busy'};s.quote=null;
    const r=await execute(p,s,d=>d.code==='ready'?dto(d):d);
    return r.code==='ready'&&!current(p,s)?{code:'denied'}:r;
  }
  function quoteTerms(d,slotKey,optionKey){
    if(d.code!=='ready')return d;
    const slot=d.m?.slots.find(x=>x.key===slotKey),option=slot?.options.find(x=>x.key===optionKey);
    if(!option)return {code:'ineligible'};
    const selected=d.installed?.values.get(slotKey);
    if(selected===undefined)return {code:'unknownInstalled'};
    if(selected===optionKey)return {code:'alreadyInstalled'};
    if(option.price===null)return {code:'unknownPrice'};
    if(BigInt(option.price)>BigInt(d.balance))return {code:'insufficient'};
    return {code:'quoted',model:d.owned.model,slot:slotKey,option:optionKey,price:option.price,installed:selected,revision:d.installed.revision,balance:d.balance};
  }
  function quoteDto(q){return {code:'quoted',quoteId:q.id,catalogVersion:catalog.version,slot:q.slot,option:q.option,price:q.price,
    installed:q.installed,expiresAt:q.deadline,installEnabled:false,previewEnabled:false};}
  async function quote(p,id,slot,option,...extra){
    if(extra.length||!key(slot)||!key(option))return {code:'invalid'};
    const s=resolve(p,id);if(!s)return {code:'denied'};
    if(busy(p,actor(s)))return {code:'busy'};s.quote=null;
    const r=await execute(p,s,d=>{const q=quoteTerms(d,slot,option);
      if(q.code!=='quoted')return q;
      s.quote={...q,id:randomBytes(16).toString('hex'),deadline:s.deadline};return quoteDto(s.quote);
    });
    return r.code==='quoted'&&(!current(p,s)||s.quote?.id!==r.quoteId)?{code:'denied'}:r;
  }
  async function validate(p,id,quoteId,...extra){
    if(extra.length||!token(quoteId))return {code:'invalid'};
    const s=resolve(p,id),q=s?.quote;if(!q||q.id!==quoteId)return {code:'denied'};
    const r=await execute(p,s,d=>{
      const next=quoteTerms(d,q.slot,q.option);
      if(next.code!=='quoted'||['model','slot','option','price','installed','revision','balance'].some(k=>next[k]!==q[k]))return {code:'stale'};
      return quoteDto(q);
    });
    if(r.code==='quoted'&&(!current(p,s)||s.quote!==q))return {code:'denied'};
    if(!['quoted','busy'].includes(r.code)&&s.quote===q)s.quote=null;return r;
  }
  function close(p,id,...extra){if(extra.length||!resolve(p,id))return false;sessions.delete(p);return true;}
  function invalidate(p){sessions.delete(p);}
  return Object.freeze({open,refresh,quote,validate,close,invalidate});
}
module.exports={CATEGORIES,TECH,ENGINE,customsDigest,createCustomsCatalog,createCustomsSession};
