'use strict';
const {vehicleId}=require('./ownership');
// Closed host only: same lock order as Customs settlement. This prevents a
// registered native spawn/return from crossing an unresolved durable intent.
// This does not freeze a moving entity, authorize native installation or
// claim permanent modifications survive spawning. No default boot wiring.
function createCustomsLifecycleGate(db){
 if(typeof db?.tx!=='function')throw TypeError('Missing Customs quarantine store');
 return async (p,vehicle,action)=>{
  const denied={code:'denied'},unavailable={code:'unavailable'};
  if(!p||typeof p.owner!=='string'||!p.owner||p.owner.length>128||typeof p.characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(p.characterId)||Number(p.characterId)>2147483647||!vehicleId(p.id)||vehicle?.id!==p.id||typeof vehicle.model!=='string'||typeof action!=='function')return denied;
  try{
   return await db.tx(async t=>{
    await t.query("SET LOCAL lock_timeout = '2000ms'");
    const character=(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows;
    if(character.length!==1)return denied;
    const owned=(await t.query('SELECT model_key AS model FROM regal_owned_vehicles WHERE character_id=$1 AND id=$2::bigint FOR UPDATE',[p.characterId,p.id])).rows;
    if(owned.length!==1||owned[0].model!==vehicle.model)return denied;
    const pending=(await t.query("SELECT 1 FROM regal_customs_install_intents WHERE vehicle_id=$1::bigint AND state='pending' LIMIT 1",[p.id])).rows;
    if(pending.length)return unavailable;
    // The existing paired native action owns its in-memory generation and
    // is never retried here, including when a COMMIT acknowledgement is lost.
    return action();
   });
  }catch(_err){return unavailable;}
 };
}
module.exports={createCustomsLifecycleGate};
