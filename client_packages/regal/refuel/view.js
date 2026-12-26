(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.RegalRefuelView=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const types=Object.freeze(['Regular','Plus','Premium','Diesel','Electro']);
  const ml=n=>Number.isInteger(n)&&n>=0&&n<=2147483647;
  const cash=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(s)&&BigInt(s)<=9007199254740991n;
  const name=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!/[\x00-\x1f]/.test(s);
  const version=s=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/.test(s)&&!/\s/.test(s);
  const liquid=t=>types.includes(t)&&t!=='Electro';
  function exactCost(q,p){if(!ml(q)||!q||!cash(p)||p==='0')return null;const n=BigInt(q)*BigInt(p);return n%1000n===0n&&n/1000n<=9007199254740991n?String(n/1000n):null;}
  function expectedBounds(t,p,b){
    const price=BigInt(p);let a=1000n,c=price;while(c){const r=a%c;a=c;c=r;}
    const step=1000n/a,head=t.capacityMl-t.remainingMl,limit=BigInt(b)*1000n/price;
    const max=(limit<BigInt(head)?limit:BigInt(head))/step*step;
    return {headroomMl:head,stepMl:Number(step),maxQuantityMl:Number(max),maxCost:String(max*price/1000n),full:head>0&&max===BigInt(head)};
  }
  function sameBounds(a,b){return !!a&&!!b&&['headroomMl','stepMl','maxQuantityMl','maxCost','full'].every(k=>a[k]===b[k]);}
  function normalizeSnapshot(s){
    if(!s||s.code!=='ready'||s.purchaseEnabled!==false||!version(s.quotePolicyVersion)||!s.station||!name(s.station.name)||!Number.isSafeInteger(s.station.displayNumber)||s.station.displayNumber<1||
      !s.vehicle||!name(s.vehicle.name)||!(s.vehicle.recommendedFuel===null||types.includes(s.vehicle.recommendedFuel))||!cash(s.balance)||!Array.isArray(s.fuels)||s.fuels.length!==5)return null;
    const t=s.tank;if(t!==null&&(!t||!ml(t.capacityMl)||!t.capacityMl||!ml(t.remainingMl)||t.remainingMl>t.capacityMl||
      !['typed','unknown'].includes(t.kind)||(t.kind==='typed'&&(!liquid(t.type)||!version(t.policyVersion)))))return null;
    if(t&&(!s.vehicle.recommendedFuel||s.vehicle.recommendedFuel==='Electro'))return null;
    const fuels=[];
    for(const type of types){
      const f=s.fuels.find(x=>x&&x.type===type),recommended=s.vehicle.recommendedFuel===null?null:s.vehicle.recommendedFuel===type;
      if(!f||typeof f.available!=='boolean'||typeof f.eligible!=='boolean'||typeof f.canQuote!=='boolean'||f.recommended!==recommended||
        (f.pricePerLitre!==null&&(!liquid(type)||!cash(f.pricePerLitre)||f.pricePerLitre==='0'||!f.available)))return null;
      if(f.eligible&&(!liquid(type)||!f.available||f.pricePerLitre===null))return null;
      const expected=f.eligible&&t&&t.kind==='typed'&&t.type===type&&t.policyVersion===s.quotePolicyVersion?expectedBounds(t,f.pricePerLitre,s.balance):null;
      if(f.bounds===null?expected!==null:!sameBounds(f.bounds,expected))return null;
      if(f.canQuote!==!!(expected&&expected.maxQuantityMl>0))return null;
      fuels.push({type,available:f.available,pricePerLitre:f.pricePerLitre,recommended,eligible:f.eligible,canQuote:f.canQuote,bounds:expected});
    }
    return {code:'ready',station:{name:s.station.name,displayNumber:s.station.displayNumber},vehicle:{name:s.vehicle.name,recommendedFuel:s.vehicle.recommendedFuel},tank:t?{kind:t.kind,capacityMl:t.capacityMl,remainingMl:t.remainingMl,...(t.kind==='typed'?{type:t.type,policyVersion:t.policyVersion}:{})}:null,balance:s.balance,fuels,purchaseEnabled:false,quotePolicyVersion:s.quotePolicyVersion};
  }
  function select(s,type,q){if(!s||s.tank?.kind!=='typed'||s.tank.policyVersion!==s.quotePolicyVersion||!version(s.quotePolicyVersion))return null;const f=s.fuels.find(r=>r.type===type);if(!f||!f.canQuote||!ml(q)||q<f.bounds.stepMl||q>f.bounds.maxQuantityMl||q%f.bounds.stepMl)return null;const cost=exactCost(q,f.pricePerLitre);return cost?{type,quantityMl:q,cost}:null;}
  function quoteMatches(s,q,type,quantity){const a=select(s,type,quantity),f=s&&s.fuels.find(r=>r.type===type);return !!(a&&q&&q.code==='quoted'&&q.type===type&&q.quantityMl===quantity&&q.policyVersion===s.quotePolicyVersion&&q.policyVersion===s.tank.policyVersion&&q.pricePerLitre===f.pricePerLitre&&q.expectedCost===a.cost&&q.eligible===true&&q.purchaseEnabled===true&&sameBounds(q.bounds,f.bounds));}
  function recoveryQuote(q){return q&&liquid(q.type)&&version(q.policyVersion)&&exactCost(q.quantityMl,q.pricePerLitre)===q.expectedCost&&q.expectedCost!==null?{type:q.type,policyVersion:q.policyVersion,quantityMl:q.quantityMl,pricePerLitre:q.pricePerLitre,expectedCost:q.expectedCost}:null;}
  function receiptMatches(q,r){return !!(q&&r&&r.type===q.type&&r.quantityMl===q.quantityMl&&r.policyVersion===q.policyVersion&&r.pricePerLitre===q.pricePerLitre&&r.cost===q.expectedCost&&ml(r.capacityMl)&&r.capacityMl>0&&ml(r.remainingMl)&&r.remainingMl>=r.quantityMl&&r.remainingMl<=r.capacityMl&&cash(r.balanceAfter));}
  return {types,normalizeSnapshot,exactCost,select,quoteMatches,receiptMatches,recoveryQuote,isPolicyVersion:version};
});
