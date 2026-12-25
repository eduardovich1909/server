'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createTransferPolicy,createTransferUsage,quoteTransferFee}=require('../packages/rp/economy/fleeca-transfer-policy');
const rule=(extra={})=>({freeQuota:'100',feeNumerator:'3',feeDenominator:'10',feeCap:'20',capBasis:'per-transfer',rounding:'ceil',crossing:'excess-only',...extra});
const terms=(extra={})=>({version:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing-principal',usageBasis:'principal',
  tariffs:{standard:rule(extra),premium:rule(extra),luxury:rule(extra)}});
const snapshot=(extra={})=>({policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing-principal',
  accountNumber:'12',tariff:'standard',periodId:'fixture-period',startTick:'100',endTick:'200',observedTick:'101',usedAmount:'90',...extra});
const estimate=(extra={},usage={},amount='15',tick='101')=>{
  const p=createTransferPolicy(terms(extra));return quoteTransferFee(p,createTransferUsage(p,snapshot(usage)),amount,tick);
};
test('versioned policy needs explicit terms for all three tariffs, immutable defensive copy and no implicit zero fee',()=>{
  const raw=terms(),p=createTransferPolicy(raw);assert.ok(p);
  assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.tariffs)&&Object.isFrozen(p.tariffs.standard));
  raw.tariffs.standard.feeNumerator='99';assert.equal(p.tariffs.standard.feeNumerator,'3');
  for(const bad of [null,{}, {...terms(),version:'bad\n'}, {...terms(),timeBasis:undefined},{...terms(),usageScope:undefined},{...terms(),usageBasis:undefined},{...terms(),usageBasis:'fees'},
    {...terms(),tariffs:{standard:rule()}},{...terms(),tariffs:{...terms().tariffs,other:rule()}},
    ...[{freeQuota:100},{freeQuota:'01'},{freeQuota:'9007199254740992'},{feeNumerator:'0'},{feeDenominator:'0'},
      {feeNumerator:'1.5'},{feeCap:'0'},{feeCap:undefined},{capBasis:undefined},{capBasis:'per-period'},{rounding:undefined},{rounding:'nearest'},{crossing:undefined},{crossing:'unknown'}].map(x=>terms(x))])
    assert.equal(createTransferPolicy(bad),null);
  assert.ok(createTransferPolicy(terms({freeQuota:'0'})));
  assert.equal(createTransferUsage(raw,snapshot()),null);
});
test('usage belongs to explicit policy, account, time basis, quota scope and half-open window; no guessed or stale usage',()=>{
  const p=createTransferPolicy(terms());
  const u=createTransferUsage(p,snapshot());assert.ok(Object.isFrozen(u));
  assert.equal(quoteTransferFee(p,{...u},'1','101'),null);
  assert.equal(quoteTransferFee(createTransferPolicy(terms()),u,'1','101'),null);
  for(const bad of [null,{},...[
    {policyVersion:'old'}, {timeBasis:'other'}, {usageScope:'other'}, {accountNumber:'0'}, {accountNumber:'9223372036854775808'},
    {accountNumber:12},{tariff:'unknown'}, {periodId:'x\n'},{startTick:'01'},{endTick:'100'},{observedTick:'99'},
    {observedTick:'200'},{usedAmount:undefined},{usedAmount:'-1'},{usedAmount:'9223372036854775808'}
  ].map(snapshot)])assert.equal(createTransferUsage(p,bad),null);
  for(const tick of [undefined,'100','200','01',101,'9223372036854775808'])assert.equal(quoteTransferFee(p,u,'1',tick),null);
  for(const amount of [undefined,'0','01','1.5',1,'9007199254740992'])assert.equal(quoteTransferFee(p,u,amount,'101'),null);
  assert.equal(quoteTransferFee(p,u,'1','199').fee,'0');
});
test('exact free quota boundary, explicit crossing and rounding modes, no estimated settlement permission',()=>{
  const free=estimate({}, {},'10');assert.equal(free.fee,'0');assert.equal(free.quotaRemainingBefore,'10');assert.equal(free.quotaRemainingAfter,'0');
  const excess=estimate();assert.deepEqual(excess,{
    kind:'estimate',settlementAllowed:false,policyVersion:'fixture-v1',timeBasis:'fixture-clock',usageScope:'fixture-outgoing-principal',usageBasis:'principal',
    accountNumber:'12',tariff:'standard',periodId:'fixture-period',startTick:'100',endTick:'200',observedTick:'101',quotedTick:'101',
    usedAmount:'90',amount:'15',quotaRemainingBefore:'10',quotaRemainingAfter:'0',feeBase:'5',fee:'2',debited:'17'});
  assert.equal(estimate({rounding:'floor'}).fee,'1');
  assert.equal(estimate({rounding:'half-up'}).fee,'2');
  assert.equal(estimate({rounding:'half-up'}, {},'14').fee,'1');
  const whole=estimate({crossing:'whole-transfer'});assert.equal(whole.feeBase,'15');assert.equal(whole.fee,'5');
  assert.equal(estimate({crossing:'whole-transfer'}, {},'10').fee,'0');
  assert.equal(estimate({}, {usedAmount:'100'},'1').fee,'1');
  assert.equal(estimate({}, {usedAmount:'1000'},'1').quotaRemainingBefore,'0');
  assert.equal(estimate({freeQuota:'0'}, {usedAmount:'0'},'1').fee,'1');
});
test('fee cap, exact BigInt multiplication/rounding and debit overflow at boundary',()=>{
  const max='9007199254740991';
  assert.equal(estimate({}, {usedAmount:'100'},'67').fee,'20');
  assert.equal(estimate({}, {usedAmount:'100'},'100000').fee,'20');
  assert.equal(estimate({freeQuota:'0',feeNumerator:max,feeDenominator:max,feeCap:max}, {usedAmount:'0'},'4503599627370495').debited,'9007199254740990');
  assert.equal(estimate({freeQuota:'0',feeNumerator:max,feeDenominator:max,feeCap:max}, {usedAmount:'0'},'4503599627370496'),null);
  assert.equal(estimate({freeQuota:max}, {usedAmount:'0'},max).debited,max);
  assert.equal(estimate({freeQuota:'0',feeNumerator:max,feeDenominator:'1',feeCap:'1'}, {usedAmount:'9223372036854775807'},'9007199254740990').debited,max);
});
test('each tariff uses its own explicit rules and snapshot mutation cannot change estimate',()=>{
  const raw=terms();raw.tariffs.premium=rule({freeQuota:'5',feeNumerator:'1',feeDenominator:'2',feeCap:'7',rounding:'floor'});
  raw.tariffs.luxury=rule({freeQuota:'200'});
  const p=createTransferPolicy(raw),source=snapshot({tariff:'premium',usedAmount:'0'});
  const usage=createTransferUsage(p,source);source.tariff='luxury';source.usedAmount='200';
  const premium=quoteTransferFee(p,usage,'12','101');
  assert.equal(premium.tariff,'premium');assert.equal(premium.feeBase,'7');assert.equal(premium.fee,'3');
  const luxury=quoteTransferFee(p,createTransferUsage(p,snapshot({tariff:'luxury',usedAmount:'0'})),'12','101');
  assert.equal(luxury.fee,'0');assert.equal(luxury.quotaRemainingAfter,'188');
  assert.ok(Object.isFrozen(premium)&&Object.isFrozen(luxury));
});
