'use strict';
// Base-game male freemode components only. Verify each combination visually in GTA before enabling.
const faces = {'01':[0,21,.35,.40],'02':[3,24,.55,.50],'03':[7,31,.70,.60]};
const hairs = {'01':0,'02':1,'03':4};
const tones = {'01':0,'02':4,'03':17};
const kits = {'01':[[3,0],[4,0],[6,0],[8,15],[11,0]],'02':[[3,0],[4,1],[6,1],[8,15],[11,0]]};
const labels = {face:['Линия 01','Линия 02','Линия 03'],hair:['Стиль 01','Стиль 02','Стиль 03'],tone:['Тон 01','Тон 02','Тон 03'],kit:['Повседневный','Городской']};
const groups={face:faces,hair:hairs,tone:tones,kit:kits};
const defaults=Object.freeze({face:'01',hair:'01',tone:'01',kit:'01'});
function validate(look) {
  if (!look || typeof look!=='object' || Array.isArray(look) || ![4,5].includes(Object.keys(look).length)) throw Error('INPUT');
  const answer={};
  for (const [k,allowed] of Object.entries(groups)) {
    if (!Object.prototype.hasOwnProperty.call(look,k) || typeof look[k]!=='string' || !Object.prototype.hasOwnProperty.call(allowed,look[k])) throw Error('INPUT');
    answer[k]=look[k];
  }
  if (Object.keys(look).length===5) {
    const a=look.advanced;
    const valid=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
    if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).length!==5||
      !valid(a.father,0,20)||!valid(a.mother,21,41)||!valid(a.shape,0,100)||!valid(a.skin,0,100)||
      !Array.isArray(a.features)||a.features.length!==20||!Array.from(a.features).every(n=>valid(n,-100,100)))throw Error('INPUT');
    answer.advanced={father:a.father,mother:a.mother,shape:a.shape,skin:a.skin,features:a.features.slice()};
  }
  return answer;
}
function choices() {
  const snapshot={};
  for(const [k,options] of Object.entries(groups)) snapshot[k]=Object.keys(options).map((id,i)=>({id,label:labels[k][i]}));
  return snapshot;
}
function apply(p,chosen) {
  const v=validate(chosen),custom=v.advanced;
  const [a,b,shape,skin]=custom ? [custom.father,custom.mother,custom.shape/100,custom.skin/100] : faces[v.face];
  if(custom && typeof p.setFaceFeature!=='function')throw Error('NATIVE');
  if (!['setHeadBlend','setClothes','setHairColor'].every(k=>typeof p[k]==='function')) throw Error('NATIVE');
  p.setHeadBlend(a,b,0,a,b,0,shape,skin,0);
  if(typeof p.setFaceFeature==='function')(custom?custom.features:Array(20).fill(0)).forEach((value,i)=>p.setFaceFeature(i,value/100));
  p.setClothes(2,hairs[v.hair],0,0);
  p.setHairColor(tones[v.tone],tones[v.tone]);
  for(const [slot,n] of kits[v.kit]) p.setClothes(slot,n,0,0);
}
module.exports={choices,defaults,validate,apply,renderCatalog:()=>({faces,hairs,tones,kits})};
