'use strict';
// Private owner-scoped term portfolio only. No payments, card rights, assumed
// time source or public calls. Existing receipt domain provides the data.
const {randomBytes}=require('crypto');
const {createFleecaAccess}=require('./fleeca-access');
const {readTermPortfolioPage}=require('./fleeca-term-deposits');
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v)&&v.length===32;
const basis=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,47}$/.test(v)&&!/\s/.test(v);
const tick=v=>v==='0'||typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&!/\s/.test(v)&&BigInt(v)<=9223372036854775807n;
const operations=Object.freeze([]);
function createTermDepositReadSession(config){
  const {db,readTermClock}=config||{};
  if(!db||typeof db.query!=='function'||typeof readTermClock!=='function')throw new TypeError('Invalid term portfolio read session');
  const access=createFleecaAccess(config),sessions=new WeakMap(),players=new WeakSet(),actors=new Set();
  const actor=b=>JSON.stringify([b.terms.owner,b.terms.characterId]);
  function current(player,s){return sessions.get(player)===s&&s.bound.current();}
  function invalidate(player){if(object(player)){sessions.delete(player);access.invalidate(player);}}
  // The trusted clock owner must supply a stable verified generation source
  // and explicit basis/tick, never data from client or the branch minute.
  function clock(player){
    try{
      const r=readTermClock(player);
      return r&&object(r.source)&&basis(r.timeBasis)&&tick(r.tick)?{source:r.source,timeBasis:r.timeBasis,tick:r.tick}:null;
    }catch(_){return null;}
  }
  function position(row,time){
    const placementReceipt=Object.freeze(row.placementReceipt),returnReceipt=row.returnReceipt?Object.freeze(row.returnReceipt):null;
    if(returnReceipt)return Object.freeze({state:row.state,maturityStatus:'returned',observedTick:null,placementReceipt,returnReceipt});
    const known=time&&time.timeBasis===placementReceipt.timeBasis&&BigInt(time.tick)>=BigInt(placementReceipt.startTick);
    return Object.freeze({state:row.state,maturityStatus:known?(BigInt(time.tick)>=BigInt(placementReceipt.maturityTick)?'matured':'not-matured'):'unknown',
      observedTick:known?time.tick:null,placementReceipt,returnReceipt:null});
  }
  async function run(player,s,afterKey){
    const a=actor(s.bound);
    if(players.has(player)||actors.has(a)||actors.size>=4)return {code:'pending'};
    players.add(player);actors.add(a);
    try{
      if(!current(player,s))return {code:'denied'};
      const {owner,characterId,siteId,kind}=s.bound.terms,before=clock(player);
      const result=await readTermPortfolioPage(db,{owner,characterId},afterKey);
      if(!current(player,s))return {code:'unknown'};
      if(result.code==='denied')return {code:'denied'};
      if(result.code!=='ready'){
        if(afterKey)return {code:'unknown'};
        return Object.freeze({...result,siteId,kind,operations});
      }
      if(s.accountNumber&&s.accountNumber!==result.accountNumber)return {code:'unknown'};
      const after=clock(player);
      const observed=before&&after&&before.source===after.source&&before.timeBasis===after.timeBasis&&BigInt(after.tick)>=BigInt(before.tick)?after:null;
      if(!current(player,s))return {code:'unknown'};
      s.accountNumber=result.accountNumber;s.nextKey=result.nextKey;s.nextToken=result.nextKey?randomBytes(16).toString('hex'):null;
      return Object.freeze({code:'ready',siteId,kind,accountNumber:result.accountNumber,cardAccess:'unverified',settlementAllowed:false,
        positions:Object.freeze(result.positions.map(r=>position(r,observed))),nextToken:s.nextToken,operations});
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
    const s={bound,nextKey:null,nextToken:null,accountNumber:null};sessions.set(player,s);
    let result=await run(player,s,null);
    if(['ready','unopened','unissued'].includes(result.code)&&!current(player,s))result={code:'unknown'};
    if(result.code!=='ready'&&sessions.get(player)===s)invalidate(player);
    return result;
  }
  async function page(player,nextToken,...extra){
    if(extra.length||!object(player)||!token(nextToken))return {code:'invalid'};
    if(players.has(player))return {code:'pending'};
    const s=sessions.get(player);
    if(!s||s.nextToken!==nextToken||!s.nextKey||!current(player,s))return {code:'denied'};
    const a=actor(s.bound);
    if(actors.has(a)||actors.size>=4)return {code:'pending'};
    const afterKey=s.nextKey;s.nextKey=null;s.nextToken=null;
    let result=await run(player,s,afterKey);
    if(result.code==='ready'&&!current(player,s))result={code:'unknown'};
    if(result.code!=='ready'&&sessions.get(player)===s)invalidate(player);
    return result;
  }
  return Object.freeze({open,page,invalidate});
}
module.exports={createTermDepositReadSession};
