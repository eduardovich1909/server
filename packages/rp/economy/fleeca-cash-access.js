'use strict';
// Private read-only branch/ATM account availability. Paid issuance is not
// current card access. Until verified monthly/fee/limit terms exist, neither
// deposit nor withdrawal is offered and there is no payment surface.
const {createFleecaAccess}=require('./fleeca-access');
const {readCashMoveAccount}=require('./fleeca');
const operations=Object.freeze([]);
const object=p=>p&&typeof p==='object';
function createCashMoveAvailability(config){
  const {db}=config||{};
  if(!db||typeof db.query!=='function')throw new TypeError('Invalid cash move availability');
  const access=createFleecaAccess(config),players=new WeakSet(),actors=new Set();
  async function inspect(player,siteId,...extra){
    if(extra.length||!object(player)||typeof siteId!=='string')return {code:'invalid'};
    if(players.has(player))return {code:'busy'};
    const bound=access.bind(player,siteId,'account-access');
    if(!bound)return {code:'denied'};
    const {owner,characterId,kind}=bound.terms,actor=JSON.stringify([owner,characterId]);
    if(actors.has(actor)||actors.size>=4)return {code:'busy'};
    players.add(player);actors.add(actor);
    try{
      if(!bound.current())return {code:'denied'};
      const row=await readCashMoveAccount(db,{owner,characterId});
      if(!bound.current()||!row)return {code:'denied'};
      return Object.freeze({...row,siteId:bound.terms.siteId,kind,operations});
    }catch(_){return {code:'unavailable'};}
    finally{players.delete(player);actors.delete(actor);}
  }
  return Object.freeze({inspect,invalidate:access.invalidate});
}
module.exports={createCashMoveAvailability};
