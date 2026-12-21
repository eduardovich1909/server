'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const filename=require('node:path').join(__dirname,'Regal-RP-iPhone.js');
const source=fs.readFileSync(filename,'utf8');
assert.match(source,/await runWidget\(\);\s*$/);
const P=new Function(source.replace(/await runWidget\(\);\s*$/,"\nreturn {refresh,ciState,openCount,liveStatus,localizedTitle};"))();

async function run(P){
 const ok=(p,msg)=>{if(!p)throw Error(msg)};
 const h='0123456789abcdef0123456789abcdef01234567';
 const tm=Date.now();
 const live={schema:1,project:'Regal RP',phase:'testing',task:'Проверяю HUD',updatedAt:new Date(tm).toISOString()};
 ok(P.liveStatus(live,tm).phase==='Проверка','live progress shown');
 ok(P.liveStatus(live,tm+46*60000).phase==='Последняя отметка','stale progress marked');
 ok(P.liveStatus({...live,phase:'unsupported'},tm)===null,'unknown status rejected');
 ok(P.localizedTitle('Merge PR #6: cinematic character editor and contextual HUD')==='Новое ателье и игровой HUD','known commit translated');

 const run=(s,c)=>({id:1,workflow_id:20,event:'push',head_branch:'main',head_sha:h,status:s,conclusion:c});
 const paths=[];const fetch=async path=>{paths.push(path); if(path.startsWith('/commits'))return {data:{sha:h,commit:{message:'Заголовок\n\nТело',committer:{date:'2026-01-01T10:00:00Z'}}}};if(path.startsWith('/pulls'))return {data:[{}],link:'<https://api.github.com/repos/eduardovich1909/server/pulls?page=2>; rel="next", <https://api.github.com/repos/eduardovich1909/server/pulls?page=7>; rel="last"'};return {data:{total_count:1,workflow_runs:[run('completed','success')]}}};
 const fresh=await P.refresh(fetch,null,()=>1234567);ok(fresh.sha===h&&fresh.title==='Заголовок'&&fresh.ci==='success'&&fresh.prCount===7&&fresh.fetchedAt===1234567&&!fresh.cached,'main + title + exact CI + open PR pagination');
 ok(paths.some(p=>p.includes('branch=main')&&p.includes('event=push')&&p.includes('head_sha='+h)),'SHA-scoped push lookup');
 const cached=await P.refresh(async()=>{throw Error('offline')},fresh,()=>9876);ok(cached.cached&&cached.fetchedAt===1234567,'screens label actual cached timestamp without overwriting');
 const empty=await P.refresh(async path=>path.startsWith('/actions')?{data:{total_count:0,workflow_runs:[]}}:fetch(path),fresh,()=>2345678);ok(empty.ci==='missing'&&!empty.cached,'no green when new response has no checks');
 ok(P.ciState({total_count:1,workflow_runs:[{...run('completed','success'),head_sha:'x'}]},h)==='missing','wrong SHA ignored');
 ok(P.ciState({total_count:1,workflow_runs:[{...run('completed','success'),event:'pull_request'}]},h)==='missing','PR build ignored');
 ok(P.ciState({total_count:1,workflow_runs:[run('completed','failure')]},h)==='failed','failing exact push');
 ok(P.ciState({total_count:1,workflow_runs:[run('queued',null)]},h)==='pending','queued exact push');
 ok(P.ciState({total_count:1,workflow_runs:[run('completed','cancelled')]},h)==='unknown','cancel not green');
 ok(P.ciState({total_count:101,workflow_runs:[run('completed','success')]},h)==='unknown','truncated not green');
 ok(P.openCount({data:[],link:null})===0 && P.openCount({data:[{}],link:'<https://api.github.com/?page=2>; rel="next"'})===null,'count falls back only to verified one-page response');
 ok((await P.refresh(async()=>{throw Error()},null,()=>1)).ci==='unknown','first launch network failure handled');
 return 'PASS: fresh data, exact workflow, absent/queued/failed/cancelled/truncated checks, PR pagination, empty and cache error handling.';
}

run(P).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
