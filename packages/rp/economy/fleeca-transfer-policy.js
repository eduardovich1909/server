'use strict';
// Pure, closed estimate contract. No account/card access, default tariffs,
// clock, usage query, persistence, debit, or settlement authorization.
const MAX=9007199254740991n,LONG_MAX=9223372036854775807n;
const tariffs=['standard','premium','luxury'];
const policies=new WeakSet(),usagePolicies=new WeakMap();
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const integer=(v,max,allowZero=false)=>typeof v==='string'&&
  (allowZero&&v==='0'||/^[1-9][0-9]{0,18}$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=max);
const money=(v,allowZero=false)=>integer(v,MAX,allowZero);
const tick=v=>integer(v,LONG_MAX,true);
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
function createTransferPolicy(input){
  if(!record(input)||!id(input.version)||!id(input.timeBasis)||!id(input.usageScope)||input.usageBasis!=='principal'||
    !record(input.tariffs)||Object.keys(input.tariffs).length!==tariffs.length||
    !tariffs.every(k=>Object.prototype.hasOwnProperty.call(input.tariffs,k)))return null;
  const rules={};
  for(const k of tariffs){
    const r=input.tariffs[k];
    if(!record(r)||!money(r.freeQuota,true)||!money(r.feeNumerator)||!money(r.feeDenominator)||!money(r.feeCap)||r.capBasis!=='per-transfer'||
      !['floor','ceil','half-up'].includes(r.rounding)||!['excess-only','whole-transfer'].includes(r.crossing))return null;
    rules[k]=Object.freeze({freeQuota:r.freeQuota,feeNumerator:r.feeNumerator,feeDenominator:r.feeDenominator,
      feeCap:r.feeCap,capBasis:r.capBasis,rounding:r.rounding,crossing:r.crossing});
  }
  const policy=Object.freeze({version:input.version,timeBasis:input.timeBasis,usageScope:input.usageScope,
    usageBasis:input.usageBasis,tariffs:Object.freeze(rules)});
  policies.add(policy);return policy;
}
// The trusted server supplies its measured usage for a specific account,
// version, scope and explicit period. Validation is not evidence of truth;
// no client payload, ledger lookup or assumed monthly boundary belongs here.
function createTransferUsage(policy,input){
  if(!policies.has(policy)||!record(input)||input.policyVersion!==policy.version||input.timeBasis!==policy.timeBasis||
    input.usageScope!==policy.usageScope||!integer(input.accountNumber,LONG_MAX)||!tariffs.includes(input.tariff)||
    !id(input.periodId)||!tick(input.startTick)||!tick(input.endTick)||!tick(input.observedTick)||!tick(input.usedAmount)||
    BigInt(input.startTick)>=BigInt(input.endTick)||BigInt(input.observedTick)<BigInt(input.startTick)||
    BigInt(input.observedTick)>=BigInt(input.endTick))return null;
  const u=Object.freeze({policyVersion:input.policyVersion,timeBasis:input.timeBasis,usageScope:input.usageScope,usageBasis:policy.usageBasis,
    accountNumber:input.accountNumber,tariff:input.tariff,periodId:input.periodId,startTick:input.startTick,
    endTick:input.endTick,observedTick:input.observedTick,usedAmount:input.usedAmount});
  usagePolicies.set(u,policy);return u;
}
const min=(a,b)=>a<b?a:b;
const nonnegative=n=>n<0n?0n:n;
function quoteTransferFee(policy,usage,amount,quotedTick){
  if(!policies.has(policy)||usagePolicies.get(usage)!==policy||!money(amount)||!tick(quotedTick)||
    BigInt(quotedTick)<BigInt(usage.observedTick)||BigInt(quotedTick)>=BigInt(usage.endTick))return null;
  const r=policy.tariffs[usage.tariff],n=BigInt(amount);
  const before=nonnegative(BigInt(r.freeQuota)-BigInt(usage.usedAmount)),after=nonnegative(before-n);
  const excess=nonnegative(n-before);
  const base=r.crossing==='whole-transfer'&&excess>0n?n:excess;
  const numerator=base*BigInt(r.feeNumerator),denominator=BigInt(r.feeDenominator),remainder=numerator%denominator;
  const roundUp=r.rounding==='ceil'?remainder!==0n:r.rounding==='half-up'?2n*remainder>=denominator:false;
  const fee=min(numerator/denominator+(roundUp?1n:0n),BigInt(r.feeCap));
  const debit=n+fee;
  if(debit>MAX)return null;
  return Object.freeze({kind:'estimate',settlementAllowed:false,...usage,quotedTick,amount,
    quotaRemainingBefore:before.toString(),quotaRemainingAfter:after.toString(),feeBase:base.toString(),fee:fee.toString(),debited:debit.toString()});
}
module.exports={createTransferPolicy,createTransferUsage,quoteTransferFee};
