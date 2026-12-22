'use strict';

const fs=require('fs');
const path=require('path');
const {migrate}=require('../characters/store');
const MAX=9007199254740991n;
const identities=(owner,id)=>typeof owner==='string'&&owner.length>=1&&owner.length<=128&&
  typeof id==='string'&&/^[1-9][0-9]{0,9}$/.test(id)&&Number(id)<=2147483647;
function valid(input){
  if(!input||!identities(input.owner,input.characterId)||
    typeof input.operationKey!=='string'||!/^[a-zA-Z0-9_.:-]{1,96}$/.test(input.operationKey)||
    typeof input.source!=='string'||!/^[a-z][a-z0-9_.:-]{0,47}$/.test(input.source)||
    typeof input.delta!=='string'||!/^-?[1-9][0-9]{0,15}$/.test(input.delta))return false;
  const n=BigInt(input.delta);
  return n>=-MAX&&n<=MAX;
}

async function prepareCash(c){
  await migrate(c);
  const sql=fs.readFileSync(path.join(__dirname,'047_cash.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=47')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(47)');
  });
}
async function readCash(c,owner,id){
  if(!identities(owner,id))return null;
  const row=(await c.query('SELECT COALESCE(b.amount,0)::text AS amount FROM regal_characters ch '+
    'LEFT JOIN regal_cash_balances b ON b.character_id=ch.id WHERE ch.owner_id=$1 AND ch.id=$2',[owner,id])).rows[0];
  return row?row.amount:null;
}
async function byKey(t,key){
  return (await t.query('SELECT character_id::text AS "characterId",source,delta::text AS delta,'+
    'balance_after::text AS "balanceAfter" FROM regal_cash_ledger WHERE operation_key=$1',[key])).rows[0];
}
function replay(row,input){
  if(!row||row.characterId!==input.characterId||row.source!==input.source||row.delta!==input.delta)return {code:'conflict'};
  return {code:'replayed',receipt:{delta:row.delta,source:row.source,balanceAfter:row.balanceAfter}};
}
// Trusted system operation only. No public game event may directly choose an
// amount, source or operation key. The caller owns a READ COMMITTED transaction
// and must roll it back if a later dependent operation fails.
async function applyInTransaction(t,input){
  if(!valid(input))return {code:'invalid'};
  const {owner,characterId,operationKey,source,delta}=input;
  const ch=(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,characterId])).rows[0];
  if(!ch)return {code:'denied'};
  const previous=await byKey(t,operationKey);
  if(previous)return replay(previous,{characterId,source,delta});
  const old=(await t.query('SELECT amount::text AS amount FROM regal_cash_balances WHERE character_id=$1 FOR UPDATE',[characterId])).rows[0];
  const next=BigInt(old?.amount??'0')+BigInt(delta);
  if(next<0n)return {code:'insufficient'};
  if(next>MAX)return {code:'overflow'};
  const balanceAfter=next.toString();
  const inserted=(await t.query('INSERT INTO regal_cash_ledger(operation_key,character_id,source,delta,balance_after) '+
    'VALUES($1,$2,$3,$4::bigint,$5::bigint) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
    [operationKey,characterId,source,delta,balanceAfter])).rows[0];
  // A concurrent globally reused key is resolved before any balance mutation.
  if(!inserted)return replay(await byKey(t,operationKey),{characterId,source,delta});
  await t.query('INSERT INTO regal_cash_balances(character_id,amount) VALUES($1,$2::bigint) '+
    'ON CONFLICT(character_id) DO UPDATE SET amount=EXCLUDED.amount',[characterId,balanceAfter]);
  return {code:'applied',receipt:{delta,source,balanceAfter}};
}
async function applyCash(c,input){return c.tx(t=>applyInTransaction(t,input));}

module.exports={prepareCash,readCash,applyCash,applyInTransaction};
