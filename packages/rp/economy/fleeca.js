'use strict';

const fs=require('fs');
const path=require('path');
const {randomBytes}=require('crypto');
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
async function executeCashMove(c,input,expectedAccount,attemptToken){
  if(!validMove(input))return {code:'invalid'};
  const p={...scope(input),operationKey:input.operationKey,kind:input.kind,amount:input.amount};
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);
    if(!account)return {code:'unopened'};
    if(expectedAccount!==undefined&&account.accountNumber!==expectedAccount)return {code:'conflict'};
    if(await cashMoveIntentsPrepared(t)){
      await t.query('SELECT pg_advisory_xact_lock(119,hashtext($1))',[p.operationKey]);
      const pending=await cashMoveIntent(t,account.accountNumber,p.operationKey);
      if(pending&&!(attemptToken&&pending.settled_key===null&&pending.attempt_token===attemptToken&&sameCashIntent(pending,input)))
        return {code:'recoveryRequired'};
      if(attemptToken&&!pending)return {code:'conflict'};
      if(attemptToken){
        const card=await readCardOpeningReceipt(t,{...scope(p),operationKey:input.openingOperationKey});
        if(!card||card.accountNumber!==account.accountNumber||card.tariff!==input.tariff||card.policyVersion!==input.openingPolicyVersion||card.initialFee!==input.initialFee)return {code:'denied'};
      }
    }else if(attemptToken)return {code:'conflict'};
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
    if(attemptToken&&!((await t.query('UPDATE regal_bank_cash_move_intents SET settled_key=operation_key WHERE operation_key=$1 AND attempt_token=$2 AND settled_key IS NULL RETURNING operation_key',[p.operationKey,attemptToken])).rows.length))
      throw Error('Cash move intent lost');
    return {code:'applied',receipt:{kind:p.kind,amount:p.amount,accountNumber:account.accountNumber,bankAfter,cashAfter:cash.receipt.balanceAfter}};
  });
}
async function moveCash(c,input){return executeCashMove(c,input);}
const validGuardedMove=p=>validMove(p)&&accountId(p.accountNumber)&&!Object.prototype.hasOwnProperty.call(p,'fee');
const guardedMoveTerms=p=>({...scope(p),accountNumber:p.accountNumber,operationKey:p.operationKey,kind:p.kind,amount:p.amount});
function liveGuard(current){try{return current()===true;}catch(_){return false;}}
// Closed principal-only transaction primitive. It is NOT proof of card
// entitlement, branch/ATM access or a fee quote. Only a future trusted
// adapter with verified current card/fee/limit terms may call it in gameplay.
// The production connection's synchronous second tx argument rechecks scope
// after this callback and immediately before submitting COMMIT.
async function moveCashAt(c,input,current){
  if(typeof current!=='function'||!validGuardedMove(input))return {code:'invalid'};
  const p=guardedMoveTerms(input),revoked=new Error('Cash movement authorization revoked');
  function check(){if(!liveGuard(current))throw revoked;}
  try{
    check();
    const result=await executeCashMove({tx:fn=>c.tx(async t=>{
      check();
      const result=await fn({query:async(...args)=>{
        check();const row=await t.query(...args);check();return row;
      }});
      check();return result;
    },check)},p,p.accountNumber);
    return liveGuard(current)?result:{code:'unknown'};
  }catch(err){
    // An actual COMMIT followed by a lost response is indistinguishable from
    // some database errors here. Only an exact historical receipt resolves it.
    return err===revoked?{code:'denied'}:{code:'unknown'};
  }
}
async function prepareCashMoveIntents(c){
  await prepareCardOpening(c);
  const sql=fs.readFileSync(path.join(__dirname,'119_fleeca_cash_move_intents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if(await cashMoveIntentsPrepared(t))return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(119)');
  });
}
async function cashMoveIntentsPrepared(t){
  return !!(await t.query('SELECT version FROM regal_migrations WHERE version=119')).rows.length;
}
async function cashMoveIntent(t,account,k){
  return (await t.query('SELECT * FROM regal_bank_cash_move_intents WHERE operation_key=$2 OR (account_number=$1 AND settled_key IS NULL) ORDER BY (account_number=$1 AND settled_key IS NULL) DESC LIMIT 1',[account,k])).rows[0];
}
const cashIntentFields=['policyVersion','entitlementProofId','tariff','openingOperationKey','openingPolicyVersion','initialFee','siteId','siteKind','fee','maxAmount','limitBasis'];
const cashIntentTerms=p=>({...guardedMoveTerms(p),...Object.fromEntries(cashIntentFields.map(k=>[k,p[k]]))});
const validCashIntent=p=>validMove(p)&&accountId(p.accountNumber)&&p.fee==='0'&&money(p.maxAmount,false)&&BigInt(p.amount)<=BigInt(p.maxAmount)&&
  p.limitBasis==='single-operation'&&['branch','atm'].includes(p.siteKind)&&policyVersion(p.siteId)&&policyVersion(p.policyVersion)&&
  policyVersion(p.entitlementProofId)&&tariffs.includes(p.tariff)&&key(p.openingOperationKey,'bank:open:')&&policyVersion(p.openingPolicyVersion)&&money(p.initialFee,false);
function sameCashIntent(row,p){
  const terms=cashIntentTerms(p);
  return Object.keys(terms).every(k=>row.terms[k]===terms[k]);
}
async function readPendingCashMoveIntent(c,p){
  if(!identity(p))return null;
  const row=(await c.query('SELECT i.terms FROM regal_bank_cash_move_intents i JOIN regal_characters ch ON ch.id=i.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND i.settled_key IS NULL',[p.owner,p.characterId])).rows[0];
  return row?row.terms:null;
}
// The caller must supply a current trusted authorization+consent guard.
// Only explicitly verified zero-fee principal movement is representable by
// the existing linked journals. No general fee debit or entitlement inferred.
async function settleCashMoveIntent(c,input,current){
  if(!validCashIntent(input)||typeof current!=='function')return {code:'invalid'};
  const p=cashIntentTerms(input);
  const reserved=await guardedIntentTx(c,current,async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);
    if(!account||account.accountNumber!==p.accountNumber)return {code:'conflict'};
    const card=await readCardOpeningReceipt(t,{...scope(p),operationKey:p.openingOperationKey});
    if(!card||card.accountNumber!==p.accountNumber||card.tariff!==p.tariff||card.policyVersion!==p.openingPolicyVersion||card.initialFee!==p.initialFee)return {code:'denied'};
    await t.query('SELECT pg_advisory_xact_lock(119,hashtext($1))',[p.operationKey]);
    const old=await cashMoveIntent(t,p.accountNumber,p.operationKey);
    if(old)return {code:'recoveryRequired'};
    if(await previousMove(t,p.operationKey))return {code:'conflict'};
    const attemptToken=randomBytes(16).toString('hex');
    await t.query('INSERT INTO regal_bank_cash_move_intents(operation_key,account_number,character_id,kind,amount,terms,attempt_token) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)',
      [p.operationKey,p.accountNumber,p.characterId,p.kind,p.amount,JSON.stringify(p),attemptToken]);
    return {code:'reserved',attemptToken};
  });
  if(reserved.code!=='reserved')return reserved;
  // Reservation committed before debit. Only this invocation holds the
  // private token; uncertain response or process restart cannot resend.
  return guardedIntentTx(c,current,async t=>{
    return executeCashMove({tx:fn=>fn(t)},p,p.accountNumber,reserved.attemptToken);
  });
}
async function recoverCashMoveIntent(c,p,current){
  if(!identity(p)||!key(p.operationKey,'bank:cash:')||typeof current!=='function')return {code:'invalid'};
  if(!liveGuard(current))return {code:'denied'};
  try{
    const row=(await c.query('SELECT i.terms FROM regal_bank_cash_move_intents i JOIN regal_characters ch ON ch.id=i.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND i.operation_key=$3 AND i.settled_key=i.operation_key',[p.owner,p.characterId,p.operationKey])).rows[0];
    if(!liveGuard(current)||!row||!validCashIntent(row.terms)||row.terms.owner!==p.owner||row.terms.characterId!==p.characterId||
      Object.prototype.hasOwnProperty.call(p,'accountNumber')&&(!validCashIntent(p)||!sameCashIntent(row,p)))return {code:'unknown'};
    const exact=await readCashMoveReceiptAt(c,guardedMoveTerms(row.terms),current);
    return liveGuard(current)&&exact.code==='settled'?{code:'settled',receipt:{...exact.receipt,fee:'0',policyVersion:row.terms.policyVersion}}:{code:'unknown'};
  }catch(_){return {code:'unknown'};}
}
// Read only the exact owner/account/key/kind/amount and actual linked cash
// counterpart. No current balance, list, free credit or receipt repair.
async function readCashMoveReceipt(c,input){
  if(!validGuardedMove(input))return null;
  const p=guardedMoveTerms(input);
  return (await c.query('SELECT b.kind,b.amount::text AS amount,b.account_number::text AS "accountNumber",'+
    'b.bank_after::text AS "bankAfter",l.balance_after::text AS "cashAfter" FROM regal_bank_ledger b '+
    'JOIN regal_bank_accounts a ON a.account_number=b.account_number AND a.character_id=b.character_id '+
    'JOIN regal_characters ch ON ch.id=b.character_id JOIN regal_cash_ledger l '+
    "ON l.operation_key=b.operation_key AND l.character_id=b.character_id AND l.source='bank:'||b.kind "+
    "AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END "+
    'WHERE ch.owner_id=$1 AND ch.id=$2 AND b.account_number=$3 AND b.operation_key=$4 AND b.kind=$5 AND b.amount=$6',
    [p.owner,p.characterId,p.accountNumber,p.operationKey,p.kind,p.amount])).rows[0]??null;
}
// Recovery does not require being at the original location; the supplied
// guard must prove a current selected identity of the exact requested owner.
async function readCashMoveReceiptAt(c,input,current){
  if(typeof current!=='function'||!validGuardedMove(input))return {code:'invalid'};
  const p=guardedMoveTerms(input);
  if(!liveGuard(current))return {code:'denied'};
  try{
    const receipt=await readCashMoveReceipt(c,p);
    return liveGuard(current)&&receipt?{code:'settled',receipt}:{code:'unknown'};
  }catch(_){return {code:'unknown'};}
}
const positiveId=(v,max)=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=max;
const accountId=v=>positiveId(v,9223372036854775807n);
const characterId=v=>positiveId(v,2147483647n);
const money=(v,zero)=>typeof v==='string'&&((zero&&v==='0')||positiveId(v,MAX));
const validTransfer=p=>identity(p)&&key(p.operationKey,'bank:transfer:')&&characterId(p.recipientCharacterId)&&
  accountId(p.recipientAccountNumber)&&money(p.amount,false)&&money(p.fee,true)&&BigInt(p.amount)+BigInt(p.fee)<=MAX;

async function prepareTransfers(c){
  await prepareFleeca(c);
  const sql=fs.readFileSync(path.join(__dirname,'060_fleeca_transfers.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=60')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(60)');
  });
}
// Explicit single recipient lookup, not a directory or account-balance API.
// Requires an owned, existing sender account. No online-presence requirement.
async function resolveRecipient(c,p,selector){
  if(!identity(p)||!selector||!((selector.kind==='account'&&accountId(selector.value))||
    (selector.kind==='character'&&characterId(selector.value))))return {code:'invalid'};
  const by=selector.kind==='account'?'a.account_number':'ch.id';
  const row=(await c.query('SELECT a.account_number::text AS "accountNumber",ch.id::text AS "characterId",'+
    "ch.first_name||' '||ch.last_name AS name FROM regal_bank_accounts a JOIN regal_characters ch ON ch.id=a.character_id "+
    'WHERE '+by+'=$3 AND ch.id<>$2 AND EXISTS(SELECT 1 FROM regal_characters sender JOIN regal_bank_accounts sa ON sa.character_id=sender.id WHERE sender.owner_id=$1 AND sender.id=$2)',
    [p.owner,p.characterId,selector.value])).rows[0];
  return row?{code:'ready',recipient:row}:{code:'unavailable'};
}
async function previousTransfer(t,k){
  return (await t.query('SELECT sender_account::text AS "senderAccount",sender_character::text AS "senderCharacter",'+
    'recipient_account::text AS "recipientAccount",recipient_character::text AS "recipientCharacter",recipient_name AS name,'+
    'amount::text AS amount,fee::text AS fee,sender_after::text AS "bankAfter" FROM regal_bank_transfers WHERE operation_key=$1',[k])).rows[0];
}
function transferReceipt(row){
  return {recipient:{accountNumber:row.recipientAccount,characterId:row.recipientCharacter,name:row.name},
    amount:row.amount,fee:row.fee,debited:(BigInt(row.amount)+BigInt(row.fee)).toString(),bankAfter:row.bankAfter};
}
function replayTransfer(row,p,sender){
  if(!row||row.senderCharacter!==p.characterId||row.senderAccount!==sender.accountNumber||
    row.recipientCharacter!==p.recipientCharacterId||row.recipientAccount!==p.recipientAccountNumber||
    row.amount!==p.amount||row.fee!==p.fee)return {code:'conflict'};
  return {code:'replayed',receipt:transferReceipt(row)};
}
// Explicit future-only usage observation. Legacy recorded_at is not a game
// clock and cannot be backfilled. These marks are always partial coverage.
const usageTick=v=>v==='0'||positiveId(v,9223372036854775807n);
const usageFields=['policyVersion','timeBasis','usageScope','periodId','startTick','endTick'];
const validUsagePeriod=w=>w&&w.usageBasis==='principal'&&
  ['policyVersion','timeBasis','usageScope','periodId'].every(k=>policyVersion(w[k]))&&
  ['startTick','endTick'].every(k=>usageTick(w[k]))&&BigInt(w.startTick)<BigInt(w.endTick);
const validUsageWindow=w=>validUsagePeriod(w)&&usageTick(w.observedTick)&&
  BigInt(w.observedTick)>=BigInt(w.startTick)&&BigInt(w.observedTick)<BigInt(w.endTick);
const sameUsage=(a,b)=>usageFields.every(k=>a[k]===b[k]);
const windowColumns='p.policy_version AS "policyVersion",p.time_basis AS "timeBasis",p.usage_scope AS "usageScope",'+
  'p.period_id AS "periodId",p.start_tick::text AS "startTick",p.end_tick::text AS "endTick"';
async function prepareTransferUsage(c){
  await prepareTransfers(c);
  const sql=fs.readFileSync(path.join(__dirname,'077_fleeca_transfer_usage.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=77')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(77)');
  });
}
async function replayTrackedTransfer(t,prev,p,sender,w){
  const result=replayTransfer(prev,p,sender);
  if(!w||result.code!=='replayed')return result;
  const mark=(await t.query('SELECT '+windowColumns+',m.observed_tick::text AS "observedTick" FROM regal_bank_transfer_usage_marks m '+
    'JOIN regal_bank_transfer_usage_periods p USING(account_number,usage_scope,period_id,start_tick,end_tick) WHERE m.operation_key=$1 AND m.account_number=$2',
    [p.operationKey,sender.accountNumber])).rows[0];
  return mark&&sameUsage(mark,w)&&mark.observedTick===w.observedTick?result:{code:'usage_conflict'};
}
// Called only after the existing numeric character/account locks. No period
// is created unless a newly applied transfer wins its unique receipt key.
async function checkUsagePeriod(t,account,w,allowEmpty=false){
  const latest=(await t.query('SELECT '+windowColumns+', (SELECT max(m.observed_tick)::text FROM regal_bank_transfer_usage_marks m '+
    'WHERE m.account_number=p.account_number AND m.usage_scope=p.usage_scope AND m.period_id=p.period_id) AS "lastTick" '+
    'FROM regal_bank_transfer_usage_periods p WHERE p.account_number=$1 AND p.usage_scope=$2 ORDER BY p.start_tick DESC LIMIT 1',
    [account,w.usageScope])).rows[0];
  if(!latest)return 'new';
  if(sameUsage(latest,w))return (latest.lastTick===null?allowEmpty:BigInt(w.observedTick)>=BigInt(latest.lastTick))?'existing':null;
  if(latest.periodId===w.periodId||latest.timeBasis!==w.timeBasis||BigInt(w.startTick)<BigInt(latest.endTick))return null;
  // Earlier period IDs never get recycled, even with a later nonoverlapping window.
  if((await t.query('SELECT 1 FROM regal_bank_transfer_usage_periods WHERE account_number=$1 AND usage_scope=$2 AND period_id=$3',
    [account,w.usageScope,w.periodId])).rows.length)return null;
  return 'new';
}
async function markTransferUsage(t,p,sender,w,period){
  if(period==='new')await t.query('INSERT INTO regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,policy_version,time_basis,start_tick,end_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [sender.accountNumber,w.usageScope,w.periodId,w.policyVersion,w.timeBasis,w.startTick,w.endTick]);
  await t.query('INSERT INTO regal_bank_transfer_usage_marks(operation_key,account_number,usage_scope,period_id,start_tick,end_tick,observed_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [p.operationKey,sender.accountNumber,w.usageScope,w.periodId,w.startTick,w.endTick,w.observedTick]);
}
// All tracked receipts in the exact window, not an as-of-clock snapshot.
// Unknown/empty/untracked window returns null, never fabricated zero usage.
async function readTrackedTransferUsage(c,p,w){
  if(!identity(p)||!validUsagePeriod(w))return null;
  const row=(await c.query('SELECT p.account_number::text AS "accountNumber",'+windowColumns+
    ',sum(r.amount)::text AS "trackedPrincipal",count(*)::text AS "trackedCount" FROM regal_bank_transfer_usage_periods p '+
    'JOIN regal_bank_accounts a ON a.account_number=p.account_number JOIN regal_characters ch ON ch.id=a.character_id '+
    'JOIN regal_bank_transfer_usage_marks m ON m.account_number=p.account_number AND m.usage_scope=p.usage_scope AND m.period_id=p.period_id AND m.start_tick=p.start_tick AND m.end_tick=p.end_tick '+
    'JOIN regal_bank_transfers r ON r.operation_key=m.operation_key AND r.sender_account=p.account_number '+
    'WHERE ch.owner_id=$1 AND ch.id=$2 AND p.usage_scope=$3 AND p.period_id=$4 AND p.policy_version=$5 AND p.time_basis=$6 AND p.start_tick=$7 AND p.end_tick=$8 '+
    'GROUP BY p.account_number,p.usage_scope,p.period_id,p.policy_version,p.time_basis,p.start_tick,p.end_tick',
    [p.owner,p.characterId,w.usageScope,w.periodId,w.policyVersion,w.timeBasis,w.startTick,w.endTick])).rows[0];
  return row?{coverage:'partial',usageBasis:'principal',...row}:null;
}
// One explicitly enrolled future period per account. No actual clock, fee,
// card rights or enrollment is inferred from previously tracked receipts.
async function prepareManagedTransferUsage(c){
  await prepareTransferUsage(c);
  const sql=fs.readFileSync(path.join(__dirname,'080_fleeca_managed_usage.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=80')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(80)');
  });
}
const managedColumns=windowColumns+',e.baseline_count::text AS "baselineCount",e.baseline_principal::text AS "baselinePrincipal",'+
  'e.closed_tick::text AS "closedTick",e.closed_count::text AS "closedCount",e.closed_principal::text AS "closedPrincipal"';
const managedJoin=' FROM regal_bank_managed_usage e JOIN regal_bank_transfer_usage_periods p USING(account_number,usage_scope,period_id,start_tick,end_tick) ';
const totalsSql='SELECT count(*)::text AS count,COALESCE(sum(amount),0)::text AS principal FROM regal_bank_transfers WHERE sender_account=$1';
async function managedEnrollment(t,account){
  return (await t.query('SELECT '+managedColumns+managedJoin+'WHERE e.account_number=$1 ORDER BY e.start_tick DESC LIMIT 1',[account])).rows[0];
}
async function managedSnapshot(c,p,w){
  // One SQL statement for both aggregates and enrollment, not a pair of
  // reads that could observe different committed transfers.
  return (await c.query('SELECT e.account_number::text AS "accountNumber",'+managedColumns+
    ',total.count::text AS "totalCount",total.principal::text AS "totalPrincipal",marks.count::text AS "trackedCount",marks.principal::text AS "trackedPrincipal"'+managedJoin+
    'JOIN regal_bank_accounts a ON a.account_number=e.account_number JOIN regal_characters ch ON ch.id=a.character_id '+
    'CROSS JOIN LATERAL (SELECT count(*) AS count,COALESCE(sum(amount),0) AS principal FROM regal_bank_transfers WHERE sender_account=e.account_number) total '+
    'CROSS JOIN LATERAL (SELECT count(*) AS count,COALESCE(sum(r.amount),0) AS principal FROM regal_bank_transfer_usage_marks m '+
    'JOIN regal_bank_transfers r ON r.operation_key=m.operation_key AND r.sender_account=m.account_number WHERE m.account_number=e.account_number AND m.usage_scope=e.usage_scope AND m.period_id=e.period_id) marks '+
    'WHERE ch.owner_id=$1 AND ch.id=$2 AND e.usage_scope=$3 AND e.period_id=$4',[p.owner,p.characterId,w.usageScope,w.periodId])).rows[0];
}
function managedProof(row){
  const count=row.closedTick===null?row.totalCount:row.closedCount,principal=row.closedTick===null?row.totalPrincipal:row.closedPrincipal;
  return BigInt(count)-BigInt(row.baselineCount)===BigInt(row.trackedCount)&&BigInt(principal)-BigInt(row.baselinePrincipal)===BigInt(row.trackedPrincipal);
}
async function enrollManagedTransferUsage(c,p,w){
  if(!identity(p)||!validUsageWindow(w)||w.observedTick!==w.startTick)return {code:'invalid'};
  p=scope(p);w=Object.fromEntries([...usageFields,'observedTick'].map(k=>[k,w[k]]));
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);if(!account)return {code:'unopened'};
    const exact=await managedSnapshot(t,p,w);
    if(exact){
      const root=(await t.query('SELECT '+windowColumns+managedJoin+'WHERE e.account_number=$1 ORDER BY e.start_tick ASC LIMIT 1',[account.accountNumber])).rows[0];
      return root&&sameUsage(root,w)&&sameUsage(exact,w)&&managedProof(exact)?{code:'replayed'}:{code:'conflict'};
    }
    const old=await managedEnrollment(t,account.accountNumber);
    if(old)return {code:'conflict'};
    if(await checkUsagePeriod(t,account.accountNumber,w)!=='new')return {code:'conflict'};
    const baseline=(await t.query(totalsSql,[account.accountNumber])).rows[0];
    await t.query('INSERT INTO regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,policy_version,time_basis,start_tick,end_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [account.accountNumber,w.usageScope,w.periodId,w.policyVersion,w.timeBasis,w.startTick,w.endTick]);
    await t.query('INSERT INTO regal_bank_managed_usage(account_number,usage_scope,period_id,start_tick,end_tick,baseline_count,baseline_principal) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [account.accountNumber,w.usageScope,w.periodId,w.startTick,w.endTick,baseline.count,baseline.principal]);
    return {code:'enrolled'};
  });
}
async function readManagedTransferUsage(c,p,w){
  if(!identity(p)||!validUsagePeriod(w))return null;
  const row=await managedSnapshot(c,p,w);
  if(!row||!sameUsage(row,w)||!managedProof(row))return null;
  return {coverage:'managed-since-enrollment',clockVerified:false,settlementAllowed:false,status:row.closedTick===null?'active':'closed',
    accountNumber:row.accountNumber,...Object.fromEntries(usageFields.map(k=>[k,row[k]])),usageBasis:'principal',
    baselineCount:row.baselineCount,baselinePrincipal:row.baselinePrincipal,trackedCount:row.trackedCount,trackedPrincipal:row.trackedPrincipal};
}
async function closeManagedTransferUsage(c,p,w){
  if(!identity(p)||!validUsagePeriod(w)||w.observedTick!==w.endTick)return {code:'invalid'};
  p=scope(p);w=Object.fromEntries(usageFields.map(k=>[k,w[k]]));
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);if(!account)return {code:'unopened'};
    const row=await managedSnapshot(t,p,w);
    if(!row||!sameUsage(row,w)||!managedProof(row))return {code:'conflict'};
    if(row.closedTick!==null)return {code:'replayed'};
    await t.query('UPDATE regal_bank_managed_usage SET closed_tick=end_tick,closed_count=$2,closed_principal=$3 WHERE account_number=$1 AND usage_scope=$4 AND period_id=$5',
      [account.accountNumber,row.totalCount,row.totalPrincipal,w.usageScope,w.periodId]);
    return {code:'closed'};
  });
}
// Explicit durable renewal only. Existing migration 80 rows become roots
// untouched; old closed proof remains addressable by its original identity.
async function prepareRenewableManagedTransferUsage(c){
  await prepareManagedTransferUsage(c);
  const sql=fs.readFileSync(path.join(__dirname,'083_fleeca_managed_renewal.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=83')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(83)');
  });
}
async function renewManagedTransferUsage(c,p,previous,next){
  if(!identity(p)||!validUsagePeriod(previous)||!validUsageWindow(next)||next.observedTick!==next.startTick||
    previous.timeBasis!==next.timeBasis||previous.usageScope!==next.usageScope||
    previous.endTick!==next.startTick||previous.periodId===next.periodId)return {code:'invalid'};
  p=scope(p);previous=Object.fromEntries(usageFields.map(k=>[k,previous[k]]));
  next=Object.fromEntries([...usageFields,'observedTick'].map(k=>[k,next[k]]));
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const account=await lockedAccount(t,p);if(!account)return {code:'unopened'};
    const prior=await managedSnapshot(t,p,previous);
    if(!prior||!sameUsage(prior,previous)||prior.closedTick===null||!managedProof(prior))return {code:'conflict'};
    const existing=await managedSnapshot(t,p,next);
    if(existing){
      const link=(await t.query('SELECT predecessor_period_id AS predecessor FROM regal_bank_managed_usage WHERE account_number=$1 AND usage_scope=$2 AND period_id=$3',
        [account.accountNumber,next.usageScope,next.periodId])).rows[0];
      return sameUsage(existing,next)&&managedProof(existing)&&link&&link.predecessor===previous.periodId?{code:'replayed'}:{code:'conflict'};
    }
    const latest=await managedEnrollment(t,account.accountNumber);
    if(!latest||!sameUsage(latest,previous)||latest.closedTick===null||
      await checkUsagePeriod(t,account.accountNumber,next)!=='new')return {code:'conflict'};
    const baseline=(await t.query(totalsSql,[account.accountNumber])).rows[0];
    await t.query('INSERT INTO regal_bank_transfer_usage_periods(account_number,usage_scope,period_id,policy_version,time_basis,start_tick,end_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [account.accountNumber,next.usageScope,next.periodId,next.policyVersion,next.timeBasis,next.startTick,next.endTick]);
    await t.query('INSERT INTO regal_bank_managed_usage(account_number,usage_scope,period_id,start_tick,end_tick,baseline_count,baseline_principal,predecessor_period_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [account.accountNumber,next.usageScope,next.periodId,next.startTick,next.endTick,baseline.count,baseline.principal,previous.periodId]);
    return {code:'renewed'};
  });
}
async function managedTransferGuard(t,sender,w){
  // Legacy schema and unenrolled accounts retain their exact existing path.
  if(!(await t.query('SELECT version FROM regal_migrations WHERE version=80')).rows.length)return 'unmanaged';
  const e=await managedEnrollment(t,sender.accountNumber);
  if(!e)return 'unmanaged';
  if(e.closedTick!==null)return w&&sameUsage(e,w)?'usage_conflict':'unmanaged';
  if(!w)return 'usage_required';
  return sameUsage(e,w)?'managed':'usage_conflict';
}
// Internal trusted quotation only: the native adapter must bind the resolved
// recipient, exact amount and explicit current tariff/fee to the selected
// session and consent. No guessed zero fee, remote invocation or free credit.
async function executeTransfer(c,input,tracking,expectedSenderAccount,intentToken){
  if(!validTransfer(input)||tracking!==undefined&&!validUsageWindow(tracking))return {code:'invalid'};
  const w=tracking===undefined?null:Object.fromEntries([...usageFields,'observedTick'].map(k=>[k,tracking[k]]));
  const p={...scope(input),operationKey:input.operationKey,recipientCharacterId:input.recipientCharacterId,
    recipientAccountNumber:input.recipientAccountNumber,amount:input.amount,fee:input.fee};
  return c.tx(async t=>{
    const owned=await readAccount(t,p);
    if(!owned)return {code:'denied'};
    if(owned.kind==='unopened')return {code:'unopened'};
    // Acquire every character row in numeric order BEFORE any account locks.
    // This also agrees with single-character deposit/withdraw/opening order.
    const ids=[...new Set([p.characterId,p.recipientCharacterId])].sort((a,b)=>Number(a)-Number(b));
    const chars=new Map(),accounts=new Map();
    for(const id of ids){
      const row=(await t.query("SELECT owner_id AS owner,first_name||' '||last_name AS name FROM regal_characters WHERE id=$1 FOR UPDATE",[id])).rows[0];
      if(row)chars.set(id,row);
    }
    if(!chars.has(p.characterId)||chars.get(p.characterId).owner!==p.owner)return {code:'denied'};
    for(const id of ids)accounts.set(id,await lockedAccount(t,{characterId:id}));
    const sender=accounts.get(p.characterId),recipient=accounts.get(p.recipientCharacterId);
    if(!sender)return {code:'unopened'};
    if(expectedSenderAccount!==undefined&&sender.accountNumber!==expectedSenderAccount)return {code:'conflict'};
    if(await transferIntentsPrepared(t)){
      await lockTransferKey(t,p.operationKey);
      const pending=await transferIntent(t,sender.accountNumber,p.operationKey);
      if(pending&&!(intentToken&&pending.state==='attempting'&&pending.attempt_token===intentToken&&
          sameTransferIntent(pending,{...p,senderAccountNumber:sender.accountNumber},tracking)))
        return {code:'recoveryRequired'};
      if(intentToken&&!pending)return {code:'conflict'};
    }else if(intentToken)return {code:'conflict'};
    const prev=await previousTransfer(t,p.operationKey);if(prev)return replayTrackedTransfer(t,prev,p,sender,w);
    if(p.characterId===p.recipientCharacterId||!recipient||recipient.accountNumber!==p.recipientAccountNumber||
      !chars.has(p.recipientCharacterId))return {code:'unavailable'};
    const debit=BigInt(p.amount)+BigInt(p.fee),after=BigInt(sender.balance)-debit,
      recipientAfter=BigInt(recipient.balance)+BigInt(p.amount);
    if(after<0n)return {code:'insufficient'};
    if(recipientAfter>MAX)return {code:'overflow'};
    const managed=await managedTransferGuard(t,sender,w);
    if(managed==='usage_required'||managed==='usage_conflict')return {code:managed};
    const period=w?await checkUsagePeriod(t,sender.accountNumber,w,managed==='managed'):null;
    if(w&&!period)return {code:'usage_conflict'};
    const row={senderAccount:sender.accountNumber,senderCharacter:p.characterId,recipientAccount:recipient.accountNumber,
      recipientCharacter:p.recipientCharacterId,name:chars.get(p.recipientCharacterId).name,amount:p.amount,fee:p.fee,bankAfter:after.toString()};
    // Receipt is the globally unique claim, including when two disjoint
    // account pairs compete for a key. Losing insert cannot change balances.
    const inserted=(await t.query('INSERT INTO regal_bank_transfers(operation_key,sender_account,sender_character,recipient_account,recipient_character,'+
      'recipient_name,amount,fee,sender_after,recipient_after) VALUES($1,$2::bigint,$3,$4::bigint,$5,$6,$7::bigint,$8::bigint,$9::bigint,$10::bigint) '+
      'ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
      [p.operationKey,row.senderAccount,row.senderCharacter,row.recipientAccount,row.recipientCharacter,row.name,p.amount,p.fee,row.bankAfter,recipientAfter.toString()])).rows[0];
    if(!inserted)return replayTrackedTransfer(t,await previousTransfer(t,p.operationKey),p,sender,w);
    for(const [number,balance] of [[row.senderAccount,row.bankAfter],[row.recipientAccount,recipientAfter.toString()]]){
      if(!(await t.query('UPDATE regal_bank_accounts SET balance=$2::bigint WHERE account_number=$1::bigint RETURNING account_number',[number,balance])).rows[0])
        throw Error('Bank account lost inside transfer transaction');
    }
    if(w)await markTransferUsage(t,p,sender,w,period);
    if(intentToken){
      const updated=await t.query("UPDATE regal_bank_transfer_intents SET state='settled',settled_key=operation_key WHERE operation_key=$1 AND state='attempting' AND attempt_token=$2 RETURNING operation_key",[p.operationKey,intentToken]);
      if(!updated.rows.length)throw Error('Transfer intent lost');
    }
    return {code:'applied',receipt:transferReceipt(row)};
  });
}
async function transfer(c,input,tracking){return executeTransfer(c,input,tracking);}
const validGuardedTransfer=p=>validTransfer(p)&&accountId(p.senderAccountNumber);
const guardedTransferTerms=p=>({...scope(p),senderAccountNumber:p.senderAccountNumber,operationKey:p.operationKey,
  recipientCharacterId:p.recipientCharacterId,recipientAccountNumber:p.recipientAccountNumber,amount:p.amount,fee:p.fee});
const guardedTracking=w=>w===undefined?undefined:{usageBasis:'principal',...Object.fromEntries([...usageFields,'observedTick'].map(k=>[k,w[k]]))};
// Closed primitive only: a future caller must prove actual current card/site,
// recipient consent, fee/limits and authoritative quota policy if applicable.
// The explicit supplied fee is not a default or an estimate's authority.
async function guardedTransfer(c,input,current,tracking,intentToken){
  if(typeof current!=='function'||!validGuardedTransfer(input)||tracking!==undefined&&!validUsageWindow(tracking))return {code:'invalid'};
  const p=guardedTransferTerms(input),w=guardedTracking(tracking),revoked=new Error('Transfer authorization revoked');
  function check(){if(!liveGuard(current))throw revoked;}
  try{
    check();
    const result=await executeTransfer({tx:fn=>c.tx(async t=>{
      check();
      const result=await fn({query:async(...args)=>{
        check();const row=await t.query(...args);check();return row;
      }});
      check();return result;
    },check)},p,w,p.senderAccountNumber,intentToken);
    return liveGuard(current)?result:{code:'unknown'};
  }catch(err){return err===revoked?{code:'denied'}:{code:'unknown'};}
}
async function transferAt(c,input,current,tracking){
  return guardedTransfer(c,input,current,tracking);
}
async function prepareTransferIntents(c){
  await prepareTransferUsage(c);
  const sql=fs.readFileSync(path.join(__dirname,'113_fleeca_transfer_intents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if(await transferIntentsPrepared(t))return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(113)');
  });
}
async function transferIntentsPrepared(t){
  return !!(await t.query('SELECT version FROM regal_migrations WHERE version=113')).rows.length;
}
async function lockTransferKey(t,k){
  await t.query('SELECT pg_advisory_xact_lock(113,hashtext($1))',[k]);
}
async function transferIntent(t,account,k){
  return (await t.query("SELECT * FROM regal_bank_transfer_intents WHERE operation_key=$2 OR (sender_account=$1 AND state<>'settled') ORDER BY (sender_account=$1 AND state<>'settled') DESC LIMIT 1",[account,k])).rows[0];
}
const intentTransferTerms=(p,w)=>({request:guardedTransferTerms(p),tracking:guardedTracking(w)||null});
function sameTransferIntent(row,p,w){
  const v=intentTransferTerms(p,w);
  return row.operation_key===p.operationKey&&Object.keys(v.request).every(k=>row.terms.request[k]===v.request[k])&&
    (v.tracking===null?row.terms.tracking===null:row.terms.tracking&&Object.keys(v.tracking).every(k=>row.terms.tracking[k]===v.tracking[k]));
}
function validIntentTransfer(p,w,current){
  return typeof current==='function'&&validGuardedTransfer(p)&&(w===undefined||validUsageWindow(w));
}
async function guardedIntentTx(c,current,fn){
  const revoked=Error('intent revoked');
  const check=()=>{if(!liveGuard(current))throw revoked;};
  try{
    check();
    const result=await c.tx(async t=>{
      check();
      const result=await fn({query:async(...args)=>{check();const row=await t.query(...args);check();return row;}});
      check();return result;
    },check);
    return liveGuard(current)?result:{code:'unknown'};
  }catch(e){return {code:e===revoked?'denied':'unknown'};}
}
async function reserveTransferIntent(c,p,current,w){
  if(!validIntentTransfer(p,w,current))return {code:'invalid'};
  const terms=intentTransferTerms(p,w);p=terms.request;
  return guardedIntentTx(c,current,async t=>{
    const ids=[...new Set([p.characterId,p.recipientCharacterId])].sort((a,b)=>Number(a)-Number(b));
    if(ids.length!==2)return {code:'invalid'};
    for(const id of ids){
      const row=(await t.query('SELECT owner_id AS owner FROM regal_characters WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row||id===p.characterId&&row.owner!==p.owner)return {code:'denied'};
    }
    for(const id of ids){
      const row=await lockedAccount(t,{characterId:id});
      if(!row||row.accountNumber!==(id===p.characterId?p.senderAccountNumber:p.recipientAccountNumber))return {code:'conflict'};
    }
    await lockTransferKey(t,p.operationKey);
    const prev=await transferIntent(t,p.senderAccountNumber,p.operationKey);
    if(prev)return {code:prev.sender_account.toString()===p.senderAccountNumber&&prev.state!=='settled'?'recoveryRequired':'conflict'};
    if(await previousTransfer(t,p.operationKey))return {code:'conflict'};
    const attemptToken=randomBytes(16).toString('hex');
    await t.query('INSERT INTO regal_bank_transfer_intents(operation_key,sender_account,sender_character,recipient_account,recipient_character,terms,attempt_token) VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)',
      [p.operationKey,p.senderAccountNumber,p.characterId,p.recipientAccountNumber,p.recipientCharacterId,JSON.stringify(terms),attemptToken]);
    return {code:'reserved',attemptToken};
  });
}
// Claim commits before any debit; a lost claim response is also unknown.
// Only the invocation that received a positive claim can proceed to payment.
async function settleTransferIntent(c,p,token,current,w){
  if(!validIntentTransfer(p,w,current)||typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))return {code:'invalid'};
  const terms=intentTransferTerms(p,w);p=terms.request;w=terms.tracking||undefined;
  const claim=await guardedIntentTx(c,current,async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const sender=await lockedAccount(t,p);
    if(!sender||sender.accountNumber!==p.senderAccountNumber)return {code:'conflict'};
    await lockTransferKey(t,p.operationKey);
    const row=await transferIntent(t,p.senderAccountNumber,p.operationKey);
    if(!row||row.state==='settled')return {code:'conflict'};
    if(row.state!=='reserved'||row.attempt_token!==token||!sameTransferIntent(row,p,w))return {code:'recoveryRequired'};
    await t.query("UPDATE regal_bank_transfer_intents SET state='attempting' WHERE operation_key=$1",[p.operationKey]);
    return {code:'claimed'};
  });
  if(claim.code!=='claimed')return claim;
  return guardedTransfer(c,p,current,w,token);
}
async function readPendingTransferIntent(c,p){
  if(!identity(p))return null;
  const row=(await c.query("SELECT i.terms FROM regal_bank_transfer_intents i JOIN regal_characters ch ON ch.id=i.sender_character WHERE ch.owner_id=$1 AND ch.id=$2 AND i.state<>'settled'",[p.owner,p.characterId])).rows[0];
  return row?{...row.terms.request,tracking:row.terms.tracking}:null;
}
async function recoverTransferIntent(c,p,current,w){
  if(!validIntentTransfer(p,w,current))return {code:'invalid'};
  const terms=intentTransferTerms(p,w);p=terms.request;w=terms.tracking||undefined;
  if(!liveGuard(current))return {code:'denied'};
  try{
    const row=(await c.query("SELECT i.* FROM regal_bank_transfer_intents i JOIN regal_characters ch ON ch.id=i.sender_character WHERE ch.owner_id=$1 AND ch.id=$2 AND i.operation_key=$3 AND i.state='settled'",[p.owner,p.characterId,p.operationKey])).rows[0];
    if(!liveGuard(current)||!row||!sameTransferIntent(row,p,w))return {code:'unknown'};
    return readTransferReceiptAt(c,p,current,w);
  }catch(_){return {code:'unknown'};}
}
// Exact sender-scoped monetary receipt. A supplied tracking claim must match
// an actual linked usage mark; omission reads monetary history only, never
// purports to prove quota coverage. No recipient balance or owner disclosure.
async function readTransferReceipt(c,input,tracking){
  if(!validGuardedTransfer(input)||tracking!==undefined&&!validUsageWindow(tracking))return null;
  const p=guardedTransferTerms(input),w=guardedTracking(tracking);
  const params=[p.owner,p.characterId,p.senderAccountNumber,p.operationKey,p.recipientCharacterId,p.recipientAccountNumber,p.amount,p.fee];
  let sql='SELECT r.recipient_account::text AS "recipientAccount",r.recipient_character::text AS "recipientCharacter",r.recipient_name AS name,'+
    'r.amount::text AS amount,r.fee::text AS fee,r.sender_after::text AS "bankAfter" FROM regal_bank_transfers r '+
    'JOIN regal_bank_accounts a ON a.account_number=r.sender_account AND a.character_id=r.sender_character '+
    'JOIN regal_characters ch ON ch.id=r.sender_character WHERE ch.owner_id=$1 AND ch.id=$2 AND r.sender_account=$3 AND r.operation_key=$4 '+
    'AND r.recipient_character=$5 AND r.recipient_account=$6 AND r.amount=$7 AND r.fee=$8';
  if(w){
    sql+=' AND EXISTS(SELECT 1 FROM regal_bank_transfer_usage_marks m JOIN regal_bank_transfer_usage_periods p '+
      'USING(account_number,usage_scope,period_id,start_tick,end_tick) WHERE m.operation_key=r.operation_key AND m.account_number=r.sender_account '+
      'AND p.usage_scope=$9 AND p.period_id=$10 AND p.policy_version=$11 AND p.time_basis=$12 AND p.start_tick=$13 AND p.end_tick=$14 AND m.observed_tick=$15)';
    params.push(w.usageScope,w.periodId,w.policyVersion,w.timeBasis,w.startTick,w.endTick,w.observedTick);
  }
  const row=(await c.query(sql,params)).rows[0];
  return row?transferReceipt(row):null;
}
// Recovery may occur away from the original branch/ATM, but this guard must
// prove the current selected sender identity. No payment retry is performed.
async function readTransferReceiptAt(c,input,current,tracking){
  if(typeof current!=='function'||!validGuardedTransfer(input)||tracking!==undefined&&!validUsageWindow(tracking))return {code:'invalid'};
  const p=guardedTransferTerms(input),w=guardedTracking(tracking);
  if(!liveGuard(current))return {code:'denied'};
  try{
    const receipt=await readTransferReceipt(c,p,w);
    return liveGuard(current)&&receipt?{code:'settled',receipt}:{code:'unknown'};
  }catch(_){return {code:'unknown'};}
}
const tariffs=['standard','premium','luxury'];
const policyVersion=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const openingPolicies=new WeakSet();
// Trusted operator supplies an explicit approved version and all fees.
// No default prices, no config loading on boot, no quote from CEF.
function createOpeningPolicy(input){
  if(!input||!policyVersion(input.version)||!input.fees||typeof input.fees!=='object'||
    Array.isArray(input.fees)||Object.keys(input.fees).length!==tariffs.length||
    !tariffs.every(k=>Object.prototype.hasOwnProperty.call(input.fees,k)&&money(input.fees[k],false)))return null;
  const policy=Object.freeze({version:input.version,fees:Object.freeze(Object.fromEntries(tariffs.map(k=>[k,input.fees[k]])))});
  openingPolicies.add(policy);return policy;
}
function quoteOpening(policy,tariff){
  if(!openingPolicies.has(policy)||!tariffs.includes(tariff))return null;
  return {policyVersion:policy.version,tariff,initialFee:policy.fees[tariff]};
}
async function prepareCardOpening(c){
  await prepareTransfers(c);
  const sql=fs.readFileSync(path.join(__dirname,'061_fleeca_card_openings.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=61')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(61)');
  });
}
const issuanceColumns='i.account_number::text AS "accountNumber",i.tariff,i.policy_version AS "policyVersion",i.initial_fee::text AS "initialFee"';
const issuanceJoin=' FROM regal_bank_card_openings i JOIN regal_bank_accounts a ON a.account_number=i.account_number AND a.character_id=i.character_id AND a.opening_key=i.operation_key '+
  "JOIN regal_cash_ledger l ON l.operation_key=i.operation_key AND l.character_id=i.character_id AND l.source='bank:open' AND l.delta=-i.initial_fee ";
async function readInitialCard(c,p){
  if(!identity(p))return null;
  return (await c.query('SELECT '+issuanceColumns+issuanceJoin+
    'JOIN regal_characters ch ON ch.id=i.character_id WHERE ch.owner_id=$1 AND ch.id=$2',[p.owner,p.characterId])).rows[0]??null;
}
async function priorCard(t,k){
  return (await t.query('SELECT '+issuanceColumns+',i.character_id::text AS "characterId",a.branch_id AS "branchId",l.balance_after::text AS "cashAfter"'+
    issuanceJoin+'WHERE i.operation_key=$1',[k])).rows[0];
}
function replayCard(row,p){
  if(row.characterId!==p.characterId||row.branchId!==p.branchId||row.tariff!==p.tariff||
    row.policyVersion!==p.policyVersion||row.initialFee!==p.initialFee)return {code:'conflict'};
  const {accountNumber,tariff,policyVersion,initialFee,cashAfter}=row;
  return {code:'replayed',receipt:{accountNumber,tariff,policyVersion,initialFee,cashAfter}};
}
// Durable pre-debit reservation only. No timer or fee policy: exact trusted
// opening quote is retained so unknown cannot become a new payment on restart.
const intentKey=v=>typeof v==='string'&&/^bank:open:[0-9a-f]{32}$/.test(v)&&v.length===42;
const attemptKey=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const validIntent=p=>validOpen(p)&&intentKey(p.operationKey)&&tariffs.includes(p.tariff)&&policyVersion(p.policyVersion)&&money(p.initialFee,false);
const intentTerms=p=>({...scope(p),operationKey:p.operationKey,branchId:p.branchId,tariff:p.tariff,policyVersion:p.policyVersion,initialFee:p.initialFee});
const intentFields='i.operation_key AS "operationKey",i.branch_id AS "branchId",i.tariff,i.policy_version AS "policyVersion",i.initial_fee::text AS "initialFee"';
const sameIntent=(a,b)=>['operationKey','branchId','tariff','policyVersion','initialFee'].every(k=>a[k]===b[k]);
async function prepareOpeningIntents(c){
  await prepareCardOpening(c);
  const sql=fs.readFileSync(path.join(__dirname,'098_fleeca_opening_intents.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=98')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(98)');
  });
}
async function readPendingOpeningIntent(c,p){
  if(!identity(p))return null;
  return (await c.query('SELECT '+intentFields+' FROM regal_bank_opening_intents i JOIN regal_characters ch ON ch.id=i.character_id '+
    "WHERE ch.owner_id=$1 AND ch.id=$2 AND i.state='pending'",[p.owner,p.characterId])).rows[0]??null;
}
async function pendingIntent(t,p){
  return (await t.query('SELECT '+intentFields+',i.attempt_token AS "attemptToken" FROM regal_bank_opening_intents i '+
    "WHERE i.character_id=$1 AND i.state='pending'",[p.characterId])).rows[0];
}
async function reserveOpeningIntent(c,input){
  if(!validIntent(input))return {code:'invalid'};
  const p=intentTerms(input);
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const prev=await pendingIntent(t,p);
    if(prev)return {code:'recoveryRequired',operationKey:prev.operationKey};
    const account=await lockedAccount(t,p);
    if(account)return {code:'exists',accountNumber:account.accountNumber};
    if((await t.query('SELECT 1 FROM regal_bank_accounts WHERE opening_key=$1 UNION ALL SELECT 1 FROM regal_cash_ledger WHERE operation_key=$1',[p.operationKey])).rows.length)
      return {code:'conflict'};
    // Global bounded pending budget; no expiry/eviction of uncertain rows.
    await t.query('SELECT pg_advisory_xact_lock(756721,98)');
    if((await t.query("SELECT count(*)::int AS n FROM regal_bank_opening_intents WHERE state='pending'")).rows[0].n>=64)return {code:'busy'};
    const attemptToken=randomBytes(16).toString('hex');
    const inserted=(await t.query('INSERT INTO regal_bank_opening_intents(operation_key,character_id,branch_id,tariff,policy_version,initial_fee,attempt_token) '+
      'VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
      [p.operationKey,p.characterId,p.branchId,p.tariff,p.policyVersion,p.initialFee,attemptToken])).rows[0];
    return inserted?{code:'reserved',attemptToken}:{code:'conflict'};
  });
}
async function reconcileOpeningIntent(c,p,operationKey){
  if(!identity(p)||!intentKey(operationKey))return {code:'invalid'};
  p=scope(p);
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const prev=await pendingIntent(t,p);
    if(prev&&prev.operationKey!==operationKey)return {code:'recoveryRequired',operationKey:prev.operationKey};
    const receipt=await readCardOpeningReceipt(t,{...p,operationKey});
    if(!receipt)return {code:'unknown'};
    if(prev){
      const row=await priorCard(t,operationKey);
      if(!row||replayCard(row,{...p,...prev}).code!=='replayed')return {code:'unknown'};
      await t.query("UPDATE regal_bank_opening_intents SET state='settled',settled_key=operation_key WHERE operation_key=$1 AND state='pending'",[operationKey]);
    }
    return {code:'settled',receipt};
  });
}
// Only the original trusted attempt may release on a definitive returned
// precommit refusal. Never use on unknown, exception or absent receipt alone.
async function releaseOpeningIntent(c,input,attemptToken,refusalCode){
  if(!validIntent(input)||!attemptKey(attemptToken)||!['denied','invalid','quote_changed','exists','conflict','insufficient','capacity','busy','unopened'].includes(refusalCode))return {code:'invalid'};
  const p=intentTerms(input);
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    const prev=await pendingIntent(t,p);
    if(!prev||!sameIntent(prev,p)||prev.attemptToken!==attemptToken)return {code:'unknown'};
    if((await t.query('SELECT 1 FROM regal_bank_accounts WHERE opening_key=$1 UNION ALL SELECT 1 FROM regal_cash_ledger WHERE operation_key=$1',[p.operationKey])).rows.length)
      return {code:'unknown'};
    await t.query("UPDATE regal_bank_opening_intents SET state='released' WHERE operation_key=$1 AND state='pending'",[p.operationKey]);
    return {code:'released'};
  });
}
// Future branch-only integration must verify current selected identity, approved
// policy, server quote and live branch schedule/location. Issuance is not yet a
// billing period or proof of active access; never invoke directly from a remote.
async function openWithCard(c,policy,input,attemptToken){
  if(!openingPolicies.has(policy)||!validOpen(input)||!tariffs.includes(input.tariff)||
    !policyVersion(input.policyVersion)||!money(input.initialFee,false))return {code:'invalid'};
  const p={...scope(input),operationKey:input.operationKey,branchId:input.branchId,tariff:input.tariff,
    policyVersion:input.policyVersion,initialFee:input.initialFee};
  const rollback=new Error('Opening rolled back');let refusal;
  try{
    return await c.tx(async t=>{
      if(!await lockCharacter(t,p))return {code:'denied'};
      const prev=await priorCard(t,p.operationKey);if(prev)return replayCard(prev,p);
      if((await t.query('SELECT version FROM regal_migrations WHERE version=98')).rows.length){
        const pending=await pendingIntent(t,p);
        if(pending&&(!sameIntent(pending,p)||!attemptKey(attemptToken)||pending.attemptToken!==attemptToken))
          return {code:'recoveryRequired',operationKey:pending.operationKey};
        if(!pending&&attemptToken!==undefined)return {code:'conflict'};
      }else if(attemptToken!==undefined)return {code:'conflict'};
      const quote=quoteOpening(policy,p.tariff);
      if(quote.policyVersion!==p.policyVersion||quote.initialFee!==p.initialFee)return {code:'quote_changed'};
      const opened=await openInTransaction(t,p);
      if(opened.code==='replayed')return {code:'conflict'}; // legacy/unlinked opening is not paid issuance
      if(opened.code!=='opened')return opened;
      const cash=await applyInTransaction(t,{...scope(p),operationKey:p.operationKey,source:'bank:open',delta:'-'+p.initialFee});
      if(cash.code!=='applied'){
        refusal={code:cash.code==='insufficient'?'insufficient':'conflict'};throw rollback;
      }
      await t.query('INSERT INTO regal_bank_card_openings(operation_key,account_number,character_id,tariff,policy_version,initial_fee) VALUES($1,$2::bigint,$3,$4,$5,$6::bigint)',
        [p.operationKey,opened.accountNumber,p.characterId,p.tariff,p.policyVersion,p.initialFee]);
      return {code:'opened',receipt:{accountNumber:opened.accountNumber,tariff:p.tariff,policyVersion:p.policyVersion,initialFee:p.initialFee,cashAfter:cash.receipt.balanceAfter}};
    });
  }catch(err){
    if(err===rollback)return refusal;
    throw err;
  }
}
// Read-only exact-key recovery, joined to the original paid issuance, account
// and cash debit. Scope in SQL before returning historical values.
async function readCardOpeningReceipt(c,p){
  if(!identity(p)||!key(p.operationKey,'bank:open:'))return null;
  return (await c.query('SELECT '+issuanceColumns+',l.balance_after::text AS "cashAfter"'+issuanceJoin+
    'JOIN regal_characters ch ON ch.id=i.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND i.operation_key=$3',
    [p.owner,p.characterId,p.operationKey])).rows[0]??null;
}
// Wrap the original atomic domain, including its nested cash operations.
// Revocation must throw inside the transaction, including the synchronous
// pre-COMMIT boundary. A COMMIT already submitted cannot be reversed.
async function openWithCardAt(c,policy,p,current,attemptToken){
  if(typeof current!=='function')return {code:'invalid'};
  const revoked=new Error('Card opening authorization revoked');
  function live(){try{return current()===true;}catch(_){return false;}}
  function check(){if(!live())throw revoked;}
  try{
    check();
    const result=await openWithCard({tx:fn=>c.tx(async t=>{
      check();
      const result=await fn({query:async(...args)=>{
        check();const row=await t.query(...args);check();return row;
      }});
      check();return result;
    },check)},policy,p,attemptToken);
    return live()?result:{code:'unknown'};
  }catch(err){if(err===revoked)return {code:'denied'};throw err;}
}
// One owner-scoped snapshot: account existence and proof of initial paid
// issuance only. A prior quote or issuance is never current card access.
async function readCashMoveAccount(c,p){
  if(!identity(p))return null;
  const row=(await c.query('SELECT a.account_number::text AS "accountNumber",'+
    'CASE WHEN l.operation_key IS NOT NULL THEN i.tariff ELSE NULL END AS tariff '+
    'FROM regal_characters ch LEFT JOIN regal_bank_accounts a ON a.character_id=ch.id '+
    'LEFT JOIN regal_bank_card_openings i ON i.account_number=a.account_number AND i.character_id=ch.id AND i.operation_key=a.opening_key '+
    "LEFT JOIN regal_cash_ledger l ON l.operation_key=i.operation_key AND l.character_id=ch.id AND l.source='bank:open' AND l.delta=-i.initial_fee "+
    'WHERE ch.owner_id=$1 AND ch.id=$2',[p.owner,p.characterId])).rows[0];
  if(!row)return null;
  if(row.accountNumber===null)return {code:'unopened'};
  if(row.tariff===null)return {code:'unissued'};
  return {code:'card_access_unverified',accountNumber:row.accountNumber,tariff:row.tariff};
}
// A closed quotation ledger, not the service payment or access authority.
const billingPolicies=new WeakSet();
const tick=v=>v==='0'||positiveId(v,9223372036854775807n);
const validWindow=w=>w&&policyVersion(w.periodId)&&tick(w.startTick)&&tick(w.endTick)&&BigInt(w.startTick)<BigInt(w.endTick);
function createBillingPolicy(input){
  if(!input||!policyVersion(input.timeBasis))return null;
  const terms=createOpeningPolicy(input);
  if(!terms)return null;
  const policy=Object.freeze({version:terms.version,timeBasis:input.timeBasis,fees:terms.fees});
  billingPolicies.add(policy);return policy;
}
function quoteBillingPeriod(policy,tariff,window){
  if(!billingPolicies.has(policy)||!tariffs.includes(tariff)||!validWindow(window))return null;
  return {policyVersion:policy.version,timeBasis:policy.timeBasis,tariff,serviceFee:policy.fees[tariff],
    periodId:window.periodId,startTick:window.startTick,endTick:window.endTick};
}
async function prepareCardBilling(c){
  await prepareCardOpening(c);
  const sql=fs.readFileSync(path.join(__dirname,'062_fleeca_card_periods.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=62')).rows.length)return;
    for(const stmt of sql.split(';').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(62)');
  });
}
const periodColumns='p.period_id AS "periodId",p.policy_version AS "policyVersion",p.time_basis AS "timeBasis",'+
  'p.start_tick::text AS "startTick",p.end_tick::text AS "endTick",'+
  "(CASE i.tariff WHEN 'standard' THEN b.standard_fee WHEN 'premium' THEN b.premium_fee ELSE b.luxury_fee END)::text AS \"serviceFee\"";
const periodJoin=' JOIN regal_bank_billing_policies b ON b.version=p.policy_version AND b.time_basis=p.time_basis ';
const sameQuote=(a,b)=>['policyVersion','timeBasis','tariff','serviceFee','periodId','startTick','endTick'].every(k=>a[k]===b[k]);
async function readCardBillingState(c,p){
  if(!identity(p))return null;
  const row=(await c.query('SELECT i.account_number::text AS "accountNumber",i.tariff,period.*'+issuanceJoin+
    'JOIN regal_characters ch ON ch.id=i.character_id LEFT JOIN LATERAL (SELECT '+periodColumns+
    ' FROM regal_bank_card_periods p'+periodJoin+'WHERE p.account_number=i.account_number ORDER BY p.start_tick DESC LIMIT 1) period ON TRUE '+
    'WHERE ch.owner_id=$1 AND ch.id=$2',[p.owner,p.characterId])).rows[0];
  if(!row)return null;
  if(row.periodId===null)return {kind:'unconfigured',accountNumber:row.accountNumber};
  return {kind:'quoted',...row};
}
async function priorPeriod(t,card,id){
  return (await t.query('SELECT '+periodColumns+',i.tariff FROM regal_bank_card_periods p'+periodJoin+
    'JOIN regal_bank_card_openings i ON i.account_number=p.account_number WHERE p.account_number=$1 AND p.period_id=$2',
    [card.accountNumber,id])).rows[0];
}
async function persistBillingPolicy(t,p){
  // Both the version PK and the (version,time_basis) unique index backing
  // the period FK can report the cross-account insert race. Arbitrate both,
  // then require the committed winner's exact basis and all fees below.
  await t.query('INSERT INTO regal_bank_billing_policies(version,time_basis,standard_fee,premium_fee,luxury_fee) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
    [p.version,p.timeBasis,...tariffs.map(k=>p.fees[k])]);
  const stored=(await t.query('SELECT time_basis AS "timeBasis",standard_fee::text AS standard,premium_fee::text AS premium,luxury_fee::text AS luxury FROM regal_bank_billing_policies WHERE version=$1',[p.version])).rows[0];
  return stored&&stored.timeBasis===p.timeBasis&&tariffs.every(k=>stored[k]===p.fees[k]);
}
// Explicit caller clock tick and window only. There is deliberately no
// conversion from issuance time, real time or game time and no default month.
// A period is a historical quotation, not a charge, payment or active card.
async function recordCardPeriod(c,policy,input){
  if(!billingPolicies.has(policy)||!identity(input)||!validWindow(input)||!tick(input.observedTick)||
    !policyVersion(input.policyVersion)||!policyVersion(input.timeBasis)||!tariffs.includes(input.tariff)||!money(input.serviceFee,false))
    return {code:'invalid'};
  const p={...scope(input),periodId:input.periodId,startTick:input.startTick,endTick:input.endTick,
    observedTick:input.observedTick,policyVersion:input.policyVersion,timeBasis:input.timeBasis,tariff:input.tariff,serviceFee:input.serviceFee};
  return c.tx(async t=>{
    if(!await lockCharacter(t,p))return {code:'denied'};
    if(!await lockedAccount(t,p))return {code:'unissued'};
    const card=await readInitialCard(t,p);
    if(!card)return {code:'unissued'};
    const prev=await priorPeriod(t,card,p.periodId);
    if(prev)return sameQuote(prev,p)?{code:'replayed',state:{kind:'quoted',accountNumber:card.accountNumber,...prev}}:{code:'conflict'};
    const quote=quoteBillingPeriod(policy,card.tariff,p);
    if(!sameQuote(quote,p))return {code:'quote_changed'};
    if(BigInt(p.observedTick)<BigInt(p.startTick)||BigInt(p.observedTick)>=BigInt(p.endTick))return {code:'outside_window'};
    const latest=(await t.query('SELECT time_basis AS "timeBasis",end_tick::text AS "endTick" FROM regal_bank_card_periods WHERE account_number=$1 ORDER BY start_tick DESC LIMIT 1',[card.accountNumber])).rows[0];
    if(latest&&(latest.timeBasis!==p.timeBasis||BigInt(p.startTick)<BigInt(latest.endTick)))return {code:'window_conflict'};
    if(!await persistBillingPolicy(t,policy))return {code:'policy_conflict'};
    await t.query('INSERT INTO regal_bank_card_periods(account_number,period_id,policy_version,time_basis,start_tick,end_tick,recorded_tick) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [card.accountNumber,p.periodId,p.policyVersion,p.timeBasis,p.startTick,p.endTick,p.observedTick]);
    return {code:'recorded',state:{kind:'quoted',accountNumber:card.accountNumber,...quote}};
  });
}
module.exports={prepareCashMoveIntents,readPendingCashMoveIntent,settleCashMoveIntent,recoverCashMoveIntent,prepareTransferIntents,reserveTransferIntent,settleTransferIntent,readPendingTransferIntent,recoverTransferIntent,prepareFleeca,readAccount,openAccount,openInTransaction,moveCash,moveCashAt,readCashMoveReceipt,readCashMoveReceiptAt,prepareTransfers,resolveRecipient,transfer,transferAt,readTransferReceipt,readTransferReceiptAt,prepareTransferUsage,readTrackedTransferUsage,prepareManagedTransferUsage,enrollManagedTransferUsage,readManagedTransferUsage,closeManagedTransferUsage,prepareRenewableManagedTransferUsage,renewManagedTransferUsage,
  prepareCardOpening,prepareOpeningIntents,readPendingOpeningIntent,reserveOpeningIntent,reconcileOpeningIntent,releaseOpeningIntent,createOpeningPolicy,quoteOpening,readInitialCard,openWithCard,openWithCardAt,readCardOpeningReceipt,readCashMoveAccount,prepareCardBilling,createBillingPolicy,quoteBillingPeriod,readCardBillingState,recordCardPeriod};
