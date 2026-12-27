'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createFleecaPresentation}=require('../packages/rp/economy/fleeca-presentation');
const receipt={receiptKey:'bank:transfer:fixture',kind:'transfer-out',amount:'10',fee:'2',bankAfter:'88',counterpartyAccountNumber:'2',counterpartyName:'Fixture'};
const ready={code:'ready',kind:'branch',account:{accountNumber:'1',bankBalance:'88',cardAccess:'unverified',settlementAllowed:false},history:[receipt],operations:[]};
test('private facade never authorizes payment or leaks raw receipt key, immutable exact history and fresh separate balance',async()=>{
  let data=ready;const player={},host={openBank:async()=>data,readBankReceipt:async()=>data,invalidate:()=>{}};
  const facade=createFleecaPresentation(host);
  const first=await facade.open(player,'branch');
  assert.equal(first.view.kind,'unavailable');assert.equal(first.view.balance,'88');assert.equal(first.view.payable,false);
  assert.equal(first.receipts.length,1);assert.ok(!JSON.stringify(first).includes(receipt.receiptKey));
  const token=first.receipts[0].token;
  data={...ready,account:{...ready.account,bankBalance:'77'}};
  const historical=await facade.receipt(player,token);
  assert.equal(historical.view.kind,'receipt');assert.equal(historical.view.balance,null);assert.equal(historical.view.amount,'10');assert.equal(historical.view.fee,'2');
  assert.equal(historical.view.total,'12');assert.equal(historical.view.payable,false);
  assert.equal((await facade.receipt({},token)).view.kind,'unavailable');
  assert.equal((await facade.receipt(player,token)).view.kind,'unavailable');
});
test('unopened ATM, changed account and missing history cannot fake receipt or open',async()=>{
  let data={code:'unopened',kind:'atm'};const player={},host={openBank:async()=>data,readBankReceipt:async()=>data,invalidate:()=>{}};
  const facade=createFleecaPresentation(host);
  assert.equal((await facade.open(player,'atm')).view.kind,'atm');
  data=ready;const first=await facade.open(player,'branch');data={...ready,account:{...ready.account,accountNumber:'3'}};
  assert.equal((await facade.receipt(player,first.receipts[0].token)).view.kind,'unknown');
  data={code:'unknown'};assert.equal((await facade.open(player,'branch')).view.kind,'unavailable');
});
test('same receipt key with changed terms or invalidated outstanding read is not historical proof',async()=>{
  let data=ready,resolve;
  const p={},host={openBank:()=>resolve?new Promise(r=>{resolve=r;}):Promise.resolve(data),readBankReceipt:async()=>data,invalidate:()=>{}};
  const facade=createFleecaPresentation(host);
  const first=await facade.open(p,'branch');
  data={...ready,history:[{...receipt,fee:'3'}]};
  assert.equal((await facade.receipt(p,first.receipts[0].token)).view.kind,'unknown');
  resolve=true;
  const pending=facade.open(p,'branch');
  facade.invalidate(p);resolve(ready);
  assert.equal((await pending).view.kind,'unavailable');
});
