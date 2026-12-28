'use strict';

const fs=require('fs');
const path=require('path');
const {prepareOwnership,recordInTransaction}=require('./ownership');
const {prepareCash,applyInTransaction}=require('../economy/cash');
const {interactionOrigin,isWithin}=require('../inventory/world-proximity');
const valid=input=>input&&typeof input.owner==='string'&&input.owner.length>=1&&input.owner.length<=128&&
  typeof input.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(input.characterId)&&Number(input.characterId)<=2147483647&&
  typeof input.orderKey==='string'&&/^purchase:[a-zA-Z0-9_.:-]{1,87}$/.test(input.orderKey)&&
  typeof input.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(input.model)&&
  typeof input.expectedPrice==='string'&&/^[1-9][0-9]{0,15}$/.test(input.expectedPrice)&&
  BigInt(input.expectedPrice)<=9007199254740991n;
async function preparePurchase(c){
  await prepareOwnership(c);
  await prepareCash(c);
  for(const [version,file] of [[48,'048_vehicle_purchase.sql'],[56,'056_dealer_receipt_ack.sql']]){
    const sql=fs.readFileSync(path.join(__dirname,file),'utf8');
    await c.tx(async t=>{
      await t.query('SELECT pg_advisory_xact_lock(756721,1)');
      if((await t.query('SELECT version FROM regal_migrations WHERE version=$1',[version])).rows.length)return;
      for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
      await t.query('INSERT INTO regal_migrations(version) VALUES($1)',[version]);
    });
  }
}
async function listOffers(c,models){
  const scoped=models!==undefined;
  if(scoped&&(!Array.isArray(models)||models.length<1||models.length>25||new Set(models).size!==models.length||[...models].some(m=>typeof m!=='string'||!/^[a-z][a-z0-9_]{0,31}$/.test(m))))return [];
  return (await c.query('SELECT o.model_key AS model,k.label,o.price::text AS price FROM regal_vehicle_offers o '+
    'JOIN regal_vehicle_catalog k ON k.model_key=o.model_key '+(scoped?'WHERE o.model_key=ANY($1::text[]) ':'')+'ORDER BY o.model_key',scoped?[models]:[])).rows;
}
function receipt(row){
  return {vehicle:{id:row.vehicleId,model:row.model,label:row.label},price:row.price,balanceAfter:row.balanceAfter};
}
const dealerOrder=/^purchase:dealer:[0-9a-f]{32}$/;
const validIdentity=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
const validQuote=q=>typeof q==='string'&&/^[0-9a-f]{32}$/.test(q);
class PurchaseConflict extends Error {}
class PurchaseAccessLost extends Error {}
// Only trusted server code may call this service. The server assigns the
// order key; expectedPrice compares a quote and never determines the debit.
async function purchaseWithGuard(c,input,authorized){
  if(!valid(input))return {code:'invalid'};
  if(!authorized())return {code:'position'};
  const requireAccess=()=>{if(!authorized())throw new PurchaseAccessLost();};
  const {owner,characterId,orderKey,model,expectedPrice}=input;
  try{
    // Reuse the synchronous guard at submission, not only after each SQL.
    // The native scope can be revoked after this callback and before COMMIT.
    return await c.tx(async t=>{
      if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,characterId])).rows[0])return {code:'denied'};
      requireAccess();
      const previous=(await t.query('SELECT character_id::text AS "characterId",vehicle_id::text AS "vehicleId",'+
        'model_key AS model,label,price::text AS price,balance_after::text AS "balanceAfter" FROM regal_vehicle_purchases WHERE order_key=$1',[orderKey])).rows[0];
      requireAccess();
      if(previous)return previous.characterId===characterId&&previous.model===model&&previous.price===expectedPrice?
        {code:'replayed',receipt:receipt(previous)}:{code:'conflict'};
      // Even if a second process created a quote before the previous commit,
      // the same character row lock serializes the durable receipt gate.
      if(dealerOrder.test(orderKey)){
        const recovery=await readPendingDealerReceipt(t,owner,characterId);requireAccess();
        if(recovery.code!=='none')return {code:recovery.code==='pendingReceipt'?'recoveryRequired':'denied'};
      }
      const offer=(await t.query('SELECT price::text AS price FROM regal_vehicle_offers WHERE model_key=$1 FOR SHARE',[model])).rows[0];
      requireAccess();
      if(!offer)return {code:'unavailable'};
      if(offer.price!==expectedPrice)return {code:'priceChanged'};
      const paid=await applyInTransaction(t,{owner,characterId,operationKey:orderKey,source:'vehicle:purchase',delta:'-'+offer.price});
      requireAccess();
      if(paid.code==='insufficient')return {code:'insufficient'};
      if(paid.code!=='applied')return {code:'conflict'};
      const acquired=await recordInTransaction(t,{owner,characterId,acquisitionKey:orderKey,model});
      // A replay of an unrelated pre-existing acquisition is not a purchase.
      // Throw instead of returning to roll back the debit and ledger receipt.
      requireAccess();
      if(acquired.code!=='recorded')throw new PurchaseConflict();
      const row={vehicleId:acquired.vehicle.id,model,label:acquired.vehicle.label,price:offer.price,balanceAfter:paid.receipt.balanceAfter};
      const recorded=await t.query('INSERT INTO regal_vehicle_purchases(order_key,character_id,vehicle_id,model_key,label,price,balance_after) '+
        'VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING order_key',
        [orderKey,characterId,row.vehicleId,model,row.label,row.price,row.balanceAfter]);
      requireAccess();
      if(!recorded.rows[0])throw new PurchaseConflict();
      return {code:'purchased',receipt:receipt(row)};
    },requireAccess);
  }catch(error){
    if(error instanceof PurchaseAccessLost)return {code:'position'};
    if(error instanceof PurchaseConflict)return {code:'conflict'};
    throw error;
  }
}
// Existing trusted administrative/domain callers keep the original contract.
function purchase(c,input){return purchaseWithGuard(c,input,()=>true);}
// Future game adapter must supply a server-owned point and a resolver which
// returns the current authenticated native player, or null, never client data.
function purchaseAt(c,input,point,current){
  if(!valid(input)||!point||typeof current!=='function')return Promise.resolve({code:'invalid'});
  const target={x:point.x,y:point.y,z:point.z,dimension:point.dimension};
  if(![target.x,target.y,target.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)||!isWithin(target,target,1))
    return Promise.resolve({code:'invalid'});
  return purchaseWithGuard(c,input,()=>{
    try{return isWithin(interactionOrigin(current()),target,4);}catch(_){return false;}
  });
}
// Read-only settlement scoped to a server-issued dealer quote. No catalog,
// debit, inventory/vehicle lock, migration or position requirement here.
async function readDealerReceipt(c,owner,characterId,quoteId){
  if(!validIdentity(owner,characterId)||!validQuote(quoteId))return null;
  const row=(await c.query('SELECT p.vehicle_id::text AS "vehicleId",p.model_key AS model,p.label,p.price::text AS price,p.balance_after::text AS "balanceAfter" FROM regal_vehicle_purchases p '+
    'JOIN regal_characters ch ON ch.id=p.character_id WHERE p.order_key=$1 AND ch.owner_id=$2 AND p.character_id=$3',['purchase:dealer:'+quoteId,owner,characterId])).rows[0];
  return row?receipt(row):null;
}
// The oldest unacknowledged, confirmed dealer receipt is discoverable without
// knowing any local token. Empty is authoritative only for an owned character;
// a concurrent purchase may still commit later, so purchase itself rechecks.
async function readPendingDealerReceipt(c,owner,characterId){
  if(!validIdentity(owner,characterId))return {code:'denied'};
  const row=(await c.query('SELECT p.order_key AS "orderKey",p.vehicle_id::text AS "vehicleId",p.model_key AS model,p.label,p.price::text AS price,p.balance_after::text AS "balanceAfter" FROM regal_characters ch '+
    'LEFT JOIN LATERAL (SELECT order_key,vehicle_id,model_key,label,price,balance_after FROM regal_vehicle_purchases '+
    "WHERE character_id=ch.id AND dealer_acknowledged_at IS NULL AND order_key ~ '^purchase:dealer:[0-9a-f]{32}$' ORDER BY purchased_at,vehicle_id LIMIT 1) p ON TRUE "+
    'WHERE ch.owner_id=$1 AND ch.id=$2',[owner,characterId])).rows[0];
  if(!row)return {code:'denied'};
  return row.orderKey===null?{code:'none'}:{code:'pendingReceipt',quoteId:row.orderKey.slice(16),receipt:receipt(row)};
}
// Deliberate acknowledgement of a receipt already shown to the selected
// owner; only receipt visibility changes. Not a debit, vehicle grant or refund.
async function acknowledgeDealerReceipt(c,owner,characterId,quoteId,current){
  if(!validIdentity(owner,characterId)||!validQuote(quoteId)||typeof current!=='function')return {code:'invalid'};
  const authorized=()=>{try{return !!current();}catch(_){return false;}};
  const requireAccess=()=>{if(!authorized())throw new PurchaseAccessLost();};
  if(!authorized())return {code:'denied'};
  try{return await c.tx(async t=>{
    if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,characterId])).rows[0])return {code:'denied'};
    requireAccess();
    const key='purchase:dealer:'+quoteId;
    const row=(await t.query('SELECT dealer_acknowledged_at AS acknowledged FROM regal_vehicle_purchases WHERE character_id=$1 AND order_key=$2',[characterId,key])).rows[0];
    requireAccess();if(!row)return {code:'denied'};
    if(row.acknowledged===null){
      const updated=await t.query('UPDATE regal_vehicle_purchases SET dealer_acknowledged_at=now() WHERE character_id=$1 AND order_key=$2 AND dealer_acknowledged_at IS NULL RETURNING order_key',[characterId,key]);
      requireAccess();if(!updated.rows[0])throw new PurchaseConflict();
    }
    return {code:'acknowledged'};
  },requireAccess);}catch(_){return {code:'unknown'};}
}
module.exports={preparePurchase,listOffers,purchase,purchaseAt,readDealerReceipt,readPendingDealerReceipt,acknowledgeDealerReceipt};
