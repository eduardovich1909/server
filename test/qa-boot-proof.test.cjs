'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../packages/rp');
const diag=require('../packages/rp/qa/diagnostics');
const source={REGAL_AUTH_ENABLED:'1',REGAL_QA_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_qa',REGAL_QA_DIAGNOSTICS_ENABLED:'1',REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS:'7',REGAL_QA_BUILD_SHA:'a'.repeat(40),REGAL_QA_RESOURCE_DIGEST:'b'.repeat(64),REGAL_QA_BOOT_ID:'c'.repeat(32)};
function boot(env,conf){
 const events=new Map(),commands=new Map(),captured=[];
 const mp={events:{add(n,f){events.set(n,f)},addCommand(n,f){commands.set(n,f)}},players:{length:0},joaat:()=>101,Vector3:class{}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'index.js'),'utf8'),{mp,process:{env},console:{warn(){},error(){}},require:k=>{
  if(k==='fs')return {readFileSync:()=>JSON.stringify(conf)};if(k==='path')return path;
  if(k==='./characters/database')return {connect(){throw Error('boot must not query DB');}};
  if(k==='./qa/diagnostics')return {...diag,marker:(reports,status)=>captured.push({reports,status})};
  return require(path.join(root,k));
 },setInterval:()=>1,clearInterval(){}});
 return {mp,events,commands,captured};
}
function read(marker,url){let body;const response={setHeader(){},end(v){body=v;}};diag.handleMarker({method:'GET',url},response,marker.reports,marker.status);return {status:response.statusCode,body:body&&JSON.parse(body)};}
test('actual isolated server boot wires exact wrapper metadata and fresh native pool count to private v2 marker',()=>{
 const conf={bind:'127.0.0.1',announce:false,port:22105};const b=boot(source,conf);assert.equal(b.captured.length,1);
 let result=read(b.captured[0],'/regal-qa/marker-v2');assert.equal(result.status,200);assert.equal(result.body.buildSha,source.REGAL_QA_BUILD_SHA);assert.equal(result.body.playerCount,0);assert.equal(result.body.source,'wrapper-reported');
 b.mp.players.length=2;assert.equal(read(b.captured[0],'/regal-qa/marker-v2').body.playerCount,2);delete b.mp.players.length;assert.equal(read(b.captured[0],'/regal-qa/marker-v2').body.playerCount,null);
 assert.equal(read(b.captured[0],'/regal-qa/marker').body.protocol,'regal-qa-v1');
 const noProof=boot({...source,REGAL_QA_BOOT_ID:undefined},conf);assert.equal(read(noProof.captured[0],'/regal-qa/marker-v2').status,404);
 const ordinary=boot({...source,REGAL_QA_DATABASE_URL:undefined,REGAL_TEST_DATABASE_URL:'postgres://fixture@127.0.0.1/regal_test'},{...conf,port:22005});assert.equal(ordinary.captured.length,0);assert.equal(ordinary.commands.has('regalqa'),false);
});
