'use strict';
// Private read-only adapter. Never expose raw operation keys or attempt tokens;
// the production host still owns native acceptance and all current access.
const {randomBytes}=require('crypto');
const money=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740991n;
const result=(kind,fields={},receipts=[])=>({view:{kind,balance:null,payable:false,...fields},receipts});
const object=p=>p&&typeof p==='object';
function cashMoveView(r){
  if(!r||!['deposit','withdraw'].includes(r.kind)||!money(r.amount)||r.amount==='0'||r.fee!=='0'||!money(r.accountNumber))return null;
  return {operation:r.kind,amount:r.amount,fee:r.fee,total:r.amount,account:r.accountNumber};
}
function createFleecaPresentation(host){
  if(!host||typeof host.openBank!=='function'||typeof host.readBankReceipt!=='function'||typeof host.invalidate!=='function')throw TypeError('Fleeca host required');
  const sessions=new WeakMap();
  async function read(player,site){try{return await host.openBank(player,site);}catch(_){return {code:'unknown'};}}
  async function open(player,site){
    if(!object(player)||typeof site!=='string')return result('unavailable');
    const s={site,choices:new Map()};sessions.set(player,s);
    const r=await read(player,site);
    if(sessions.get(player)!==s)return result('unavailable');
    if(r.code==='unopened'&&r.kind==='atm')return result('atm');
    if(r.code!=='ready'||!r.account||!money(r.account.bankBalance)||!Array.isArray(r.history))return result('unavailable');
    s.account=r.account.accountNumber;
    const choices=[];
    for(const row of r.history.slice(0,25)){
      const cash=['deposit','withdraw'].includes(row.kind);
      if((!cash&&row.kind!=='transfer-out')||cash&&row.fee!=='0'||!money(row.amount)||!money(row.fee)||typeof row.receiptKey!=='string')continue;
      const token=randomBytes(16).toString('hex');s.choices.set(token,{...row});
      choices.push(cash?{token,amount:row.amount,operation:row.kind}:{token,amount:row.amount,recipient:row.counterpartyName});
    }
    return result('unavailable',{balance:r.account.bankBalance},choices);
  }
  async function receipt(player,token){
    const s=object(player)&&sessions.get(player),expected=s&&s.choices.get(token);
    if(!expected)return result('unavailable');
    s.choices.clear();
    let r;try{r=await host.readBankReceipt(player,expected.receiptKey);}catch(_){return result('unknown');}
    if(sessions.get(player)!==s||r.code!=='ready'||!r.account||r.account.accountNumber!==s.account||!Array.isArray(r.history))return result('unknown');
    const row=r.history.find(x=>x.receiptKey===expected.receiptKey&&x.kind===expected.kind&&['amount','fee','counterpartyName','counterpartyAccountNumber','recordedAt','bankAfter'].every(k=>x[k]===expected[k]));
    if(!row||!money(row.amount)||!money(row.fee)||BigInt(row.amount)+BigInt(row.fee)>9007199254740991n)return result('unknown');
    if(['deposit','withdraw'].includes(row.kind)){
      const view=cashMoveView({...row,accountNumber:s.account});
      return view?result('receipt',view):result('unknown');
    }
    return result('receipt',{amount:row.amount,fee:row.fee,total:(BigInt(row.amount)+BigInt(row.fee)).toString(),
      recipient:row.counterpartyName,account:row.counterpartyAccountNumber});
  }
  function invalidate(player){if(object(player)){sessions.delete(player);host.invalidate(player);}}
  function account(player){const s=sessions.get(player);return s&&s.account||null;}
  return Object.freeze({open,receipt,invalidate,account});
}
module.exports={createFleecaPresentation,cashMoveView};
