'use strict';
// Selected local cosmetic projection only. Never sends remote requests, alters
// inventory, grants items, changes model or controls another player's outfit.
const {isLocalPlayerAlive}=require('./phone/native-client');
const {createBackpackProp}=require('./backpack-prop-client');
const COMPONENT=5, BAG=Object.freeze([53,9,0]), WAIT=2000, STEP=200, MAX_WRITES=3;
const epoch=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const hash=v=>Number.isInteger(v)&&v>=-2147483648&&v<=4294967295?v>>>0:null;
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===3&&a.every((v,i)=>v===b[i]);
function parse(raw,max){try{return typeof raw==='string'&&raw.length<=max?JSON.parse(raw):null;}catch(_){return null;}}
module.exports=function install(mp,now=Date.now){
 let selection=null,sequence=0,job=null,owned=null,lastTime=-Infinity;
 const proofs=new WeakMap(), seen=new Set(), allowedShow=['server-empty','server-matching','server-unknown','server-candidate-partial','prop-equipped'],allowedHide=['stowed','model-mismatch','server-foreign'];
 let logStart=null;
 function report(code){
  try{const t=now();if(!Number.isSafeInteger(t)||t<0||typeof mp.console?.logInfo!=='function')return;
   if(logStart===null||t-logStart>=60000){logStart=t;seen.clear();}
   if(t<logStart||seen.has(code)||seen.size>=24)return;
   seen.add(code);mp.console.logInfo('[Regal backpack sync] '+code,false,false);
  }catch(_){}
 }
 function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<lastTime||t>Number.MAX_SAFE_INTEGER-WAIT)return null;lastTime=t;return t;}catch(_){return null;}}
 function actor(){
  try{
   const p=mp.players.local,m=hash(p.model),expected=hash(mp.game.joaat('mp_m_freemode_01'));
   if(!p||m===null||m!==expected||!Number.isSafeInteger(p.handle)||p.handle<=0||!isLocalPlayerAlive(p))return null;
   return {p,handle:p.handle,model:m};
  }catch(_){return null;}
 }
 const exact=(a,b)=>!!a&&!!b&&a.p===b.p&&a.handle===b.handle&&a.model===b.model;
 function tuple(a){
  try{
   const p=a.p,v=[p.getDrawableVariation(COMPONENT),p.getTextureVariation(COMPONENT),p.getPaletteVariation(COMPONENT)];
   return v.every((x,i)=>Number.isInteger(x)&&x>=0&&x<=[65535,255,3][i])?v:null;
  }catch(_){return null;}
 }
 function valid(a,v){
  try{
   const p=a.p,d=p.getNumberOfDrawableVariations(COMPONENT),n=p.getNumberOfTextureVariations(COMPONENT,v[0]);
   return Number.isInteger(d)&&d>v[0]&&Number.isInteger(n)&&n>v[1]&&p.isComponentVariationValid(COMPONENT,v[0],v[1])===true;
  }catch(_){return false;}
 }
 // A failed setter does not prove a restore. Retain the exact old
 // ownership only while the same ped still carries this precise tuple.
 function setVariation(a,v){
  if(typeof a.p.setComponentVariation==='function'){report('setter-entity');a.p.setComponentVariation(COMPONENT,...v);return true;}
  if(typeof mp.game?.ped?.setComponentVariation==='function'&&exact(a,actor())){
   report('setter-ped');mp.game.ped.setComponentVariation(a.handle,COMPONENT,...v);return true;
  }
  report('setter-unavailable');return false;
 }
 function restoreOnce(o,stillCurrent=()=>true){
  const a=actor();if(!a)return 'retry';
  if(!exact(a,o.actor))return 'retire';
  const before=tuple(a);
  if(!before||!exact(a,actor()))return 'retry';
  if(!same(before,BAG))return 'retire';
  if(!valid(a,o.base)||!exact(a,actor())||!stillCurrent())return 'retry';
  try{if(!setVariation(a,o.base))return 'retry';}catch(_){report('restore-exception');return 'retry';}
  const after=tuple(a);
  if(!exact(a,actor()))return 'retire';
  if(after&&!same(after,BAG)){if(same(after,o.base))report('restored');return 'retire';}
  report('restore-mismatch');return 'retry';
 }
 const prop=createBackpackProp(mp,{actor,now,report});
 function reset(){const o=owned;job=null;selection=null;sequence=0;owned=null;prop.authorize(false);if(o)restoreOnce(o);}
 function progress(){
  const j=job;if(!j||j.epoch!==selection)return;
  const t=time();if(t===null||t>=j.until){if(!j.confirmed)report('deadline');job=null;return;}
  if(t<j.next)return;j.next=t+STEP;
  if(!j.show){
   if(!owned||j.writes>=MAX_WRITES){job=null;return;}
   j.writes++;
   if(restoreOnce(owned,()=>job===j&&selection===j.epoch)==='retire'){owned=null;job=null;}
   return;
  }
  const a=actor();if(!a){report('actor-unready');return;}
  if(j.actor&&!exact(j.actor,a)){report('actor-changed');job=null;owned=null;return;}
  j.actor=a;
  if(owned&&!exact(owned.actor,a))owned=null;
  const before=tuple(a);
  if(!before||!exact(a,actor())){report('slot-unavailable');return;}
  if(same(before,BAG)){report('matching');j.confirmed=true;return;} // Server or another owner may have set it.
  if(before[0]!==0){report('local-foreign');job=null;owned=null;return;}
  if(j.confirmed)report('native-reset');j.confirmed=false;owned=null;
  if(!valid(a,BAG)||!exact(a,actor())||job!==j||selection!==j.epoch){report('candidate-unavailable');return;}
  if(j.writes>=MAX_WRITES){job=null;return;}
  j.writes++;
  try{if(!setVariation(a,BAG)){job=null;return;}}
  catch(_){report('apply-exception');return;}
  if(exact(a,actor())&&same(tuple(a),BAG)&&exact(a,actor())&&job===j&&selection===j.epoch){owned={actor:a,base:before};report('applied');j.confirmed=true;}else report('apply-mismatch');
 }
 mp.events.add('regal:characters:state',raw=>{
  const s=parse(raw,8192);if(s?.status!=='selected')return;
  const next=epoch(s.backpackVisualEpoch)?s.backpackVisualEpoch:null;
  if(next!==selection){reset();selection=next;}
  report(next?'capability-selected':'capability-absent');
 });
 function receive(s,source){
  if(!selection){report('intent-before-selection');return false;}
  const keys=s&&Object.keys(s).sort().join(',');
  const legacy=source==='push'&&keys==='epoch,sequence,show';
  const reason=legacy?'legacy':s?.reason;
  if(!s||!(keys==='epoch,reason,sequence,show'||legacy)||s.epoch!==selection||
    !Number.isSafeInteger(s.sequence)||s.sequence<1||typeof s.show!=='boolean'||
    !legacy&&!(s.show?allowedShow:allowedHide).includes(reason)){
   report('intent-rejected');return false;
  }
  if(s.sequence<=sequence){if(source==='snapshot')report('snapshot-duplicate');return false;}
  report(source+'-'+reason);
  sequence=s.sequence;job=null;
  if(reason==='prop-equipped'){if(owned){const old=owned;owned=null;restoreOnce(old);}prop.authorize(true);return true;}
  prop.authorize(false);
  if(!s.show&&!owned)return true;
  const t=time();if(t===null)return false;
  job={epoch:selection,show:s.show,actor:null,until:t+WAIT,next:t,writes:0};progress();return true;
 }
 function capture(){const a=actor();if(!a||!selection)return null;const p=Object.freeze({});proofs.set(p,{actor:a,epoch:selection});return p;}
 function receiveSnapshot(proof,frame){
  const p=proofs.get(proof);if(!p){report('snapshot-unmatched');return false;}
  proofs.delete(proof);
  if(p.epoch!==selection||!exact(p.actor,actor())){report('snapshot-unmatched');return false;}
  return receive(frame,'snapshot');
 }
 mp.events.add('regal:backpackVisual:state',(...args)=>{if(args.length===1)receive(parse(args[0],256),'push');});
 mp.events.add('render',()=>{progress();prop.pulse();});
 for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
 // A native respawn retains the authenticated selection but not the old body.
 mp.events.add('playerDeath',()=>{job=null;owned=null;prop.authorize(false);});
 return Object.freeze({capture,receiveSnapshot});
};
