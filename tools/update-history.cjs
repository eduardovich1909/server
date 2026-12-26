'use strict';
// Public project-only read model. No GitHub requests, launcher writes, or
// inference of installation/native acceptance from source-control status.
const fs=require('fs'),path=require('path');
const file=path.join(__dirname,'../docs/update-history.json');
const fail=()=>{throw new TypeError('Недействительная история обновлений');};
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const sha=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const utc=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().replace('.000Z','Z')===v;
const count=v=>Number.isSafeInteger(v)&&v>=0;
// Defense in depth for public editorial text, not a substitute for review:
// arbitrary private/log/customer text must never be put into this feed.
function publicText(v,max){
  return typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&/[А-Яа-яЁё]/.test(v)&&
    !/[\u0000-\u001f\u007f@\\]/.test(v)&&
    !/(?:https?|ftp|file|postgres(?:ql)?):|\b(?:\d{1,3}\.){3}\d{1,3}\b|::[a-f0-9]|\/[a-z0-9_.-]+\/[a-z0-9_.-]+|\b(?:token|secret|password|api[_ -]?key)\s*[:=]|(?:пароль|секрет|ключ доступа)\s*[:=]/i.test(v);
}
const ciStatuses=['passed','failed','pending','unknown'];
const runId=v=>v===null||typeof v==='string'&&/^[1-9][0-9]{0,19}$/.test(v);
function ci(c,expectedSha){
  if(!shape(c,['sha','status','tests','browser','runs'])||c.sha!==expectedSha||!ciStatuses.includes(c.status)||!ciStatuses.includes(c.browser)||
    !shape(c.runs,['standard','browser'])||!Object.values(c.runs).every(runId))fail();
  if(c.tests!==null&&(!shape(c.tests,['passed','skipped','failed'])||!Object.values(c.tests).every(count)))fail();
  if(c.status==='passed'&&(c.tests&&(c.tests.passed<1||c.tests.failed!==0)||['failed','pending'].includes(c.browser)))fail();
  if(['pending','unknown'].includes(c.status)&&c.tests!==null)fail();
}
function evidence(e,expectedSha,mergedAt,kind){
  return shape(e,['sha','observedAt','kind'])&&e.sha===expectedSha&&utc(e.observedAt)&&e.observedAt>=mergedAt&&e.kind===kind;
}
const validPrefix=(prefix,expected)=>typeof prefix==='string'&&prefix.length>=8&&prefix.length<40&&
 /^[a-f0-9]+$/.test(prefix)&&!/[\r\n]/.test(prefix)&&expected.startsWith(prefix);
function prefixInstallation(e,expected,mergedAt){
 return shape(e,['prefix','observedAt','kind'])&&validPrefix(e.prefix,expected)&&utc(e.observedAt)&&
  e.observedAt>=mergedAt&&e.kind==='version-prefix-readback';
}
function prefixNative(e,i,expected,mergedAt){
 return shape(e,['prefix','observedAt','kind','installationObservedAt','summary'])&&e.kind==='native-gta-prefix'&&
  validPrefix(e.prefix,expected)&&utc(e.observedAt)&&utc(e.installationObservedAt)&&
  e.installationObservedAt>=mergedAt&&e.observedAt>=e.installationObservedAt&&publicText(e.summary,340)&&
  (i.status==='prefix-verified'?e.prefix===i.evidence.prefix&&e.installationObservedAt===i.evidence.observedAt:
   i.status==='verified'&&i.evidence.observedAt>=e.installationObservedAt);
}
function validateHistory(h){
  if(!shape(h,['schema','project','locale','releases'])||h.schema!==1||h.project!=='REGAL RP'||h.locale!=='ru-RU'||!Array.isArray(h.releases))fail();
  const shas=new Set();
  let prior=null;
  for(const r of h.releases){
    if(!shape(r,['pr','mainSha','prSha','mergedAt','title','changes','development','installation','gta'])||
      !Number.isSafeInteger(r.pr)||r.pr<1||!sha(r.mainSha)||!sha(r.prSha)||r.mainSha===r.prSha||
      shas.has(r.mainSha)||shas.has(r.prSha)||!utc(r.mergedAt)||prior&&(r.pr>=prior.pr||r.mergedAt>prior.mergedAt)||
      !publicText(r.title,120)||!Array.isArray(r.changes)||r.changes.length<1||r.changes.length>8||!r.changes.every(v=>publicText(v,340)))fail();
    shas.add(r.mainSha);shas.add(r.prSha);prior=r;
    const d=r.development;
    if(!shape(d,['status','pullRequest','push','localTests'])||d.status!=='merged'||
      !shape(d.localTests,['passed','skipped','failed'])||!Object.values(d.localTests).every(count))fail();
    ci(d.pullRequest,r.prSha);ci(d.push,r.mainSha);
    const i=r.installation,g=r.gta;
    if(!shape(i,['status','evidence'])||!['unknown','prefix-verified','verified'].includes(i.status)||
      (i.status==='unknown'?i.evidence!==null:i.status==='prefix-verified'?
       !prefixInstallation(i.evidence,r.mainSha,r.mergedAt):!evidence(i.evidence,r.mainSha,r.mergedAt,'version-readback')))fail();
    if(!shape(g,['status','evidence'])||!['unknown','pending','passed','partial','failed'].includes(g.status))fail();
    if(['unknown','pending'].includes(g.status)){if(g.evidence!==null)fail();}
    else if(g.evidence?.kind==='native-gta-prefix'){
      if(g.status!=='partial'||!prefixNative(g.evidence,i,r.mainSha,r.mergedAt))fail();
    }else if(i.status!=='verified'||!evidence(g.evidence,r.mainSha,r.mergedAt,'native-gta')||g.evidence.observedAt<i.evidence.observedAt)fail();
  }
  return true;
}
// Optional consumer/editor guard: additions prepend; existing release
// identity and descriptions cannot disappear or be silently rewritten.
// Pending observations may advance, confirmed evidence cannot be downgraded.
function validateExtension(previous,next){
  validateHistory(previous);validateHistory(next);
  const offset=next.releases.length-previous.releases.length;
  if(offset<0)fail();
  const core=['pr','mainSha','prSha','mergedAt','title'];
  for(let j=0;j<previous.releases.length;j++){
    const old=previous.releases[j],r=next.releases[offset+j];
    if(core.some(k=>old[k]!==r[k])||JSON.stringify(old.changes)!==JSON.stringify(r.changes)||
      Object.keys(old.development.localTests).some(k=>old.development.localTests[k]!==r.development.localTests[k]))fail();
    for(const key of ['pullRequest','push']){
      const a=old.development[key],b=r.development[key];
      if(['passed','failed'].includes(a.status)&&(a.status!==b.status||
        a.tests&&(!b.tests||Object.keys(a.tests).some(k=>a.tests[k]!==b.tests[k]))))fail();
      if(['passed','failed'].includes(a.browser)&&a.browser!==b.browser)fail();
      if(Object.keys(a.runs).some(k=>a.runs[k]!==null&&a.runs[k]!==b.runs[k]))fail();
    }
    if(old.installation.status==='verified'&&(r.installation.status!=='verified'||r.installation.evidence.observedAt<old.installation.evidence.observedAt))fail();
    if(old.installation.status==='prefix-verified'&&(r.installation.status==='unknown'||
      r.installation.evidence.observedAt<old.installation.evidence.observedAt||
      r.installation.status==='prefix-verified'&&!r.installation.evidence.prefix.startsWith(old.installation.evidence.prefix)))fail();
    if(old.gta.evidence&&(!r.gta.evidence||r.gta.evidence.observedAt<old.gta.evidence.observedAt||
      old.gta.evidence.kind==='native-gta'&&r.gta.evidence.kind!=='native-gta'||
      r.gta.evidence.observedAt===old.gta.evidence.observedAt&&
       (r.gta.status!==old.gta.status||JSON.stringify(r.gta.evidence)!==JSON.stringify(old.gta.evidence))))fail();
  }
  return true;
}
const ciLabels={passed:'Пройдено',failed:'Не пройдено',pending:'Ожидается',unknown:'Нет данных'};
const gtaLabels={pending:'Ожидается проверка',unknown:'Нет подтверждения',passed:'Подтверждено',partial:'Частично проверено',failed:'Проверка не пройдена'};
function ciText(c){
  const t=c.tests;
  return ciLabels[c.status]+(t?' · тесты: '+t.passed+' прошло, '+t.skipped+' пропущено, '+t.failed+' ошибок':c.status==='passed'?' · число тестов не зафиксировано':'')+' · браузер: '+ciLabels[c.browser];
}
function toRussianHistory(h){
  validateHistory(h);
  return h.releases.map(r=>({pr:r.pr,mainSha:r.mainSha,mergedAt:r.mergedAt,title:r.title,changes:r.changes.slice(),
    developed:'Разработано: изменения объединены в main',
    localTests:'Локальные тесты: '+r.development.localTests.passed+' прошло, '+r.development.localTests.skipped+' пропущено, '+r.development.localTests.failed+' ошибок',
    ci:{pullRequest:ciText(r.development.pullRequest),push:ciText(r.development.push)},
    installed:'Установлено: '+(r.installation.status==='verified'?'Подтверждено по версии':r.installation.status==='prefix-verified'?
     'Префикс версии '+r.installation.evidence.prefix+' совпадает; полный SHA не подтверждён':'Нет подтверждения'),
    gta:'Проверено в GTA: '+gtaLabels[r.gta.status]+(r.gta.evidence?.kind==='native-gta-prefix'?
     ' · префикс '+r.gta.evidence.prefix+'; '+r.gta.evidence.summary:'')}));
}
if(require.main===module){
  try{
    const data=JSON.parse(fs.readFileSync(file,'utf8'));validateHistory(data);
    if(process.argv.length===2)process.stdout.write('История обновлений: '+data.releases.length+' записи, формат проверен.\n');
    else if(process.argv.length===3&&process.argv[2]==='--ru')process.stdout.write(JSON.stringify(toRussianHistory(data),null,2)+'\n');
    else fail();
  }catch(_){process.stderr.write('Недействительная история обновлений\n');process.exitCode=1;}
}
module.exports={validateHistory,validateExtension,toRussianHistory};
