'use strict';
// Closed operator contract, deliberately NO CLI, pg factory, process launch or
// environment-derived proof. A future trusted QA operator must supply verified
// staged target and offline lease, plus a dedicated single-client connector.
const {testConfig}=require('../packages/rp/characters/domain');
const {prepareGround}=require('../packages/rp/inventory/ground');
const blocked=()=>({status:'blocked'});
const hex=(s,lengths)=>typeof s==='string'&&lengths.includes(s.length)&&!/[^a-f0-9]/.test(s);
const PROOF=`SELECT pg_catalog.current_database() AS database,current_user::text AS role,
 session_user::text AS "sessionRole",
 (NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls
  AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)) AS restricted,
 (d.datdba=r.oid AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_database x
  WHERE x.datname<>d.datname AND x.datallowconn AND NOT x.datistemplate
  AND pg_catalog.has_database_privilege(r.oid,x.oid,'CONNECT'))) AS isolated,
 (pg_catalog.inet_server_addr()= '127.0.0.1'::inet AND pg_catalog.inet_client_addr()='127.0.0.1'::inet) AS loopback,
 (pg_catalog.current_setting('transaction_read_only')='off') AS writable
 FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=pg_catalog.current_database() WHERE r.rolname=current_user`;
const SCHEMA=`SELECT
 ((SELECT count(*) FROM public.regal_migrations WHERE version IN(1,40,41))=3
 AND pg_catalog.to_regclass('public.regal_characters') IS NOT NULL
 AND pg_catalog.to_regclass('public.regal_inventory_slots') IS NOT NULL
 AND pg_catalog.to_regclass('public.regal_inventory_catalog') IS NOT NULL
 AND pg_catalog.to_regclass('public.regal_inventory_heads') IS NOT NULL
 AND pg_catalog.to_regclass('public.regal_inventory_moves') IS NOT NULL) AS base,
 EXISTS(SELECT 1 FROM public.regal_migrations WHERE version=45) AS marked,
 pg_catalog.to_regclass('public.regal_ground_items') IS NOT NULL AS items,
 pg_catalog.to_regclass('public.regal_ground_receipts') IS NOT NULL AS receipts`;
const single=res=>Array.isArray(res?.rows)&&res.rows.length===1?res.rows[0]:null;
async function prepareNearby({args,env,expectedDigest,verifyTarget,confirmOffline,connect}={}){
 let client,transaction=false,committing=false,result=blocked();
 try{
  if(!Array.isArray(args)||args.length!==4||args[0]!=='--qa'||args[1]!=='--commit'||!hex(args[2],[40,64])||args[3]!=='--prepare-ground-45'||
     !env||env.REGAL_QA_GROUND_PREPARE!=='1'||Object.keys(env).some(k=>/^REGAL_TEST_DATABASE_URL$/i.test(k)||/^REGAL_(?:QA_)?GROUND_ENABLED$/i.test(k)&&env[k]!=='0')||
     !hex(expectedDigest,[64])||typeof verifyTarget!=='function'||typeof confirmOffline!=='function'||typeof connect!=='function')return result;
  const sha=args[2],role=env.REGAL_QA_EXPECTED_ROLE,url=env.REGAL_QA_DATABASE_URL;
  if(typeof role!=='string'||!/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/.test(role)||/\s/.test(role))return result;
  // Trusted adapter must independently verify clean exact checkout and staged
  // resource proof (qa-build-proof), not merely relay supplied env metadata.
  const target=await verifyTarget(sha,expectedDigest);
  if(target?.proof?.commit!==sha||target.proof.resourcesSha256!==expectedDigest||target.proof.version!==1||
    !Number.isSafeInteger(target.proof.fileCount)||target.proof.fileCount<1||target.config?.['fastdl-host']||target.config?.fqdn)return result;
  const config=testConfig(url,target.config,true);
  if(config.user!==role||await confirmOffline()!==true)return result;
  client=await connect({...config,ssl:false,query_timeout:5000,options:'-c search_path=pg_catalog -c idle_in_transaction_session_timeout=15000 -c lock_timeout=3000'});
  await client.query('BEGIN');transaction=true;
  const valid=async()=>{
    const row=single(await client.query(PROOF));
    return row?.database==='regal_qa'&&row.role===role&&row.sessionRole===role&&row.restricted===true&&row.isolated===true&&row.loopback===true&&row.writable===true;
  };
  if(!await valid())throw Error('blocked');
  // Fixed shared migration lock, then check all prerequisite markers. Do not
  // initialize character/inventory data from here. All DDL uses this same
  // physical transaction; never hand the migrator a pool or nested COMMIT.
  await client.query('SET LOCAL search_path=public,pg_catalog,pg_temp');
  await client.query('SELECT pg_advisory_xact_lock(756721,1)');
  const before=single(await client.query(SCHEMA));
  if(before?.base!==true||typeof before.marked!=='boolean'||before.marked!==before.items||before.marked!==before.receipts)throw Error('blocked');
  if(before.marked){result={status:'already-prepared'};}else{
  const adapter={query:(...a)=>client.query(...a),tx:async f=>f(adapter)};
  await prepareGround(adapter);
  const after=single(await client.query(SCHEMA));
  if(after?.base!==true||after.marked!==true||after.items!==true||after.receipts!==true||!await valid()||await confirmOffline()!==true)throw Error('blocked');
  committing=true;await client.query('COMMIT');transaction=false;committing=false;
  result={status:'prepared'};
  }
 }catch(_){result=committing?{status:'unknown'}:blocked();}
 finally{
  if(transaction)try{await client.query('ROLLBACK');}catch(_){result={status:'unknown'};}
  if(client)try{await client.end();}catch(_){result={status:'unknown'};}
 }
 return result;
}
module.exports={prepareNearby};
