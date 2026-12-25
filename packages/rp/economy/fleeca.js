'use strict';

const fs=require('fs');
const path=require('path');
const {prepareCash,applyInTransaction}=require('./cash');
const MAX=9007199254740991n;
const identity=p=>p&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&
  typeof p.characterId==='string'&&/^[1-9][0-9]{0,9}$/.test(p.characterId)&&!/\s/.test(p.characterId)&&Number(p.characterId)<=2147483647;
const key=(v,prefix)=>typeof v==='string'&&v.startsWith(prefix)&&
  /^[a-zA-Z0-9_.:-]{1,86}$/.test(v.slice(prefix.length))&&!/\s/.test(v);
const validOpen=p=>identity(p)&&key(p.operationKey,'bank:open:')&&typeof p.branchId==='string'&&
  /^[a-z][a-z0-9_.:-]{0,47}$/.test(p.branchId)&&!/\s/.test(p.branchId);
const validMove=p=>identity(p)&&key(p.operationKey,'bank:cash:')&&['deposit','withdraw'].includes(p.kind)&&
  typeof p.amount==='string'&&/^[1-9][0-9]{0,15}$/.test(p.amount)&&!/\s/.test(p.amount)&&BigInt(p.amount)<=MAX;
const scope=p=>({owner:p.owner,characterId:p.characterId});

async function prepareFleeca(c){
  await prepareCash(c);
  const sql=fs.readFileSync(path.join(__dirname,'059_fleeca_accounts.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=59')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(59)');
  });
}
async function readAccount(c,p){
  if(!identity(p))return null;
  const row=(await c.query('SELECT a.account_number::text AS "accountNumber",a.balance::text AS balance FROM regal_characters ch '+
    'LEFT JOIN regal_bank_accounts a ON a.character_id=ch.id WHERE ch.owner_id=$1 AND ch.id=$2',[p.owner,p.characterId])).rows[0];
  return !row?null:row.accountNumber===null?{kind:'unopened'}:{kind:'account',accountNumber:row.accountNumber,balance:row.balance};
}
async function lockCharacter(t,p){
  return !!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[p.owner,p.characterId])).rows[0];
}
async function lockedAccount(t,p){
  return (await t.query('SELECT account_number::text AS "accountNumber",balance::text AS balance FROM regal_bank_accounts WHERE character_id=$1 FOR UPDATE',[p.characterId])).rows[0];
}
async function opening(t,k){
  return (await t.query('SELECT account_number::text AS "accountNumber",character_id::text AS "characterId",branch_id AS "branchId" FROM regal_bank_accounts WHERE opening_key=$1',[k])).rows[0];
}
const replayOpening=(row,p)=>row.characterId===p.characterId&&row.branchId===p.branchId?
  {code:'replayed',accountNumber:row.accountNumber}:{code:'conflict'};
// Internal provisioning only. The future branch NPC adapter must bind an
// authenticated selected identity, approved opening tariff/fee and live branch
// context in the SAME transaction. Never expose a free/open command or call
// this from ATM, phone, boot, read or client requests without those checks.
async function openInTransaction(t,input){
  if(!validOpen(input))return {code:'invalid'};
  const p={...scope(input),branchId:input.branchId,operationKey:input.operationKey};
  if(!await lockCharacter(t,p))return {code:'denied'};
  let prev=await opening(t,p.operationKey);
  if(prev)return replayOpening(prev,p);
  const account=await lockedAccount(t,p);
  if(account)return {code:'exists',accountNumber:account.accountNumber};
  // Transactional counter, not nextval: a failed/replayed opening does not
  // consume the next number. All new accounts serialize on this short lock.
  const counter=(await t.query('SELECT last_number::text AS last FROM regal_bank_counter WHERE singleton=true FOR UPDATE')).rows[0];
  if(!counter)throw Error('Bank number counter missing');
  prev=await opening(t,p.operationKey);if(prev)return replayOpening(prev,p);
  if(counter.last==='9223372036854775807')return {code:'capacity'};
  const next=(await t.query('UPDATE regal_bank_counter SET last_number=last_number+1 WHERE singleton=true RETURNING last_number::text AS number')).rows[0];
  if(!next)throw Error('Bank number counter missing');
  await t.query('INSERT INTO regal_bank_accounts(account_number,character_id,opening_key,branch_id) VALUES($1::bigint,$2,$3,$4)',
    [next.number,p.characterId,p.operationKey,p.branchId]);
  return {code:'opened',accountNumber:next.number};
}
async function openAccount(c,input){
  if(!validOpen(input))return {code:'invalid'};
  const p={...scope(input),branchId:input.branchId,operationKey:input.operationKey};
  return c.tx(t=>openInTransaction(t,p));
}
async function previousMove(t,key){
  return (await t.query('SELECT b.character_id::text AS "characterId",b.account_number::text AS "accountNumber",b.kind,b.amount::text AS amount,'+
    'b.bank_after::text AS "bankAfter",l.balance_after::text AS "cashAfter" FROM regal_bank_ledger b JOIN regal_cash_ledger l '+
    "ON l.operation_key=b.operation_key AND l.character_id=b.character_id AND l.source='bank:'||b.kind "+
    "AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END WHERE b.operation_key=$1",[key])).rows[0];
}
function replayMove(row,p,account){
  if(row.characterId!==p.characterId||row.accountNumber!==account.accountNumber||row.kind!==p.kind||row.amount!==p.amount)return {code:'conflict'};
  const {kind,amount,accountNumber,bankAfter,cashAfter}=row;
  return {code:'replayed',receipt:{kind,amount,accountNumber,bankAfter,cashAfter}};
}
// No arbitrary bank credit/debit API. This service moves existing game cash
// and bank funds together. Future adapters must check real access/tariff,
// quote/limits and native session around awaits before enabling gameplay.
async function moveCash(c,input){
  if(!validMove(input))return {code:'invalid'};
  const p={...scope(input),operationKey:input.operationKey,kind:input.kind,amount:input.amount};
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);
    if(!account)return {code:'unopened'};
    const prev=await previousMove(t,p.operationKey);if(prev)return replayMove(prev,p,account);
    const amount=BigInt(p.amount),deposit=p.kind==='deposit';
    const next=BigInt(account.balance)+(deposit?amount:-amount);
    if(next<0n)return {code:'insufficient'};
    if(next>MAX)return {code:'overflow'};
    const cash=await applyInTransaction(t,{...scope(p),operationKey:p.operationKey,
      source:'bank:'+p.kind,delta:deposit?'-'+p.amount:p.amount});
    if(['insufficient','overflow'].includes(cash.code))return {code:cash.code};
    if(cash.code!=='applied')return {code:'conflict'}; // orphan/collision is not permission to move bank funds
    const bankAfter=next.toString();
    await t.query('INSERT INTO regal_bank_ledger(operation_key,account_number,character_id,kind,amount,bank_after) VALUES($1,$2::bigint,$3,$4,$5::bigint,$6::bigint)',
      [p.operationKey,account.accountNumber,p.characterId,p.kind,p.amount,bankAfter]);
    if(!(await t.query('UPDATE regal_bank_accounts SET balance=$2::bigint WHERE account_number=$1::bigint RETURNING account_number',[account.accountNumber,bankAfter])).rows[0])
      throw Error('Bank account lost inside cash movement transaction');
    return {code:'applied',receipt:{kind:p.kind,amount:p.amount,accountNumber:account.accountNumber,bankAfter,cashAfter:cash.receipt.balanceAfter}};
  });
}
module.exports={prepareFleeca,readAccount,openAccount,openInTransaction,moveCash};
