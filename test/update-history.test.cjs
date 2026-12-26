'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {validateHistory,toRussianHistory}=require('../tools/update-history.cjs');
const file=path.join(__dirname,'../docs/update-history.json');
const history=()=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha='fe07f6c16407a2d3c7c95d345f940aabaf306269';
test('published project history preserves exact PR141–159 evidence and observed prefix evidence',()=>{
 const h=history();assert.equal(validateHistory(h),true);
 assert.deepEqual(h.releases.map(x=>x.pr),[159,158,157,156,155,154,153,152,151,150,149,148,147,146,145,144,143,142,141]);
 const qa=h.releases.find(x=>x.pr===146);
 const latest147=h.releases.find(x=>x.pr===147);
 const latest148=h.releases.find(x=>x.pr===148);
 const latest149=h.releases.find(x=>x.pr===149);
 const latest150=h.releases.find(x=>x.pr===150);
 const latest159=h.releases[0];
 const latest158=h.releases.find(x=>x.pr===158);
 assert.equal(latest159.mainSha,'cc8159e628263c23f38538a3dbc01b72c6dcfd10');
 assert.equal(latest159.prSha,'f1cc73383b8bf7b098581fcc0aa014d4e9637d6e');
 assert.equal(latest159.mergedAt,'2026-12-26T15:23:42Z');
 assert.deepEqual(latest159.development.localTests,{passed:1205,skipped:24,failed:0});
 assert.deepEqual(latest159.development.pullRequest.runs,{standard:'51967122273',browser:'51967122302'});
 assert.deepEqual(latest159.development.push.runs,{standard:'51967690500',browser:'51967690512'});
 assert.equal(latest159.development.push.status,'passed');
 assert.equal(latest159.development.push.browser,'passed');
 assert.deepEqual(latest159.installation,{status:'unknown',evidence:null});
 assert.deepEqual(latest159.gta,{status:'pending',evidence:null});
 const latest157=h.releases.find(x=>x.pr===157);
 assert.equal(latest158.mainSha,'0af9080f7d95805c32b821e21561e45b2ae8167a');
 assert.deepEqual(latest158.development.localTests,{passed:1140,skipped:24,failed:0});
 assert.deepEqual(latest158.development.pullRequest.runs,{standard:'51963782777',browser:'51963782789'});
 assert.deepEqual(latest158.development.push.runs,{standard:'51964473300',browser:'51964473327'});
 assert.deepEqual(latest158.installation,{status:'unknown',evidence:null});
 assert.deepEqual(latest158.gta,{status:'pending',evidence:null});
 const latest156=h.releases.find(x=>x.pr===156);
 assert.equal(latest157.mainSha,'60b39e01e44d57d73f4f871af60d63d58b48d955');
 assert.deepEqual(latest157.development.localTests,{passed:1101,skipped:24,failed:0});
 assert.deepEqual(latest157.development.pullRequest.runs,{standard:'51961194178',browser:null});
 assert.deepEqual(latest157.development.push.runs,{standard:'51961855848',browser:null});
 assert.deepEqual(latest157.installation,{status:'unknown',evidence:null});
 assert.deepEqual(latest157.gta,{status:'pending',evidence:null});
 const latest155=h.releases.find(x=>x.pr===155);
 assert.equal(latest156.mainSha,'05407c66ed6f1b4f8a964a05c76f38b3aa5c7536');
 assert.deepEqual(latest156.development.localTests,{passed:1082,skipped:24,failed:0});
 assert.deepEqual(latest156.development.pullRequest.runs,{standard:'51958607927',browser:'51958607902'});
 assert.deepEqual(latest156.development.push.runs,{standard:'51959106583',browser:'51959105958'});
 assert.deepEqual(latest156.installation,{status:'unknown',evidence:null});
 assert.deepEqual(latest156.gta,{status:'pending',evidence:null});
 const latest154=h.releases.find(x=>x.pr===154);
 assert.equal(latest155.mainSha,'a0b0e625059b9895c62966e12b381d172357474e');
 assert.deepEqual(latest155.development.localTests,{passed:1049,skipped:24,failed:0});
 assert.deepEqual(latest155.development.pullRequest.runs,{standard:'51954095796',browser:'51954095756'});
 assert.deepEqual(latest155.development.push.runs,{standard:'51954884782',browser:'51954884722'});
 assert.deepEqual(latest155.installation,{status:'unknown',evidence:null});
 assert.deepEqual(latest155.gta,{status:'pending',evidence:null});
 const latest153=h.releases.find(x=>x.pr===153);
 assert.equal(latest154.mainSha,'e97395e4b1933a8117d95fcacf2754efa8fe5aff');
 assert.deepEqual(latest154.development.localTests,{passed:1005,skipped:24,failed:0});
 assert.deepEqual(latest154.development.pullRequest.runs,{standard:'51949939528',browser:'51949939493'});
 assert.deepEqual(latest154.development.push.runs,{standard:'51950410971',browser:'51950411021'});
 assert.equal(latest154.installation.evidence.prefix,'e97395e4b1');
 assert.equal(latest154.gta.status,'partial');assert.match(latest154.gta.evidence.summary,/Погода/);
 const latest152=h.releases.find(x=>x.pr===152);
 assert.equal(latest153.mainSha,'bd6e86ee5ac8b454fc72b8c9f977703a0e20d1ca');
 assert.deepEqual(latest153.development.localTests,{passed:970,skipped:24,failed:0});
 assert.deepEqual(latest153.development.pullRequest.runs,{standard:'51944631973',browser:'51944631933'});
 assert.deepEqual(latest153.development.push.runs,{standard:'51945319586',browser:'51945319556'});
 assert.equal(latest153.installation.evidence.prefix,'bd6e86ee5a');
 assert.equal(latest153.gta.status,'partial');assert.match(latest153.gta.evidence.summary,/Янв 01/);
 const latest151=h.releases.find(x=>x.pr===151);
 assert.equal(latest152.mainSha,'d16b21910d97858ac4bf9bbedf7ea42b07ceae5f');
 assert.deepEqual(latest152.development.localTests,{passed:966,skipped:24,failed:0});
 assert.deepEqual(latest152.development.pullRequest.runs,{standard:'51940852248',browser:'51940852269'});
 assert.deepEqual(latest152.development.push.runs,{standard:'51941423615',browser:'51941423668'});
 assert.equal(latest152.installation.evidence.prefix,'d16b21910d');
 assert.equal(latest152.gta.status,'partial');assert.match(latest152.gta.evidence.summary,/10:00, Ясно/);
 assert.equal(latest151.mainSha,'ee22d2dab3438cf0e6eb8474d65ac0ad1c817d4f');
 assert.deepEqual(latest151.development.localTests,{passed:961,skipped:24,failed:0});
 assert.deepEqual(latest151.development.pullRequest.runs,{standard:'51937469970',browser:null});
 assert.deepEqual(latest151.development.push.runs,{standard:'51937891152',browser:null});
 assert.equal(latest151.gta.status,'partial');assert.match(latest151.gta.evidence.summary,/Два входа в GTA/);
 assert.equal(latest150.mainSha,'891604be6a5d186ae5360c89ea38d3d4b6508c3e');
 assert.deepEqual(latest150.development.localTests,{passed:957,skipped:24,failed:0});
 assert.deepEqual(latest150.development.pullRequest.runs,{standard:'51934575371',browser:null});
 assert.deepEqual(latest150.development.push.runs,{standard:'51935123013',browser:null});
 assert.equal(latest150.gta.status,'partial');assert.match(latest150.gta.evidence.summary,/сбой прикрепления/);
 assert.equal(latest149.mainSha,'6d65b6ae49767cb000ff1df237ff7ede2591b2c8');
 assert.deepEqual(latest149.development.localTests,{passed:948,skipped:24,failed:0});
 assert.deepEqual(latest149.development.pullRequest.runs,{standard:'51929787937',browser:null});
 assert.deepEqual(latest149.development.push.runs,{standard:'51930230300',browser:null});
 assert.equal(latest149.gta.status,'partial');assert.match(latest149.gta.evidence.summary,/модель на спине отсутствует/);
 assert.equal(latest148.mainSha,"13c698319e83c87a98eb3b9a35bdd3793664db76");
 assert.deepEqual(latest148.development.localTests,{passed:940,skipped:24,failed:0});
 assert.deepEqual(latest148.development.pullRequest.runs,{standard:"51926026930",browser:"51926026952"});
 assert.deepEqual(latest148.development.push.runs,{standard:"51926596386",browser:"51926596384"});
 assert.equal(latest148.gta.status,"partial"); assert.equal(latest148.gta.evidence.prefix,"13c698319e");
 assert.match(latest148.gta.evidence.summary,/Garage/);
 assert.deepEqual(latest147.installation,{status:"prefix-verified",evidence:{prefix:"393ff5f6d5",observedAt:"2026-12-26T09:17:09Z",kind:"version-prefix-readback"}});
 assert.equal(latest147.gta.status,"pending");
 assert.equal(latest147.mainSha,"393ff5f6d5638cf76c6c11476a88286babd7fe05");
 assert.equal(latest147.development.push.runs.standard,"51924134261");
 assert.deepEqual(latest147.development.localTests,{passed:929,skipped:24,failed:0});
 assert.equal(qa.mainSha,'feee53879e4c0288ca3c232d4c0478b87fbbe918');
 assert.equal(qa.prSha,'7faef82910e10e28ca1a2495a8235084438bfd76');
 assert.equal(qa.mergedAt,'2026-12-26T08:19:38Z');
 assert.deepEqual(qa.development.localTests,{passed:924,skipped:24,failed:0});
 assert.deepEqual(qa.development.pullRequest.runs,{standard:'51920431803',browser:null});
 assert.deepEqual(qa.development.push.runs,{standard:'51920914857',browser:null});
 assert.equal(qa.development.push.status,'passed');
 const newest=h.releases.find(x=>x.pr===145);
 assert.equal(newest.mainSha,'2dd564328c8a863664ee89ff42f20e2b2b8ec2d7');
 assert.equal(newest.prSha,'6640f59efde1c8bdefec8788104ec2d9b2be9871');
 assert.equal(newest.mergedAt,'2026-12-26T08:03:01Z');
 assert.deepEqual(newest.development.localTests,{passed:914,skipped:24,failed:0});
 assert.deepEqual(newest.development.pullRequest.runs,{standard:'51918630490',browser:null});
 assert.deepEqual(newest.development.push.runs,{standard:'51919147333',browser:null});
 assert.equal(newest.development.push.status,'passed');
 const latest=h.releases.find(x=>x.pr===144);
 assert.equal(latest.mainSha,'b4acb1701a20ed862b1d833b3d89e3e1b5476f44');
 assert.equal(latest.prSha,'067cc5cd71ec4d7548d7fc76ded3ff87eb69bba8');
 assert.equal(latest.mergedAt,'2026-12-26T07:23:45Z');
 assert.deepEqual(latest.development.localTests,{passed:867,skipped:24,failed:0});
 assert.deepEqual(latest.development.pullRequest.runs,{standard:'51914574871',browser:null});
 assert.deepEqual(latest.development.push.runs,{standard:'51915099297',browser:null});
 for(const c of [latest.development.pullRequest,latest.development.push]){
  assert.equal(c.status,'passed');assert.equal(c.tests,null);assert.equal(c.browser,'unknown');
 }
 const r143=h.releases.find(x=>x.pr===143);
 assert.equal(r143.mainSha,sha);
 assert.equal(h.releases.find(x=>x.pr===142).mainSha,'47dbfc46b7ac73c6ad2153c6c73ab16477529212');
 assert.equal(h.releases.find(x=>x.pr===141).mainSha,'6c1b95b00378b0ff7b0b5532e8373dc84fa0d5e8');
 assert.deepEqual(r143.development.localTests,{passed:850,skipped:24,failed:0});
 assert.equal(r143.development.pullRequest.tests,null);
 assert.equal(r143.development.pullRequest.browser,'passed');
 assert.equal(r143.development.push.status,'passed');
 assert.deepEqual(r143.development.push.runs,{standard:'51912705408',browser:'51912705455'});
 assert.equal(r143.development.push.browser,'passed');
 assert.equal(r143.development.push.tests,null);
 for(const r of h.releases.filter(x=>x.pr<=142)){
  assert.deepEqual(r.development.localTests,{passed:837,skipped:24,failed:0});
  for(const c of [r.development.pullRequest,r.development.push]){
   assert.equal(c.status,'passed');assert.equal(c.tests,null);
  }
 }
 for(const r of h.releases.filter(x=>x.pr<146)){
  assert.deepEqual(r.installation,{status:'unknown',evidence:null});assert.deepEqual(r.gta,{status:'pending',evidence:null});
 }
 const ru=toRussianHistory(h);
 assert.equal(ru.length,19);const ru146=ru.find(r=>r.pr===146);assert.match(ru146.developed,/Разработано/);
 assert.match(ru146.installed,/Префикс.*feee53879e/);assert.match(ru146.gta,/Частично.*префикс/i);
 assert.match(ru146.ci.push,/Пройдено/);assert.match(ru146.localTests,/924 прошло/);
 assert.match(ru146.ci.push,/число тестов не зафиксировано/);
 assert.ok(!ru146.installed.includes('Установлено: подтверждено'));
});
test('exact CI evidence never authorizes installed or GTA status; no cross-SHA claims or incomplete proof',()=>{
 const reject=mutate=>{const h=history();mutate(h.releases[0],h);assert.throws(()=>validateHistory(h),/Недействительная история/);};
 reject(r=>r.development.push.runs.standard='bad');
 reject(r=>r.development.pullRequest.sha=r.mainSha);
 reject(r=>r.development.pullRequest.tests={passed:850,skipped:24,failed:1});
 reject(r=>r.installation.status='verified');
 reject(r=>r.gta.status='passed');
 reject(r=>{r.installation={status:'verified',evidence:{sha:r.prSha,observedAt:'2026-12-26T15:31:00Z',kind:'version-readback'}};});
 reject(r=>{r.installation={status:'unknown',evidence:null};r.gta={status:'passed',evidence:{sha:r.mainSha,observedAt:'2026-12-26T15:31:00Z',kind:'native-gta'}};});
 const h=history(),r=h.releases[0];
 r.installation={status:'verified',evidence:{sha:r.mainSha,observedAt:'2026-12-26T15:31:00Z',kind:'version-readback'}};
 r.gta={status:'partial',evidence:{sha:r.mainSha,observedAt:'2026-12-26T15:32:00Z',kind:'native-gta'}};
 assert.equal(validateHistory(h),true);
 const view=toRussianHistory(h)[0];assert.match(view.installed,/Подтверждено/);assert.match(view.gta,/Частично/);
});
test('public schema rejects extra metadata, duplicate or reordered history and private-shaped values',()=>{
 const reject=mutate=>{const h=history();mutate(h);assert.throws(()=>validateHistory(h),/Недействительная история/);};
 reject(h=>h.schema=2);
 reject(h=>h.releases.push(h.releases[0]));
 reject(h=>h.releases.reverse());
 reject(h=>h.releases[0].operator='someone');
 reject(h=>h.releases[0].installation.evidence={secret:'fixture'});
 for(const unsafe of ['Данные 127.0.0.1','Путь C:\\private\\file','Путь /workspace/private','Почта a@example.test','Адрес https://example.test','token=fixture','Ключ: password=fixture']){
  reject(h=>h.releases[0].changes=[unsafe]);
 }
});
test('history extension keeps earlier entries and confirmed evidence rather than replacing or deleting them',()=>{
 const {validateExtension}=require('../tools/update-history.cjs');
 const old=history(),next=history();
 next.releases[0].development.push.tests={passed:1205,skipped:24,failed:0};
 assert.equal(validateExtension(old,next),true);
 const fresh=JSON.parse(JSON.stringify(next.releases[0]));
 fresh.pr=160;fresh.mainSha='1'.repeat(40);fresh.prSha='2'.repeat(40);fresh.mergedAt='2026-12-26T16:30:00Z';
 fresh.installation={status:'unknown',evidence:null};fresh.gta={status:'pending',evidence:null};
 fresh.development.pullRequest.sha=fresh.prSha;fresh.development.push.sha=fresh.mainSha;fresh.development.push.runs={standard:null,browser:null};
 next.releases.unshift(fresh);assert.equal(validateExtension(old,next),true);
 const deleted=history();deleted.releases.pop();assert.throws(()=>validateExtension(old,deleted),/Недействительная история/);
 const changed=history();changed.releases[1].changes=['Изменена история'];assert.throws(()=>validateExtension(old,changed),/Недействительная история/);
 const downgraded=history();downgraded.releases[1].development.push={sha:downgraded.releases[1].mainSha,status:'unknown',tests:null,browser:'unknown',runs:{standard:null,browser:null}};
 assert.throws(()=>validateExtension(old,downgraded),/Недействительная история/);
});

test('observed prefix evidence is not exact installed or full native acceptance; monotone transitions',()=>{
 const {validateExtension}=require('../tools/update-history.cjs'),h=history(),r=h.releases.find(x=>x.pr===146);
 assert.deepEqual(r.installation,{status:'prefix-verified',evidence:{prefix:'feee53879e',observedAt:'2026-12-26T08:33:28Z',kind:'version-prefix-readback'}});
 assert.equal(r.gta.status,'partial');assert.equal(r.gta.evidence.prefix,'feee53879e');
 assert.equal(r.gta.evidence.observedAt,'2026-12-26T08:44:36Z');
 assert.match(r.gta.evidence.summary,/телефон/i);assert.match(r.gta.evidence.summary,/рюкзак/i);
 const clone=()=>JSON.parse(JSON.stringify(h));
 for(const mutate of [x=>x.installation.evidence.prefix='ffffffff',x=>x.installation.evidence.prefix='feee538',
 x=>x.installation.evidence.prefix=x.mainSha,x=>x.installation.evidence.observedAt='2026-12-26T08:00:00Z',
 x=>x.gta.evidence.prefix='feee5387',x=>x.gta.evidence.observedAt='2026-12-26T08:30:00Z',
 x=>x.gta.status='passed']){
 const bad=clone();mutate(bad.releases.find(x=>x.pr===146));assert.throws(()=>validateHistory(bad));
 }
 const unknown=clone();unknown.releases.find(x=>x.pr===146).installation={status:'unknown',evidence:null};unknown.releases.find(x=>x.pr===146).gta={status:'pending',evidence:null};
 assert.throws(()=>validateExtension(h,unknown));assert.equal(validateExtension(unknown,h),true);
 const exact=clone();exact.releases.find(x=>x.pr===146).installation={status:'verified',evidence:{sha:r.mainSha,observedAt:'2026-12-26T09:00:00Z',kind:'version-readback'}};
 assert.equal(validateExtension(h,exact),true);assert.throws(()=>validateExtension(exact,h));
 const full=JSON.parse(JSON.stringify(exact));full.releases.find(x=>x.pr===146).gta={status:'passed',evidence:{sha:r.mainSha,observedAt:'2026-12-26T09:01:00Z',kind:'native-gta'}};
 assert.equal(validateExtension(exact,full),true);
 const stale=clone();stale.releases.find(x=>x.pr===146).gta.evidence.observedAt='2026-12-26T08:40:00Z';
 assert.throws(()=>validateExtension(h,stale));
});
