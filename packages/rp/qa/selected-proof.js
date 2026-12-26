'use strict';
// Pure wrapper proof comparison for closed QA probes. No environment forwarding,
// native acceptance, database, service or marker.
const diagnostics=require('./diagnostics');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const hex=(v,lengths)=>typeof v==='string'&&lengths.includes(v.length)&&!/[^a-f0-9]/.test(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&!/[\r\n]/.test(v)&&Number(v)<=2147483647;
// Expected proof is supplied by the trusted QA wrapper owner, not CEF,
// ordinary runtime, or values derived from the player's request.
function preflight(env,config,proof){
 try{
  if(!object(env)||Object.keys(env).some(k=>/^REGAL_TEST_DATABASE_URL$/i.test(k))||
   !object(proof)||Object.keys(proof).length!==3||!hex(proof.buildSha,[40,64])||!hex(proof.resourceDigest,[64])||!hex(proof.bootId,[32])||
   proof.buildSha!==env.REGAL_QA_BUILD_SHA||proof.resourceDigest!==env.REGAL_QA_RESOURCE_DIGEST||proof.bootId!==env.REGAL_QA_BOOT_ID)return null;
  const raw=env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;if(typeof raw!=='string')return null;
  const ids=raw.split(',');if(!ids.length||ids.length>8||!ids.every(id)||new Set(ids).size!==ids.length)return null;
  const qa=diagnostics.options(env,config);if(!qa)return null;
  return Object.freeze({allows:owner=>qa.owners.has(owner)});
 }catch(_){return null;}
}
module.exports={preflight};
