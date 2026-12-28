'use strict';
// Closed reader profiles share one exact selected actor and ordinary private
// phone. No permission to issue identity, mutate an address book or send.
const {testConfig,characterId}=require('../characters/domain');
const prefix='REGAL_PRIVATE_PHONE_',switches=Object.freeze({MESSAGES:'REGAL_PRIVATE_PHONE_MESSAGES_ENABLED',CONTACTS:'REGAL_PRIVATE_PHONE_CONTACTS_ENABLED'}),kinds=Object.keys(switches);
// Keep actual switch names literal so the release manifest scanner can
// verify every server-side gameplay switch has an explicit false/true state.
const allowed=new Set(['REGAL_AUTH_ENABLED','REGAL_APPEARANCE_ENABLED','REGAL_PHONE_PREVIEW_ENABLED',...Object.values(switches)]);
function options(env,config){
 try{
  if(!env||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_PHONE_PREVIEW_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||config?.port!==22205)return null;
  if(Object.keys(env).some(k=>/^REGAL_.*_ENABLED$/i.test(k)&&!allowed.has(k)&&env[k]!==undefined&&env[k]!==''&&env[k]!=='0'))return null;
  const selected=kinds.filter(k=>env[switches[k]]==='1');if(!selected.length)return null;
  if(kinds.some(k=>![undefined,'','0','1'].includes(env[switches[k]])))return null;
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  let owner,id;
  for(const kind of selected){
   const p=prefix+kind+'_',o=env[p+'TEST_OWNER'],i=env[p+'TEST_CHARACTER'];
   if(env[p+'NATIVE_ACCEPTED']!=='1'||typeof o!=='string'||!/^account:[1-9][0-9]{0,18}$/.test(o)||/\s/.test(o)||BigInt(o.slice(8))>9223372036854775807n||typeof i!=='string'||/\s/.test(i)||characterId(i)!==i)return null;
   if(owner!==undefined&&(owner!==o||id!==i))return null;owner=o;id=i;
  }
  return Object.freeze({messages:selected.includes('MESSAGES'),contacts:selected.includes('CONTACTS'),allows:s=>s?.owner===owner&&s.characterId===id});
 }catch(_){return null;}
}
module.exports={options};
