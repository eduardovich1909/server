'use strict';
// Shared by the game resource and developer tooling. Client packages cannot select a profile.
const QA_PORT=22105,QA_DATABASE='regal_qa';
// These are the baseline, supported creation and inventory entry paths. Do not
// force old welcome grants, site-configured jobs or ordinary-profile adapters.
const QA_FLAGS=Object.freeze({
  REGAL_AUTH_ENABLED:'1',
  REGAL_SPAWN_SELECTION:'1',
  REGAL_APPEARANCE_ENABLED:'1',
  REGAL_INVENTORY_ENABLED:'1',
  REGAL_INVENTORY_MOVE_ENABLED:'1'
});
const IDS=/^[1-9][0-9]{0,9}(,[1-9][0-9]{0,9}){0,7}$/;
function runtimeEnv(source,qa) {
  const env={...source};
  if(!qa) {
    // Windows environment names are case-insensitive. Remove every casing of
    // precisely the isolated QA keys without changing other ordinary flags.
    const qaOnly=/^REGAL_QA_(?:DATABASE_URL|DIAGNOSTICS_ENABLED|DIAGNOSTICS_ACCOUNT_IDS|BUILD_SHA|RESOURCE_DIGEST|BOOT_ID|CASH_HUD_ENABLED|PHONE_PREVIEW_ENABLED|GROUND_ENABLED|GROUND_PREVIEW_ENABLED|COURIER_TRIAL_ENABLED)$/i;
    for(const key of Object.keys(env))if(qaOnly.test(key))delete env[key];
    return env;
  }
  // Inheritance is closed for the entire REGAL namespace, including
  // case variants on Windows. Keep the normal OS/process environment intact.
  const input={...env};
  for(const key of Object.keys(env))if(/^REGAL_/i.test(key))delete env[key];
  Object.assign(env,QA_FLAGS);
  const manifest=require('../gameplay-flags.json');
  const enabled=key=>input[key]==='1'&&manifest[key]===true?'1':'0';
  env.REGAL_BACKPACK_ENABLED=enabled('REGAL_BACKPACK_ENABLED');
  env.REGAL_BACKPACK_VISUAL_ENABLED=env.REGAL_BACKPACK_ENABLED==='1'?enabled('REGAL_BACKPACK_VISUAL_ENABLED'):'0';
  env.REGAL_THIRST_ENABLED=enabled('REGAL_THIRST_ENABLED');
  // Validate the dedicated URL against the same local DB policy as static
  // preflight. Never forward a malformed/ordinary URL even as a QA value.
  try{
    const url=input.REGAL_QA_DATABASE_URL;
    if(typeof url==='string'){
      require('./domain').testConfig(url,{bind:'127.0.0.1',announce:false,port:QA_PORT},true);
      env.REGAL_QA_DATABASE_URL=url;
    }
  }catch(_){ /* Static preflight reports the missing dedicated URL generically. */ }
  const ids=input.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;
  if(env.REGAL_QA_DATABASE_URL&&input.REGAL_QA_DIAGNOSTICS_ENABLED==='1'&&typeof ids==='string'&&!/\s/.test(ids)&&IDS.test(ids)&&
    new Set(ids.split(',')).size===ids.split(',').length){
    env.REGAL_QA_DIAGNOSTICS_ENABLED='1';
    env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS=ids;
    require('../qa/features').forward(input,env);
  }
  return env;
}
module.exports={QA_PORT,QA_DATABASE,runtimeEnv};
