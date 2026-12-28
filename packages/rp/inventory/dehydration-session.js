'use strict';
// Closed consequence of the existing durable thirst mechanic: -5 native HP
// per COMPLETE living online minute at confirmed zero. No client command,
// damage on hunger (not implemented), offline catch-up or saved HP fiction.
const {testConfig,characterId}=require('../characters/domain');
const {MINUTE}=require('./water');
const DAMAGE=5,monotonic=()=>Number(process.hrtime.bigint()/1000000n);
const flags=new Set(['REGAL_AUTH_ENABLED','REGAL_APPEARANCE_ENABLED','REGAL_INVENTORY_ENABLED','REGAL_INVENTORY_MOVE_ENABLED','REGAL_THIRST_ENABLED','REGAL_THIRST_DAMAGE_ENABLED']);
function options(env,config){
 try{
  if(env?.REGAL_THIRST_DAMAGE_ENABLED!=='1'||env.REGAL_THIRST_DAMAGE_NATIVE_ACCEPTED!=='1'||env.REGAL_AUTH_ENABLED!=='1'||env.REGAL_INVENTORY_ENABLED!=='1'||env.REGAL_THIRST_ENABLED!=='1'||env.REGAL_QA_DATABASE_URL||config?.port!==22205)return null;
  if(Object.keys(env).some(k=>/^REGAL_.*_ENABLED$/i.test(k)&&!flags.has(k)&&env[k]!==undefined&&env[k]!==''&&env[k]!=='0'))return null;
  testConfig(env.REGAL_TEST_DATABASE_URL,config);
  const owner=env.REGAL_THIRST_DAMAGE_TEST_OWNER,id=env.REGAL_THIRST_DAMAGE_TEST_CHARACTER;
  if(typeof owner!=='string'||!/^account:[1-9][0-9]{0,18}$/.test(owner)||/\s/.test(owner)||BigInt(owner.slice(8))>9223372036854775807n||/\s/.test(id)||characterId(id)!==id)return null;
  return Object.freeze({allows:(o,i)=>o===owner&&i===id});
 }catch(_){return null;}
}
const validRevision=r=>typeof r==='string'&&/^[1-9][0-9]{0,18}$/.test(r)&&!/\s/.test(r)&&(r.length<19||r<='9223372036854775807');
const validHealth=h=>Number.isFinite(h)&&h>0&&h<=100;
function createTracker({player,readHydration,isCurrent,withEmptyThirst,observeHydration=()=>{},now=monotonic}={}){
 if(!player||typeof player!=='object'||[readHydration,isCurrent,withEmptyThirst,observeHydration,now].some(f=>typeof f!=='function'))throw TypeError('Invalid private dehydration tracker');
 let state=null,epoch=0,pending=false,closed=false,last=-1;
 function reset(){if(state){state=null;epoch++;}}
 function close(){closed=true;reset();epoch++;}
 function clock(){
  try{const t=now();if(!Number.isSafeInteger(t)||t<0||t<last||t>Number.MAX_SAFE_INTEGER-MINUTE){close();return null;}last=t;return t;}catch(_){close();return null;}
 }
 function zero(){
  try{if(isCurrent()!==true||!validHealth(player.health))return null;
   const a=readHydration();if(!a||a.thirst!==0||!validRevision(a.revision))return null;
   const revision=a.revision;
   if(isCurrent()!==true||!validHealth(player.health))return null;
   const b=readHydration();return b?.thirst===0&&b.revision===revision&&isCurrent()===true?revision:null;
  }catch(_){return null;}
 }
 function observe(){
  if(closed)return null;
  const t=clock(),revision=t===null?null:zero();
  if(closed||t===null||revision===null){reset();return null;}
  if(!state||state.revision!==revision){state={revision,due:t+MINUTE};epoch++;}
  return {state,t};
 }
 async function pulse(){
  const s=observe();if(!s||pending||s.t<s.state.due)return;
  const captured=s.state,span=epoch;
  pending=true;captured.due=s.t+MINUTE;
  let lost=false,attempted=false;
  function current(){
   if(lost||!pending||closed||state!==captured||epoch!==span){lost=true;return false;}
   const next=observe();if(!next||next.state!==captured||epoch!==span){lost=true;return false;}return true;
  }
  function apply(){
   if(attempted||!current())return false;
   try{
    // Official server Player.health range is 0..100. Read it again after
    // native/selection callbacks; never overwrite a contradicted sample.
    const before=player.health;
    if(!validHealth(before)||!current()||player.health!==before||!current()||player.health!==before)return false;
    const final=readHydration();
    if(final?.thirst!==0||final.revision!==captured.revision||isCurrent()!==true||closed||state!==captured||epoch!==span||!pending)return false;
    attempted=true;
    player.health=Math.max(0,before-DAMAGE);
    return true;
   }catch(_){return false;}
  }
  try{
   const next=await withEmptyThirst(captured.revision,current,apply);
   // A real native damage setter is not rolled back by PostgreSQL. Do
   // not report a receipt or retry if the scope/ack was lost.
   if(next&&current())observeHydration(next);
  }catch(_){/* Unknown result; do not retry this minute. */}
  finally{
   pending=false;
   if(!closed&&state===captured&&epoch===span){
    const t=clock();if(t!==null&&state===captured)captured.due=t+MINUTE;
   }
  }
 }
 return Object.freeze({pulse,interrupt(){reset();epoch++;},close});
}
module.exports={options,createTracker,DAMAGE};
