'use strict';
// Closed account/history read only, no card authority or money operations.
const {randomBytes}=require('crypto');
const {createFleecaAccess}=require('./fleeca-access');
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const operations=Object.freeze([]);
const LIMIT=25;
const order='recorded_at DESC,operation_key COLLATE "C" DESC';
function boundary(alias){
  return ' AND ($3::timestamptz IS NULL OR '+alias+'.recorded_at<$3::timestamptz OR ('+
    alias+'.recorded_at=$3::timestamptz AND '+alias+'.operation_key COLLATE "C"<$4::text COLLATE "C")) ';
}
// Single SQL snapshot: ownership, paid issuance, current balances and bounded
// committed receipts. Only actual linked cash entries and the two transfer
// perspectives; no synthetic fees, games dates, pending or unlinked rows.
const pageSql='WITH owned AS (SELECT ch.id,a.account_number,a.balance AS bank_balance,COALESCE(cb.amount,0) AS cash_balance,'+
  'CASE WHEN opening.operation_key IS NOT NULL THEN i.tariff ELSE NULL END AS tariff FROM regal_characters ch '+
  'LEFT JOIN regal_bank_accounts a ON a.character_id=ch.id LEFT JOIN regal_cash_balances cb ON cb.character_id=ch.id '+
  'LEFT JOIN regal_bank_card_openings i ON i.account_number=a.account_number AND i.character_id=ch.id AND i.operation_key=a.opening_key '+
  "LEFT JOIN regal_cash_ledger opening ON opening.operation_key=i.operation_key AND opening.character_id=ch.id AND opening.source='bank:open' AND opening.delta=-i.initial_fee "+
  'WHERE ch.owner_id=$1 AND ch.id=$2), '+
  'cash_rows AS (SELECT b.operation_key,b.recorded_at,b.kind,b.amount::text AS amount,NULL::text AS fee,b.bank_after::text AS bank_after,'+
  'NULL::text AS counterparty_account,NULL::text AS counterparty_name FROM owned o JOIN regal_bank_ledger b ON b.account_number=o.account_number AND b.character_id=o.id '+
  "JOIN regal_cash_ledger l ON l.operation_key=b.operation_key AND l.character_id=b.character_id AND l.source='bank:'||b.kind "+
  "AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END WHERE o.tariff IS NOT NULL"+boundary('b')+
  'ORDER BY b.recorded_at DESC,b.operation_key COLLATE "C" DESC LIMIT 26), '+
  "sent AS (SELECT r.operation_key,r.recorded_at,'transfer-out'::text AS kind,r.amount::text AS amount,r.fee::text AS fee,r.sender_after::text AS bank_after,"+
  'r.recipient_account::text AS counterparty_account,r.recipient_name AS counterparty_name FROM owned o JOIN regal_bank_transfers r ON r.sender_account=o.account_number AND r.sender_character=o.id '+
  'WHERE o.tariff IS NOT NULL'+boundary('r')+'ORDER BY r.recorded_at DESC,r.operation_key COLLATE "C" DESC LIMIT 26), '+
  "received AS (SELECT r.operation_key,r.recorded_at,'transfer-in'::text AS kind,r.amount::text AS amount,NULL::text AS fee,r.recipient_after::text AS bank_after,"+
  'r.sender_account::text AS counterparty_account,NULL::text AS counterparty_name FROM owned o JOIN regal_bank_transfers r ON r.recipient_account=o.account_number AND r.recipient_character=o.id '+
  'WHERE o.tariff IS NOT NULL'+boundary('r')+'ORDER BY r.recorded_at DESC,r.operation_key COLLATE "C" DESC LIMIT 26), '+
  'page AS (SELECT * FROM (SELECT * FROM cash_rows UNION ALL SELECT * FROM sent UNION ALL SELECT * FROM received) h ORDER BY '+order+' LIMIT 26) '+
  'SELECT o.account_number::text AS "accountNumber",o.tariff,o.bank_balance::text AS "bankBalance",o.cash_balance::text AS "cashBalance",'+
  'p.operation_key AS "receiptKey",p.kind,p.amount,p.fee,p.bank_after AS "bankAfter",p.counterparty_account AS "counterpartyAccountNumber",'+
  "p.counterparty_name AS \"counterpartyName\",to_char(p.recorded_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS \"recordedAt\" "+
  'FROM owned o LEFT JOIN page p ON TRUE ORDER BY p.recorded_at DESC,p.operation_key COLLATE "C" DESC';
// The original cash ledger proves principal only. Expose an explicit fee
// solely for an exact linked settled intent from migration 119; never infer
// free service for legacy moves. Schema detection keeps legacy installs read-only.
const intentPageSql=pageSql.replace('b.amount::text AS amount,NULL::text AS fee',
  "b.amount::text AS amount,CASE WHEN i.settled_key=b.operation_key AND i.terms->>'owner'=$1 AND i.terms->>'fee'='0' THEN i.terms->>'fee' ELSE NULL END AS fee")
  .replace("AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END WHERE o.tariff IS NOT NULL",
    "AND l.delta=CASE WHEN b.kind='deposit' THEN -b.amount ELSE b.amount END LEFT JOIN regal_bank_cash_move_intents i ON i.operation_key=b.operation_key AND i.account_number=b.account_number AND i.character_id=b.character_id AND i.kind=b.kind AND i.amount=b.amount WHERE o.tariff IS NOT NULL");
const receiptKey=v=>typeof v==='string'&&/^bank:(cash|transfer):[a-zA-Z0-9_.:-]{1,86}$/.test(v);
const exactSql=sql=>sql.replace(boundary('b'),' AND b.operation_key=$3 ').split(boundary('r')).join(' AND r.operation_key=$3 ');
const receiptPageSql=exactSql(pageSql),receiptIntentPageSql=exactSql(intentPageSql);
async function readPage(db,owner,characterId,cursor,current,exact=null){
  const prepared=await db.query('SELECT version FROM regal_migrations WHERE version=119');
  if(!current())return {code:'denied'};
  const rows=(await db.query(exact===null?(prepared.rows.length?intentPageSql:pageSql):(prepared.rows.length?receiptIntentPageSql:receiptPageSql),
    exact===null?[owner,characterId,cursor?cursor.recordedAt:null,cursor?cursor.receiptKey:null]:[owner,characterId,exact])).rows;
  const h=rows[0];
  if(!h)return {code:'denied'};
  if(h.accountNumber===null)return {code:'unopened'};
  if(h.tariff===null)return {code:'unissued'};
  const account=Object.freeze({accountNumber:h.accountNumber,tariff:h.tariff,bankBalance:h.bankBalance,cashBalance:h.cashBalance,
    cardAccess:'unverified',settlementAllowed:false});
  const history=Object.freeze(rows.filter(r=>r.receiptKey!==null).slice(0,LIMIT).map(r=>Object.freeze({
    receiptKey:r.receiptKey,recordedAt:r.recordedAt,kind:r.kind,amount:r.amount,fee:r.fee,bankAfter:r.bankAfter,
    counterpartyAccountNumber:r.counterpartyAccountNumber,counterpartyName:r.counterpartyName
  })));
  const last=history[history.length-1];
  return {code:'ready',account,history,cursor:rows.length>LIMIT?Object.freeze({recordedAt:last.recordedAt,receiptKey:last.receiptKey}):null};
}
function createBankReadSession(config){
  const {db}=config||{};
  if(!db||typeof db.query!=='function')throw new TypeError('Invalid bank read session');
  const access=createFleecaAccess(config),sessions=new WeakMap(),players=new WeakSet(),actors=new Set();
  const actor=b=>JSON.stringify([b.terms.owner,b.terms.characterId]);
  function current(player,s){return sessions.get(player)===s&&s.bound.current();}
  function invalidate(player){if(object(player)){sessions.delete(player);access.invalidate(player);}}
  async function run(player,s,cursor,exact=null){
    const a=actor(s.bound);
    if(players.has(player)||actors.has(a)||actors.size>=4)return {code:'pending'};
    players.add(player);actors.add(a);
    try{
      if(!current(player,s))return {code:'denied'};
      const {owner,characterId,siteId,kind}=s.bound.terms;
      const result=await readPage(db,owner,characterId,cursor,()=>current(player,s),exact);
      if(!current(player,s))return {code:'unknown'};
      if(result.code==='denied')return {code:'denied'};
      if(result.code!=='ready'){
        if(cursor||exact!==null)return {code:'unknown'};
        return Object.freeze({...result,siteId,kind,operations});
      }
      if(s.accountNumber&&s.accountNumber!==result.account.accountNumber)return {code:'unknown'};
      s.accountNumber=result.account.accountNumber;
      if(exact!==null){
        if(result.history.length!==1||result.history[0].receiptKey!==exact)return {code:'unknown'};
        return Object.freeze({code:'ready',siteId,kind,account:result.account,history:result.history,operations});
      }
      s.observed=new Set(result.history.map(row=>row.receiptKey));
      s.cursor=result.cursor;s.nextToken=result.cursor?randomBytes(16).toString('hex'):null;
      return Object.freeze({code:'ready',siteId,kind,account:result.account,history:result.history,nextToken:s.nextToken,operations});
    }catch(_){return {code:'unavailable'};}
    finally{players.delete(player);actors.delete(a);}
  }
  async function open(player,siteId,...extra){
    if(extra.length||!object(player)||typeof siteId!=='string')return {code:'invalid'};
    if(players.has(player))return {code:'pending'};
    const bound=access.bind(player,siteId,'account-access');
    if(!bound)return {code:'denied'};
    const a=actor(bound);
    if(actors.has(a)||actors.size>=4)return {code:'pending'};
    const s={bound,cursor:null,nextToken:null,accountNumber:null,observed:new Set()};sessions.set(player,s);
    let result=await run(player,s,null);
    if(['ready','unopened','unissued'].includes(result.code)&&!current(player,s))result={code:'unknown'};
    if(result.code!=='ready'&&sessions.get(player)===s)invalidate(player);
    return result;
  }
  async function page(player,nextToken,...extra){
    if(extra.length||!object(player)||!token(nextToken))return {code:'invalid'};
    if(players.has(player))return {code:'pending'};
    const s=sessions.get(player);
    if(!s||s.nextToken!==nextToken||!s.cursor||!current(player,s))return {code:'denied'};
    const a=actor(s.bound);
    if(actors.has(a)||actors.size>=4)return {code:'pending'};
    const cursor=s.cursor;s.cursor=null;s.nextToken=null;
    let result=await run(player,s,cursor);
    if(result.code==='ready'&&!current(player,s))result={code:'unknown'};
    if(result.code!=='ready'&&sessions.get(player)===s)invalidate(player);
    return result;
  }
  // Only a previously observed row in the current bounded owned page can
  // be looked up. No generic historical enumeration or public raw key.
  async function receipt(player,key,...extra){
    if(extra.length||!object(player)||!receiptKey(key))return {code:'invalid'};
    if(players.has(player))return {code:'pending'};
    const s=sessions.get(player);
    if(!s||!s.accountNumber||!s.observed.has(key)||!current(player,s))return {code:'denied'};
    const a=actor(s.bound);
    if(actors.has(a)||actors.size>=4)return {code:'pending'};
    s.observed.clear();
    const result=await run(player,s,null,key);
    if(result.code==='ready'&&!current(player,s))return {code:'unknown'};
    return result;
  }
  return Object.freeze({open,page,receipt,invalidate});
}
module.exports={createBankReadSession};
