'use strict';
// Uninstalled CLIENT-LOCAL cosmetic waypoint adapter. The owning trusted
// provider supplies exact server target/attempt/current guard; no public
// remote or CEF event, and no authority for money/world entities.
function createWaypointConfirmer({ui,nativeWaypointAccepted,getDimension}={}){
  const methods=['setNewWaypoint','isWaypointActive','getWaypointBlipEnumId','getFirstBlipInfoId','getBlipInfoIdCoord'];
  if(nativeWaypointAccepted!==true||!ui||methods.some(k=>typeof ui[k]!=='function')||typeof getDimension!=='function')
    throw new TypeError('Missing accepted client waypoint getter contract');
  return function place(attempt,point,guard,...extra){
    try{
      if(extra.length||!attempt||typeof attempt!=='object'||!point||typeof guard!=='function'||!Number.isSafeInteger(point.dimension)||point.dimension<0||
        !['x','y','z'].every(k=>Number.isFinite(point.position?.[k])&&Math.abs(point.position[k])<=100000))return null;
      const {x,y}=point.position,dimension=point.dimension,live=()=>guard()===true&&getDimension()===dimension&&guard()===true;
      if(!live())return null;
      // Documented client setter returns undefined; never use return as ack.
      ui.setNewWaypoint(x,y);
      function sample(){
        if(!live()||ui.isWaypointActive()!==true)return null;
        const sprite=ui.getWaypointBlipEnumId();if(!Number.isSafeInteger(sprite)||sprite<=0)return null;
        const id=ui.getFirstBlipInfoId(sprite);if(!Number.isSafeInteger(id)||id<=0)return null;
        const coord=ui.getBlipInfoIdCoord(id);
        if(!coord||!Number.isFinite(coord.x)||!Number.isFinite(coord.y)||coord.x!==x||coord.y!==y||
          ui.isWaypointActive()!==true||ui.getWaypointBlipEnumId()!==sprite||ui.getFirstBlipInfoId(sprite)!==id||!live())return null;
        return {sprite,id};
      }
      const a=sample(),b=sample();
      // Exact planar waypoint only; z/path/navigation quality are not proved.
      // No guessed tolerance, hardcoded sprite, automatic polling or retry.
      return a&&b&&a.sprite===b.sprite&&a.id===b.id&&live()?Object.freeze({kind:'confirmed',attempt,x,y,dimension}):null;
    }catch(_e){return null;}
  };
}
module.exports={createWaypointConfirmer};
