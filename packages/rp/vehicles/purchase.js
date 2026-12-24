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
  const sql=fs.readFileSync(path.join(__dirname,'048_vehicle_purchase.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=48')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(48)');
  });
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
    return await c.tx(async t=>{
      if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,characterId])).rows[0])return {code:'denied'};
      requireAccess();
      const previous=(await t.query('SELECT character_id::text AS "characterId",vehicle_id::text AS "vehicleId",'+
        'model_key AS model,label,price::text AS price,balance_after::text AS "balanceAfter" FROM regal_vehicle_purchases WHERE order_key=$1',[orderKey])).rows[0];
      requireAccess();
      if(previous)return previous.characterId===characterId&&previous.model===model&&previous.price===expectedPrice?
        {code:'replayed',receipt:receipt(previous)}:{code:'conflict'};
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
    });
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
  if(typeof owner!=='string'||!owner.length||owner.length>128||typeof characterId!=='string'||!/^[1-9][0-9]{0,9}$/.test(characterId)||Number(characterId)>2147483647||typeof quoteId!=='string'||!/^[0-9a-f]{32}$/.test(quoteId))return null;
  const row=(await c.query('SELECT p.vehicle_id::text AS "vehicleId",p.model_key AS model,p.label,p.price::text AS price,p.balance_after::text AS "balanceAfter" FROM regal_vehicle_purchases p '+
    'JOIN regal_characters ch ON ch.id=p.character_id WHERE p.order_key=$1 AND ch.owner_id=$2 AND p.character_id=$3',['purchase:dealer:'+quoteId,owner,characterId])).rows[0];
  return row?receipt(row):null;
}
module.exports={preparePurchase,listOffers,purchase,purchaseAt,readDealerReceipt};
