'use strict';
// Explicit, test-only activation of existing visible systems. A wrapper-reported
// build identity is required but is not native execution attestation.
const FLAGS=Object.freeze({cash:'REGAL_QA_CASH_HUD_ENABLED',phone:'REGAL_QA_PHONE_PREVIEW_ENABLED',ground:'REGAL_QA_GROUND_ENABLED',groundPreview:'REGAL_QA_GROUND_PREVIEW_ENABLED',courierTrial:'REGAL_QA_COURIER_TRIAL_ENABLED'});
const manifest=require('../gameplay-flags.json');
const supported=name=>name==='ground'||name==='groundPreview'||name==='cash'&&manifest.REGAL_CASH_HUD_ENABLED===true||name==='phone'&&manifest.REGAL_PHONE_PREVIEW_ENABLED===true||name==='courierTrial'&&manifest.REGAL_COURIER_ENABLED===true;
function owners(env){
 const ids=env?.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;
 if(env?.REGAL_QA_DIAGNOSTICS_ENABLED!=='1'||typeof ids!=='string'||!/^[1-9][0-9]{0,9}(,[1-9][0-9]{0,9}){0,7}$/.test(ids)||/\s/.test(ids))return null;
 const list=ids.split(',');if(new Set(list).size!==list.length||list.some(id=>Number(id)>2147483647))return null;
 return new Set(list.map(id=>'account:'+id));
}
const hex=(v,n)=>typeof v==='string'&&n.includes(v.length)&&!/[^a-f0-9]/.test(v);
const courierMixed=env=>Object.keys(env||{}).some(k=>/^REGAL_(?:TEST_DATABASE_URL|COURIER_ROUTE)$/i.test(k)||
 /^REGAL_(?:COURIER|WELCOME_SUPPLY|GARAGE|DELIVERY_[A-Z_]+|DRIVING_SCHOOL(?:_NPC)?|CONSTRUCTION(?:_[A-Z_]+)?|SHARED_ACTIVITIES|DEALER)_ENABLED$/i.test(k)&&env[k]==='1');
const conflicted=(env,name)=>name==='courierTrial'?courierMixed(env):(name==='ground'||name==='groundPreview')&&env?.[FLAGS.ground]==='1'&&env?.[FLAGS.groundPreview]==='1';
function options(env,config,name){
 if(!supported(name)||conflicted(env,name)||env?.[FLAGS[name]]!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_TEST_DATABASE_URL||!env.REGAL_QA_DATABASE_URL)return null;
 const permitted=owners(env);if(!permitted||!hex(env.REGAL_QA_BUILD_SHA,[40,64])||!hex(env.REGAL_QA_RESOURCE_DIGEST,[64])||!hex(env.REGAL_QA_BOOT_ID,[32]))return null;
 try{require('../characters/domain').testConfig(env.REGAL_QA_DATABASE_URL,config,true);}catch(_){return null;}
 return Object.freeze({allows:owner=>permitted.has(owner)});
}
function forward(input,output){
 if(!output.REGAL_QA_DATABASE_URL||!owners(output))return;
 for(const name of Object.keys(FLAGS))if(supported(name)&&!conflicted(input,name)&&input[FLAGS[name]]==='1')output[FLAGS[name]]='1';
}
module.exports={options,forward};
