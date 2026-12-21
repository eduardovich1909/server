'use strict';
// Shared by the game resource and developer tooling. Client packages cannot select a profile.
const QA_PORT=22105,QA_DATABASE='regal_qa';
const QA_FLAGS=Object.freeze({
  REGAL_AUTH_ENABLED:'1',
  REGAL_SPAWN_SELECTION:'1',
  REGAL_APPEARANCE_ENABLED:'1',
  REGAL_INVENTORY_ENABLED:'1',
  REGAL_INVENTORY_MOVE_ENABLED:'1',
  REGAL_WELCOME_SUPPLY_ENABLED:'1'
});
function runtimeEnv(source,qa) {
  const env={...source};
  if(!qa) {
    delete env.REGAL_QA_DATABASE_URL;
    delete env.REGAL_QA_DIAGNOSTICS_ENABLED;
    delete env.REGAL_QA_DIAGNOSTICS_ACCOUNT_IDS;
  } else {
    // Even when the operator has an ordinary server URL in their environment,
    // a QA child must not inherit it or fall back to that database.
    delete env.REGAL_TEST_DATABASE_URL;
    Object.assign(env,QA_FLAGS);
  }
  return env;
}
module.exports={QA_PORT,QA_DATABASE,runtimeEnv};
