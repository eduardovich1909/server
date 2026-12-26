const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeSnapshot,exactCost,select,quoteMatches}=require('../client_packages/regal/refuel/view');
const types=['Regular','Plus','Premium','Diesel','Electro'];
const bounds={headroomMl:4500,stepMl:1000,maxQuantityMl:4000,maxCost:'84',full:false};
const snapshot={code:'ready',station:{name:'Fixture',displayNumber:1,logoKey:'fixture'},vehicle:{name:'Fixture car',recommendedFuel:'Regular',manufacturerLogoKey:'fixture'},tank:{kind:'typed',type:'Regular',policyVersion:'v1',capacityMl:5000,remainingMl:500},balance:'100',purchaseEnabled:false,quotePolicyVersion:'v1',fuels:types.map(type=>({type,available:type==='Regular',pricePerLitre:type==='Regular'?'21':null,recommended:type==='Regular',eligible:type==='Regular',canQuote:type==='Regular',bounds:type==='Regular'?bounds:null}))};
if(require.main===module){
test('exact quantities and no full rounding',()=>{const s=normalizeSnapshot(snapshot);assert.ok(s);assert.equal(select(s,'Regular',4000).cost,'84');assert.equal(select(s,'Regular',4500),null);assert.equal(select(s,'Electro',1000),null);assert.equal(exactCost(500,'21'),null);assert.equal(s.fuels[0].bounds.full,false);});
test('invalid authorities and unknown tank fail closed',()=>{assert.equal(normalizeSnapshot({...snapshot,purchaseEnabled:true}),null);assert.equal(normalizeSnapshot({...snapshot,tank:{kind:'unknown',capacityMl:5000,remainingMl:500}}),null);assert.equal(normalizeSnapshot({...snapshot,fuels:[{...snapshot.fuels[0],bounds:{...bounds,full:true}},...snapshot.fuels.slice(1)]}),null);});
test('quote must match exact selection, storage policy, price and cost',()=>{const s=normalizeSnapshot(snapshot),q={code:'quoted',type:'Regular',quantityMl:4000,policyVersion:'v1',pricePerLitre:'21',expectedCost:'84',eligible:true,purchaseEnabled:true,bounds};assert.equal(quoteMatches(s,q,'Regular',4000),true);assert.equal(quoteMatches(s,{...q,expectedCost:'85'},'Regular',4000),false);assert.equal(quoteMatches(s,{...q,policyVersion:'v2'},'Regular',4000),false);});
}
module.exports={snapshot,bounds};
if(require.main===module)test('approved goods sprite is local bounded WebP, no PNG/network runtime dependency',()=>{
  const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'../client_packages/regal/refuel');
  const asset=fs.readFileSync(path.join(root,'assets/goods.webp'));
  assert.equal(asset.toString('ascii',0,4),'RIFF');assert.equal(asset.toString('ascii',8,12),'WEBP');
  assert.ok(asset.length<150000);assert.ok(!fs.existsSync(path.join(root,'assets/goods.png')));
  const css=fs.readFileSync(path.join(root,'style.css'),'utf8');
  assert.match(css,/url\(assets\/goods\.webp\);background-size:200% 200%/);
  for(const [item,position] of [['tools','right top'],['can','left top'],['oil','left bottom'],['battery','right bottom']])assert.ok(css.includes('.'+item+'{background-position:'+position+'}'));
});
if(require.main===module)test('old authoritative typed tank policy retains actual display without quote/payment bounds',()=>{
 const old={...snapshot,quotePolicyVersion:'v2',fuels:snapshot.fuels.map(f=>({...f,canQuote:false,bounds:null}))};
 const s=normalizeSnapshot(old);assert.ok(s);assert.equal(s.quotePolicyVersion,'v2');assert.deepEqual(s.tank,snapshot.tank);
 assert.equal(s.fuels[0].eligible,true);assert.equal(s.fuels[0].bounds,null);assert.equal(select(s,'Regular',4000),null);
 assert.equal(normalizeSnapshot({...old,fuels:snapshot.fuels}),null,'forged same-type bounds under old policy denied');
 assert.equal(normalizeSnapshot({...old,quotePolicyVersion:undefined}),null);
});
