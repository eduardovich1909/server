'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createQaIdentityIssuance}=require('../packages/rp/phone/qa-issuance');
const proof={buildSha:'a'.repeat(40),resourceDigest:'b'.repeat(64),bootId:'c'.repeat(32)};
const env={REGAL_AUTH_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7,8',
 REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_BUILD_SHA:proof.buildSha,
 REGAL_QA_RESOURCE_DIGEST:proof.resourceDigest,REGAL_QA_BOOT_ID:proof.bootId};
const config={bind:'127.0.0.1',announce:false,port:22105};
function fixture(patch={}){
 const a={id:1,health:100},b={id:2,health:100},pool=new Map([[1,a],[2,b]]);
 const selected=new Map([[a,{owner:'account:7',characterId:'1'}],[b,{owner:'account:8',characterId:'2'}]]),generations=new Map([[a,{}],[b,{}]]);
 const f={a,b,pool,selected,generations,clock:1000,allowed:true,queries:[],rows:new Map(),transactions:0,commits:0,inserts:0};
 const db={tx:async fn=>{
  f.transactions++;const draft=new Map(f.rows);let readOnly=false;
  const result=await fn({query:async(sql,params)=>{
   f.queries.push([sql,params]);f.onQuery?.(sql);if(f.queryError?.(sql))throw Error('fixture error');
   if(sql==='SET TRANSACTION READ ONLY'){readOnly=true;return {rows:[]};}
   if(sql.includes('current_database()'))return {rows:[{database:'regal_qa',role:'fixture',sessionRole:'fixture',restricted:true,isolated:true,loopback:true,readOnly:readOnly?'on':'off',...f.dbProof}]};
   if(sql.startsWith('SET LOCAL search_path'))return {rows:[]};
   if(sql.includes('regal_migrations'))return {rows:f.missingSchema?[]:[{version:64}]};
   if(sql.includes('FOR UPDATE'))return {rows:params[0]==='account:'+ (Number(params[1])+6)?[{id:params[1]}]:[]};
   if(sql.startsWith('SELECT phone_id'))return {rows:draft.has(params[0])?[{phoneId:draft.get(params[0])}]:[]};
   if(sql.startsWith('INSERT INTO regal_phone_identities')){assert.equal(readOnly,false);f.inserts++;draft.set(params[0],params[1]);return {rows:[{phoneId:params[1]}]};}
   if(sql.startsWith('SELECT p.phone_id')){assert.equal(readOnly,true);return {rows:params[0]==='account:'+(Number(params[1])+6)?[{phoneId:draft.get(params[1])||null}]:[]};}
   throw Error('unexpected SQL');
  }});
  f.onCommit?.();f.rows=draft;f.commits++;if(f.loseCommit)throw Error('lost response');return result;
 }};
 const mp={players:{at:id=>pool.get(id),exists:p=>pool.get(p.id)===p}};
 const options={env,config,proof,qaAccepted:true,db,getSelectedIdentity:p=>{f.onSelected?.(p);return selected.get(p);},
 getGeneration:p=>generations.get(p),canIssue:(p,i,c)=>{f.onPolicy?.(p,i,c);return f.allowed&&c!==null;},
 now:()=>{f.onClock?.();return f.clock;},...patch};
 f.api=createQaIdentityIssuance(mp,options);f.options=options;f.mp=mp;
 f.rekey=(p,id)=>{pool.delete(p.id);p.id=id;pool.set(id,p);};
 return f;
}
test('explicit isolated QA proof and injected trusted policy required',()=>{
 for(const patch of [{qaAccepted:false},{proof:{...proof,bootId:'d'.repeat(32)}},{env:{...env,REGAL_TEST_DATABASE_URL:''}},
 {config:{...config,port:22005}},{canIssue:undefined},{getGeneration:undefined},{db:null},{now:undefined}])assert.equal(fixture(patch).api,null);
});
test('single explicitly consented exact own issuance, server random opaque UUID never exposed or reused',async()=>{
 const f=fixture(),consent={};assert.equal(f.transactions,0);
 assert.equal((await f.api.issue(f.a,consent)).code,'issued');
 const id=f.rows.get('1');assert.match(id,/^phone:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 assert.equal(f.rows.size,1);assert.deepEqual(f.queries.find(([s])=>s.includes('FOR UPDATE'))[1],['account:7','1']);
 assert.equal((await f.api.issue(f.a,consent)).code,'denied');assert.equal(f.transactions,1);
 assert.equal((await f.api.issue(f.a,{})).code,'conflict');assert.equal(f.rows.get('1'),id);assert.equal(f.inserts,1);
 const r=await f.api.issue(f.b,{});assert.deepEqual(r,{code:'issued'});assert.notEqual(f.rows.get('2'),id);
});
test('wrong physical DB/role/isolation and missing schema fail before domain SQL; malformed scope and consent no DB',async()=>{
 for(const dbProof of [{database:'regal_test'},{role:'other'},{sessionRole:'other'},{restricted:false},{isolated:false},{loopback:false},{readOnly:'on'}]){
  const f=fixture();f.dbProof=dbProof;assert.notEqual((await f.api.issue(f.a,{})).code,'issued');assert.equal(f.inserts,0);assert.ok(!f.queries.some(([s])=>s.includes('FOR UPDATE')));
 }
 const f=fixture();f.missingSchema=true;await f.api.issue(f.a,{});assert.equal(f.inserts,0);
 assert.ok(!f.queries.some(([s])=>/CREATE|ALTER|INSERT/.test(s)));
 const g=fixture();g.allowed=false;assert.equal((await g.api.issue(g.a,{})).code,'denied');g.allowed=true;
 g.selected.get(g.a).owner='account:9';assert.equal((await g.api.issue(g.a,{})).code,'denied');assert.equal(g.transactions,0);
});
test('native rekey, scope mutation, selection or policy withdrawal at SQL boundaries block new writes',async()=>{
 for(const change of [f=>f.rekey(f.a,9),f=>{f.selected.get(f.a).characterId='2';},f=>f.generations.set(f.a,{}),f=>{f.allowed=false;},f=>{f.clock+=8000;}]){
  const f=fixture();f.onQuery=s=>{if(s.includes('FOR UPDATE'))change(f);};
  const r=await f.api.issue(f.a,{});assert.notEqual(r.code,'issued');assert.equal(f.rows.size,0);assert.equal(f.inserts,0);
 }
 const f=fixture();f.onQuery=s=>{if(s.startsWith('INSERT'))f.api.invalidate(f.a);};
 assert.notEqual((await f.api.issue(f.a,{})).code,'issued');assert.equal(f.rows.size,0);
});
test('lost COMMIT exact original row read-only recovery; unknown blocks new issue and wrong scope cannot inspect',async()=>{
 const f=fixture();f.loseCommit=true;const r=await f.api.issue(f.a,{});assert.equal(r.code,'unknown');assert.ok(Object.isFrozen(r.recovery));
 assert.deepEqual(Object.keys(r.recovery),[]);assert.equal(f.rows.size,1);const id=f.rows.get('1');
 f.loseCommit=false;assert.equal((await f.api.issue(f.a,{})).code,'recoveryRequired');assert.equal(f.transactions,1);
 assert.equal((await f.api.recover(f.b,r.recovery)).code,'denied');assert.equal(f.transactions,1);
 f.generations.set(f.a,{});f.rekey(f.a,9);
 assert.deepEqual(await f.api.recover(f.a,r.recovery),{code:'issued'});assert.equal(f.rows.get('1'),id);assert.equal(f.inserts,1);
 assert.ok(f.queries.some(([s])=>s==='SET TRANSACTION READ ONLY'));
 assert.equal((await f.api.recover(f.a,r.recovery)).code,'denied');
});
test('missing or different identity during unknown recovery never settles or retries; scope revoked after COMMIT also unknown',async()=>{
 const f=fixture();f.onCommit=()=>f.api.invalidate(f.a);
 const r=await f.api.issue(f.a,{});assert.equal(r.code,'unknown');const exact=f.rows.get('1');f.onCommit=null;
 f.rows.delete('1');assert.equal((await f.api.recover(f.a,r.recovery)).code,'unknown');
 f.rows.set('1','phone:12345678-1234-4123-8123-123456789abc');assert.equal((await f.api.recover(f.a,r.recovery)).code,'unknown');
 assert.equal((await f.api.issue(f.a,{})).code,'recoveryRequired');assert.equal(f.inserts,1);
 f.rows.set('1',exact);assert.equal((await f.api.recover(f.a,r.recovery)).code,'issued');
});
test('operator consent callback cannot reenter or silently restore invalidated current lease',async()=>{
 const f=fixture();let tried;
 f.onPolicy=()=>{if(!tried){tried=f.api.issue(f.a,{});f.api.invalidate(f.a);}};
 assert.equal((await f.api.issue(f.a,{})).code,'denied');assert.equal((await tried).code,'busy');assert.equal(f.transactions,0);
});
test('transaction adapter cannot invoke issuance callback twice or replay after uncertain response',async()=>{
 const f=fixture(),db=f.options.db,tx=db.tx;
 db.tx=fn=>tx(async t=>{await fn(t);return fn(t);});
 const r=await f.api.issue(f.a,{});assert.equal(r.code,'unknown');assert.equal(f.inserts,1);assert.equal(f.rows.size,0);
 assert.equal((await f.api.issue(f.a,{})).code,'recoveryRequired');
});
test('final clock observer changing exact selected generation after COMMIT is unknown, never issued',async()=>{
 const f=fixture();f.onCommit=()=>{let reads=0;f.onClock=()=>{if(++reads===2)f.generations.set(f.a,{});};};
 const r=await f.api.issue(f.a,{});assert.equal(r.code,'unknown');assert.equal(f.inserts,1);
 f.onCommit=null;f.onClock=null;assert.equal((await f.api.recover(f.a,r.recovery)).code,'issued');
});
test('same physical transaction adapter cannot install a replacement service to evade unknown lock',async()=>{
 const f=fixture();f.loseCommit=true;assert.equal((await f.api.issue(f.a,{})).code,'unknown');
 assert.equal(createQaIdentityIssuance(f.mp,f.options),null);
});
