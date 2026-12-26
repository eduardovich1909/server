'use strict';
// Local operator-only read. Never uses character store or migrates the database.
const {testConfig}=require('../packages/rp/characters/domain');
const {QA_PORT}=require('../packages/rp/characters/qa-profile');
const unavailable=()=>({ok:false,reason:'unavailable'});
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&!/[\r\n]/.test(v)&&Number(v)<=2147483647;
const factory=config=>new (require('pg').Client)(config);
const PROOF="SELECT pg_catalog.current_database() AS database, current_user::text AS role, r.rolsuper AS superuser, pg_catalog.current_setting('transaction_read_only') AS \"readOnly\" FROM pg_catalog.pg_roles r WHERE r.rolname=current_user";
const ACCOUNT="SELECT a.id::text AS \"accountId\", c.id::text AS \"characterId\", c.slot FROM public.regal_accounts a LEFT JOIN public.regal_characters c ON c.owner_id='account:'||a.id::text WHERE a.login=$1 ORDER BY c.slot LIMIT 3";
async function lookup({args,env, factory:connect=factory}={}){
 let client,transaction=false,out=unavailable();
 try{
  if(!Array.isArray(args)||args.length!==1||args[0]!=='--qa'||!env||
    Object.keys(env).some(k=>/^REGAL_TEST_DATABASE_URL$/i.test(k))||
    typeof env.REGAL_QA_LOOKUP_LOGIN!=='string'||!/^[A-Za-z0-9_]{3,24}$/.test(env.REGAL_QA_LOOKUP_LOGIN)||/[\r\n]/.test(env.REGAL_QA_LOOKUP_LOGIN)||
    typeof env.REGAL_QA_EXPECTED_ROLE!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(env.REGAL_QA_EXPECTED_ROLE)||/[\r\n]/.test(env.REGAL_QA_EXPECTED_ROLE))return out;
  const login=env.REGAL_QA_LOOKUP_LOGIN.toLowerCase(),role=env.REGAL_QA_EXPECTED_ROLE;
  const config=testConfig(env.REGAL_QA_DATABASE_URL,{bind:'127.0.0.1',announce:false,port:QA_PORT},true);
  if(config.user!==role)return out;
  client=connect({...config,ssl:false,query_timeout:5000,options:'-c search_path=pg_catalog -c idle_in_transaction_session_timeout=15000'});
  await client.connect();
  transaction=true;
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const proof=(await client.query(PROOF)).rows;
  if(proof.length===1&&proof[0].database==='regal_qa'&&proof[0].role===role&&proof[0].superuser===false&&proof[0].readOnly==='on'){
   const rows=(await client.query(ACCOUNT,[login])).rows;
   if(rows.length>=1&&rows.length<=2&&id(rows[0].accountId)){
    const accountId=rows[0].accountId,characters=[];
    let valid=true;
    for(const row of rows){
     if(row.accountId!==accountId){valid=false;break;}
     if(rows.length===1&&row.characterId===null&&row.slot===null)break;
     if(!id(row.characterId)||![1,2].includes(row.slot)||characters.some(c=>c.id===row.characterId||c.slot===row.slot)){valid=false;break;}
     characters.push({id:row.characterId,slot:row.slot});
    }
    if(valid)out={ok:true,accountId,characters};
   }
  }
 }catch(_){out=unavailable();}
 finally{
  if(transaction)try{await client.query('ROLLBACK');}catch(_){out=unavailable();}
  if(client)try{await client.end();}catch(_){out=unavailable();}
 }
 return out;
}
if(require.main===module){
 lookup({args:process.argv.slice(2),env:process.env}).then(result=>{
  if(result.ok)console.log(JSON.stringify({accountId:result.accountId,characters:result.characters}));
  else{console.error('REGAL QA: поиск аккаунта недоступен.');process.exitCode=1;}
 });
}
module.exports={lookup};
