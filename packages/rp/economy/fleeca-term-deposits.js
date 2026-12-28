'use strict';
// Closed principal escrow only. No configured tariff, time source, actual
// card permission, interest calculation/payout, redemption or public caller.
const fs=require('fs'),path=require('path');
const {prepareCardOpening,readInitialCard}=require('./fleeca');
const MAX=9007199254740991n,LONG=9223372036854775807n;
const tiers=['start','growth','capital'],policies=new WeakSet(),quotes=new WeakMap();
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const integer=(v,max,zero=false)=>typeof v==='string'&&(zero&&v==='0'||/^[1-9][0-9]{0,18}$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=max);
const money=v=>integer(v,MAX),tick=v=>integer(v,LONG,true);
const identity=p=>object(p)&&typeof p.owner==='string'&&p.owner.length>=1&&p.owner.length<=128&&integer(p.characterId,2147483647n);
const key=v=>typeof v==='string'&&/^bank:term:[0-9a-f]{32}$/.test(v)&&v.length===42;
function createTermDepositPolicy(input){
  if(!object(input)||!id(input.version)||!id(input.timeBasis)||input.fundingSource!=='bank-account'||
    !object(input.tiers)||Object.keys(input.tiers).length!==tiers.length||
    !tiers.every(k=>Object.prototype.hasOwnProperty.call(input.tiers,k)))return null;
  const rules={};
  for(const name of tiers){
    const r=input.tiers[name];
    if(!object(r)||!money(r.minPrincipal)||!money(r.maxPrincipal)||BigInt(r.minPrincipal)>BigInt(r.maxPrincipal)||
      !integer(r.durationTicks,LONG)||!money(r.rateNumerator)||!money(r.rateDenominator)||
      r.rateBasis!=='simple-at-maturity'||!['floor','ceil','half-up'].includes(r.rounding))return null;
    rules[name]=Object.freeze({minPrincipal:r.minPrincipal,maxPrincipal:r.maxPrincipal,durationTicks:r.durationTicks,
      rateNumerator:r.rateNumerator,rateDenominator:r.rateDenominator,rateBasis:r.rateBasis,rounding:r.rounding});
  }
  const p=Object.freeze({version:input.version,timeBasis:input.timeBasis,fundingSource:input.fundingSource,tiers:Object.freeze(rules)});
  policies.add(p);return p;
}
function quoteTermDeposit(policy,input){
  if(!policies.has(policy)||!identity(input)||!integer(input.accountNumber,LONG)||!key(input.operationKey)||
    !tiers.includes(input.tier)||!money(input.principal)||input.timeBasis!==policy.timeBasis||!tick(input.observedTick))return null;
  const r=policy.tiers[input.tier],n=BigInt(input.principal),end=BigInt(input.observedTick)+BigInt(r.durationTicks);
  if(n<BigInt(r.minPrincipal)||n>BigInt(r.maxPrincipal)||end>LONG)return null;
  const q=Object.freeze({owner:input.owner,characterId:input.characterId,accountNumber:input.accountNumber,operationKey:input.operationKey,
    tier:input.tier,principal:input.principal,policyVersion:policy.version,timeBasis:policy.timeBasis,fundingSource:policy.fundingSource,startTick:input.observedTick,
    maturityTick:end.toString(),durationTicks:r.durationTicks,rateNumerator:r.rateNumerator,rateDenominator:r.rateDenominator,
    rateBasis:r.rateBasis,rounding:r.rounding});
  quotes.set(q,policy);return q;
}
async function prepareTermDeposits(c){
  await prepareCardOpening(c);
  const sql=fs.readFileSync(path.join(__dirname,'101_fleeca_term_deposits.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=101')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(101)');
  });
}
const columns='d.operation_key AS "operationKey",d.account_number::text AS "accountNumber",d.character_id::text AS "characterId",'+
  'd.policy_version AS "policyVersion",d.time_basis AS "timeBasis",d.tier,d.principal::text AS principal,'+
  'd.start_tick::text AS "startTick",d.maturity_tick::text AS "maturityTick",d.duration_ticks::text AS "durationTicks",'+
  'd.rate_numerator::text AS "rateNumerator",d.rate_denominator::text AS "rateDenominator",d.rate_basis AS "rateBasis",d.rounding,d.bank_after::text AS "bankAfter"';
const terms=['operationKey','accountNumber','characterId','policyVersion','timeBasis','tier','principal','startTick','maturityTick','durationTicks','rateNumerator','rateDenominator','rateBasis','rounding'];
const receipt=row=>({state:'principal-held',fundingSource:'bank-account',...Object.fromEntries(terms.filter(k=>k!=='characterId').map(k=>[k,row[k]])),bankAfter:row.bankAfter});
function replay(row,q,manifest){
  if(!row||!terms.every(k=>row[k]===q[k]))return {code:'conflict'};
  if(row.manifest!==manifest)return {code:'policy_conflict'};
  return {code:'replayed',receipt:receipt(row)};
}
async function prior(t,k){
  return (await t.query('SELECT '+columns+',p.manifest FROM regal_bank_term_deposits d JOIN regal_bank_term_deposit_policies p ON p.version=d.policy_version AND p.time_basis=d.time_basis WHERE d.operation_key=$1',[k])).rows[0];
}
async function readTermDepositReceipt(c,p,operationKey){
  if(!identity(p)||!key(operationKey))return null;
  const row=(await c.query('SELECT '+columns+' FROM regal_bank_term_deposits d JOIN regal_bank_accounts a ON a.account_number=d.account_number AND a.character_id=d.character_id '+
    'JOIN regal_characters ch ON ch.id=d.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND d.operation_key=$3',
    [p.owner,p.characterId,operationKey])).rows[0];
  return row?receipt(row):null;
}
// Future trusted adapter MUST verify actual approved terms, selected session,
// site, live card rights and explicit consent in current(q), and supply the
// actual validated time basis via readTime. The synchronous second tx argument
// checks both again immediately before COMMIT. No production caller exists.
async function placeTermDepositAt(c,policy,q,current,readTime){
  if(!policies.has(policy)||quotes.get(q)!==policy||typeof current!=='function'||typeof readTime!=='function')return {code:'invalid'};
  const revoked=new Error('Term deposit authorization revoked'),rollback=new Error('Term deposit conflict rollback');
  const manifest=JSON.stringify(policy);let refusal;
  function live(){try{const time=readTime();return current(q)===true&&time&&time.timeBasis===q.timeBasis&&time.tick===q.startTick;}catch(_){return false;}}
  function check(){if(!live())throw revoked;}
  try{
    check();
    const result=await c.tx(async raw=>{
      const t={query:async(...args)=>{check();const r=await raw.query(...args);check();return r;}};
      if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[q.owner,q.characterId])).rows[0])return {code:'denied'};
      const a=(await t.query('SELECT account_number::text AS "accountNumber",balance::text AS balance FROM regal_bank_accounts WHERE character_id=$1 FOR UPDATE',[q.characterId])).rows[0];
      if(!a)return {code:'unopened'};
      if(a.accountNumber!==q.accountNumber)return {code:'conflict'};
      const card=await readInitialCard(t,q);
      if(!card||card.accountNumber!==q.accountNumber)return {code:'unissued'};
      const old=await prior(t,q.operationKey);if(old)return replay(old,q,manifest);
      const after=BigInt(a.balance)-BigInt(q.principal);
      if(after<0n)return {code:'insufficient'};
      await t.query('INSERT INTO regal_bank_term_deposit_policies(version,time_basis,manifest) VALUES($1,$2,$3) ON CONFLICT(version) DO NOTHING',
        [policy.version,policy.timeBasis,manifest]);
      const stored=(await t.query('SELECT manifest FROM regal_bank_term_deposit_policies WHERE version=$1',[policy.version])).rows[0];
      if(!stored||stored.manifest!==manifest)return {code:'policy_conflict'};
      const row={...q,bankAfter:after.toString()};
      const inserted=(await t.query('INSERT INTO regal_bank_term_deposits(operation_key,account_number,character_id,policy_version,time_basis,tier,principal,start_tick,maturity_tick,duration_ticks,rate_numerator,rate_denominator,rate_basis,rounding,bank_after) '+
        'VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT(operation_key) DO NOTHING RETURNING operation_key',
        [...terms.map(k=>q[k]),row.bankAfter])).rows[0];
      if(!inserted){refusal=replay(await prior(t,q.operationKey),q,manifest);throw rollback;}
      if(!(await t.query('UPDATE regal_bank_accounts SET balance=$2 WHERE account_number=$1 RETURNING account_number',[q.accountNumber,row.bankAfter])).rows[0])
        throw Error('Term deposit account lost');
      check();return {code:'applied',receipt:receipt(row)};
    },check);
    return live()?result:{code:'unknown'};
  }catch(err){if(err===revoked)return {code:'denied'};if(err===rollback)return refusal;return {code:'unknown'};}
}
// The immutable receipt proves held principal and the candidate's exact
// interest arithmetic, NOT a verified source of new interest money. Only
// principal return is supported; interest remains explicitly unsettled.
const returnQuotes=new WeakMap();
const returnKey=v=>typeof v==='string'&&/^bank:mature:[0-9a-f]{32}$/.test(v)&&!/\s/.test(v);
const returnMode='principal-only-interest-pending';
async function prepareMaturePrincipalReturns(c){
  await prepareTermDeposits(c);
  const sql=fs.readFileSync(path.join(__dirname,'104_fleeca_term_principal_returns.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721,1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=104')).rows.length)return;
    for(const stmt of sql.split('-- statement').map(s=>s.trim()).filter(Boolean))await t.query(stmt);
    await t.query('INSERT INTO regal_migrations(version) VALUES(104)');
  });
}
async function ownedEscrow(c,p,k){
  return (await c.query('SELECT '+columns+',m.manifest FROM regal_bank_term_deposits d '+
    'JOIN regal_bank_term_deposit_policies m ON m.version=d.policy_version AND m.time_basis=d.time_basis '+
    'JOIN regal_bank_accounts a ON a.account_number=d.account_number AND a.character_id=d.character_id '+
    'JOIN regal_characters ch ON ch.id=d.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND d.operation_key=$3',
    [p.owner,p.characterId,k])).rows[0];
}
function interestEstimate(row){
  const n=BigInt(row.principal)*BigInt(row.rateNumerator),den=BigInt(row.rateDenominator),rem=n%den;
  const up=row.rounding==='ceil'?rem!==0n:row.rounding==='half-up'?2n*rem>=den:false;
  return (n/den+(up?1n:0n)).toString();
}
async function quoteMaturePrincipalReturn(c,policy,input){
  if(!policies.has(policy)||!identity(input)||!integer(input.accountNumber,LONG)||!key(input.depositKey)||
    !returnKey(input.operationKey)||input.settlementMode!==returnMode||input.timeBasis!==policy.timeBasis||!tick(input.observedTick))return null;
  const p={owner:input.owner,characterId:input.characterId,accountNumber:input.accountNumber,depositKey:input.depositKey,
    operationKey:input.operationKey,observedTick:input.observedTick};
  const row=await ownedEscrow(c,p,p.depositKey);
  if(!row||row.accountNumber!==p.accountNumber||row.manifest!==JSON.stringify(policy)||row.timeBasis!==policy.timeBasis||
    BigInt(p.observedTick)<BigInt(row.maturityTick))return null;
  const q=Object.freeze({...p,policyVersion:row.policyVersion,timeBasis:row.timeBasis,maturityTick:row.maturityTick,
    principal:row.principal,interestEstimate:interestEstimate(row),bankCredit:row.principal,
    settlementMode:returnMode,interestSettlement:'unsettled'});
  returnQuotes.set(q,policy);return q;
}
const returnColumns='r.operation_key AS "returnOperationKey",r.deposit_key AS "depositKey",r.account_number::text AS "returnAccountNumber",'+
  'r.character_id::text AS "returnCharacterId",r.return_tick::text AS "returnTick",r.principal::text AS "returnPrincipal",'+
  'r.interest_estimate::text AS "interestEstimate",r.bank_after::text AS "returnBankAfter"';
function returnReceipt(row){
  return {state:'principal-returned-interest-unsettled',operationKey:row.returnOperationKey,depositKey:row.depositKey,
    accountNumber:row.returnAccountNumber,returnTick:row.returnTick,principal:row.returnPrincipal,bankCredit:row.returnPrincipal,
    interestEstimate:row.interestEstimate,interestSettlement:'unsettled',bankAfter:row.returnBankAfter};
}
function replayReturn(row,q){
  if(!row||row.returnCharacterId!==q.characterId||row.returnAccountNumber!==q.accountNumber||row.depositKey!==q.depositKey||
    row.returnOperationKey!==q.operationKey||row.returnTick!==q.observedTick||row.returnPrincipal!==q.principal||
    row.interestEstimate!==q.interestEstimate)return {code:'conflict'};
  return {code:'replayed',receipt:returnReceipt(row)};
}
async function readMaturePrincipalReceipt(c,p,operationKey){
  if(!identity(p)||!returnKey(operationKey))return null;
  const row=(await c.query('SELECT '+returnColumns+' FROM regal_bank_term_principal_returns r JOIN regal_characters ch ON ch.id=r.character_id '+
    'JOIN regal_bank_accounts a ON a.account_number=r.account_number AND a.character_id=r.character_id '+
    'WHERE ch.owner_id=$1 AND ch.id=$2 AND r.operation_key=$3',[p.owner,p.characterId,operationKey])).rows[0];
  return row?returnReceipt(row):null;
}
// Original placement receipt remains historical. This one-statement position
// read proves whether principal is still held; never claims interest paid.
async function readTermDepositPosition(c,p,operationKey){
  if(!identity(p)||!key(operationKey))return null;
  const row=(await c.query('SELECT '+columns+','+returnColumns+' FROM regal_bank_term_deposits d '+
    'JOIN regal_bank_accounts a ON a.account_number=d.account_number AND a.character_id=d.character_id '+
    'JOIN regal_characters ch ON ch.id=d.character_id LEFT JOIN regal_bank_term_principal_returns r ON r.deposit_key=d.operation_key '+
    'AND r.account_number=d.account_number AND r.character_id=d.character_id WHERE ch.owner_id=$1 AND ch.id=$2 AND d.operation_key=$3',
    [p.owner,p.characterId,operationKey])).rows[0];
  if(!row)return null;
  return positionReceipt(row);
}
function positionReceipt(row){
  return {state:row.returnOperationKey===null?'principal-held':'principal-returned-interest-unsettled',
    placementReceipt:receipt(row),returnReceipt:row.returnOperationKey===null?null:returnReceipt(row)};
}
// One owned-account snapshot, bounded immutable-key ordering. Different
// declared time bases are NOT comparable chronology, and no DB timestamp
// represents game time. The caller retains the cursor privately.
async function readTermPortfolioPage(c,p,afterKey=null){
  if(!identity(p)||afterKey!==null&&!key(afterKey))return {code:'invalid'};
  const rows=(await c.query('WITH owned AS (SELECT ch.id,a.account_number,CASE WHEN l.operation_key IS NOT NULL THEN i.tariff ELSE NULL END AS tariff '+
    'FROM regal_characters ch LEFT JOIN regal_bank_accounts a ON a.character_id=ch.id '+
    'LEFT JOIN regal_bank_card_openings i ON i.account_number=a.account_number AND i.character_id=ch.id AND i.operation_key=a.opening_key '+
    "LEFT JOIN regal_cash_ledger l ON l.operation_key=i.operation_key AND l.character_id=ch.id AND l.source='bank:open' AND l.delta=-i.initial_fee "+
    'WHERE ch.owner_id=$1 AND ch.id=$2) SELECT o.account_number::text AS "ownedAccount",o.tariff,'+columns+','+returnColumns+
    ' FROM owned o LEFT JOIN LATERAL (SELECT dep.* FROM regal_bank_term_deposits dep WHERE o.tariff IS NOT NULL AND dep.account_number=o.account_number AND dep.character_id=o.id '+
    'AND ($3::text IS NULL OR dep.operation_key>$3::text) ORDER BY dep.operation_key LIMIT 26) d ON TRUE '+
    'LEFT JOIN regal_bank_term_principal_returns r ON r.deposit_key=d.operation_key AND r.account_number=d.account_number AND r.character_id=d.character_id '+
    'ORDER BY d.operation_key',[p.owner,p.characterId,afterKey])).rows;
  const h=rows[0];
  if(!h)return {code:'denied'};
  if(h.ownedAccount===null)return {code:'unopened'};
  if(h.tariff===null)return {code:'unissued'};
  const positions=rows.filter(r=>r.operationKey!==null).slice(0,25).map(positionReceipt);
  return {code:'ready',accountNumber:h.ownedAccount,positions,nextKey:rows.length>25?positions[24].placementReceipt.operationKey:null};
}
async function returnMaturePrincipalAt(c,policy,q,current,readTime){
  if(!policies.has(policy)||returnQuotes.get(q)!==policy||typeof current!=='function'||typeof readTime!=='function')return {code:'invalid'};
  const revoked=new Error('Mature principal authorization revoked');
  const manifest=JSON.stringify(policy);
  function live(){try{const time=readTime();return current(q)===true&&time&&time.timeBasis===q.timeBasis&&time.tick===q.observedTick;}catch(_){return false;}}
  function check(){if(!live())throw revoked;}
  try{
    check();
    const result=await c.tx(async raw=>{
      check();
      const t={query:async(...args)=>{check();const row=await raw.query(...args);check();return row;}};
      if(!(await t.query('SELECT id FROM regal_characters WHERE owner_id=$1 AND id=$2 FOR UPDATE',[q.owner,q.characterId])).rows[0])return {code:'denied'};
      const a=(await t.query('SELECT account_number::text AS "accountNumber",balance::text AS balance FROM regal_bank_accounts WHERE character_id=$1 FOR UPDATE',[q.characterId])).rows[0];
      if(!a||a.accountNumber!==q.accountNumber)return {code:'conflict'};
      const d=await ownedEscrow(t,q,q.depositKey);
      if(!d||d.accountNumber!==q.accountNumber||d.manifest!==manifest||d.policyVersion!==q.policyVersion||d.timeBasis!==q.timeBasis||
        d.maturityTick!==q.maturityTick||d.principal!==q.principal||interestEstimate(d)!==q.interestEstimate||
        BigInt(q.observedTick)<BigInt(d.maturityTick))return {code:'conflict'};
      const old=(await t.query('SELECT '+returnColumns+' FROM regal_bank_term_principal_returns r WHERE r.operation_key=$1',[q.operationKey])).rows[0];
      if(old)return replayReturn(old,q);
      if((await t.query('SELECT 1 FROM regal_bank_term_principal_returns WHERE deposit_key=$1',[q.depositKey])).rows.length)return {code:'already_returned'};
      const after=BigInt(a.balance)+BigInt(d.principal);
      if(after>MAX)return {code:'overflow'};
      const inserted=(await t.query('INSERT INTO regal_bank_term_principal_returns(operation_key,deposit_key,account_number,character_id,return_tick,principal,interest_estimate,bank_after) '+
        'VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING operation_key',
        [q.operationKey,q.depositKey,q.accountNumber,q.characterId,q.observedTick,d.principal,q.interestEstimate,after.toString()])).rows[0];
      if(!inserted)return replayReturn((await t.query('SELECT '+returnColumns+' FROM regal_bank_term_principal_returns r WHERE r.operation_key=$1',[q.operationKey])).rows[0],q);
      if(!(await t.query('UPDATE regal_bank_accounts SET balance=$2 WHERE account_number=$1 RETURNING account_number',[q.accountNumber,after.toString()])).rows[0])
        throw Error('Mature term deposit account lost');
      check();
      return {code:'applied',receipt:returnReceipt({returnOperationKey:q.operationKey,depositKey:q.depositKey,returnAccountNumber:q.accountNumber,
        returnTick:q.observedTick,returnPrincipal:d.principal,interestEstimate:q.interestEstimate,returnBankAfter:after.toString()})};
    },check);
    return live()?result:{code:'unknown'};
  }catch(err){return err===revoked?{code:'denied'}:{code:'unknown'};}
}
module.exports={createTermDepositPolicy,quoteTermDeposit,prepareTermDeposits,placeTermDepositAt,readTermDepositReceipt,prepareMaturePrincipalReturns,quoteMaturePrincipalReturn,returnMaturePrincipalAt,readMaturePrincipalReceipt,readTermDepositPosition,readTermPortfolioPage};
