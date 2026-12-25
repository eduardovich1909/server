'use strict';
// Structural/cross-reference conformance only. Caller obtains independent
// operator-authorized evidence and a real registered-model list; this module
// never fetches assets, claims GTA acceptance or installs a native host.
const {createFuelCatalog}=require('./fuel-profile');
const {normalizeStationLocations}=require('./station-context');
const {createTypedFuelPolicy}=require('./typed-fuel-quotes');
const {createLiquidPolicy}=require('./typed-fuel-contents');
const keys=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.prototype.hasOwnProperty.call(o,k));
const safeModel=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v)&&!/\s/.test(v);
const safeKey=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(v)&&!/\s/.test(v);
const digest=v=>typeof v==='string'&&v.length===64&&/^[0-9a-f]{64}$/.test(v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function freeze(o){
  if(o&&typeof o==='object'&&!Object.isFrozen(o)){for(const v of Object.values(o))freeze(v);Object.freeze(o);}
  return o;
}
function locations(raw){
  if(!Array.isArray(raw)||raw.some(s=>!keys(s,['id','point','radius'])||!keys(s.point,['x','y','z','dimension'])))return null;
  return normalizeStationLocations(raw);
}
function validateOperatorFuelProfile(raw,approved){
  // Only bounded generic error categories; no raw operator data returned.
  const invalid=reason=>({code:'invalid',reason});
  if(!keys(raw,['catalog','locations','policy','liquidPolicy'])||
    !keys(approved,['version','stations','models','assets','registeredModels']))return invalid('missingAuthority');
  const catalog=createFuelCatalog(raw.catalog),points=locations(raw.locations),
    sale=createTypedFuelPolicy({catalog:raw.catalog,policy:raw.policy},'typed-liquid-ml'),storage=createLiquidPolicy(raw.liquidPolicy);
  if(!catalog||!points||!sale||!storage)return invalid('shape');
  if(sale.version!==storage.version||approved.version!==sale.version)return invalid('version');
  if(points.length!==raw.catalog.stations.length||points.some(s=>!catalog.read(s.id))||
    raw.policy.stations.length!==raw.catalog.stations.length||raw.policy.models.length!==raw.catalog.models.length)return invalid('coverage');
  if(!Array.isArray(approved.stations)||approved.stations.length!==raw.catalog.stations.length||
    !Array.isArray(approved.models)||approved.models.length!==raw.catalog.models.length||
    !Array.isArray(approved.assets)||approved.assets.length<1||approved.assets.length>576||
    !Array.isArray(approved.registeredModels)||approved.registeredModels.length<1||approved.registeredModels.length>2048||
    new Set(approved.registeredModels).size!==approved.registeredModels.length||[...approved.registeredModels].some(m=>!safeModel(m)))return invalid('authorityCoverage');
  if([...approved.stations].some(s=>!keys(s,['station','location']))||
    [...approved.models].some(m=>!keys(m,['vehicle','storage','types'])||!Array.isArray(m.types)||m.types.length>4||new Set(m.types).size!==m.types.length||[...m.types].some(t=>!['Regular','Plus','Premium','Diesel'].includes(t))))return invalid('authorityShape');
  const trustedCatalog=createFuelCatalog({stations:approved.stations.map(s=>s.station),models:approved.models.map(m=>m.vehicle)});
  const trustedPoints=locations(approved.stations.map(s=>s.location));
  if(!trustedCatalog||!trustedPoints)return invalid('authorityShape');
  const pointMap=new Map(points.map(s=>[s.id,s])),trustedPointMap=new Map(trustedPoints.map(s=>[s.id,s]));
  const registry=new Map(),used=new Map(),registered=new Set(approved.registeredModels);
  for(const a of approved.assets){
    if(!keys(a,['key','kind','sha256'])||!safeKey(a.key)||!['station-logo','manufacturer-logo'].includes(a.kind)||
      !digest(a.sha256)||registry.has(a.key))return invalid('assetAuthority');
    registry.set(a.key,{key:a.key,kind:a.kind,sha256:a.sha256});
  }
  function useAsset(key,kind){
    const asset=registry.get(key);
    if(!asset||asset.kind!==kind)return false;
    used.set(key,asset);return true;
  }
  const stationRows=[],modelRows=[],saleModels=[],saleStations=[],liquidModels=[];
  const approvedModels=new Map(approved.models.map(m=>[m.vehicle.model,m]));
  const saleModelMap=new Map(raw.policy.models.map(m=>[m.model,m]));
  const saleStationMap=new Map(raw.policy.stations.map(s=>[s.stationId,s]));
  const liquidModelMap=new Map(raw.liquidPolicy.models.map(m=>[m.model,m]));
  for(const {id} of raw.catalog.stations){
    const station=catalog.read(id).station,trusted=trustedCatalog.read(id)?.station,loc=pointMap.get(id),approvedLoc=trustedPointMap.get(id);
    if(!trusted||!same(station,trusted)||!loc||!approvedLoc||!same(loc,approvedLoc)||!saleStationMap.has(id))return invalid('stationAuthority');
    if(!useAsset(station.logoKey,'station-logo'))return invalid('assetAuthority');
    stationRows.push(station);
    const stationPolicy=saleStationMap.get(id);
    saleStations.push({stationId:id,offers:stationPolicy.offers.map(o=>({type:o.type,pricePerLitre:o.pricePerLitre}))});
  }
  const first=stationRows[0].id;
  for(const {model} of raw.catalog.models){
    const metadata=catalog.read(first,model).vehicle,trusted=trustedCatalog.read(first,model)?.vehicle,
      approvedModel=approvedModels.get(model),quoteModel=saleModelMap.get(model),liquidModel=liquidModelMap.get(model);
    if(!trusted||!same(metadata,trusted)||!registered.has(model)||!approvedModel||!quoteModel)return invalid('modelAuthority');
    if(!useAsset(metadata.manufacturerLogoKey,'manufacturer-logo'))return invalid('assetAuthority');
    if(metadata.recommendedFuel==='Electro'){
      if(liquidModel||approvedModel.storage!=='electro-unconfigured'||approvedModel.types.length||
        quoteModel.storage!=='electro-unconfigured'||quoteModel.eligibleTypes.length)return invalid('storageAuthority');
    }else{
      if(!liquidModel||approvedModel.storage!==liquidModel.storage||quoteModel.storage!=='typed-liquid-ml'||
        !same([...approvedModel.types].sort(),[...liquidModel.types].sort())||
        !storage.allows(model,metadata.recommendedFuel)||quoteModel.eligibleTypes.some(t=>!storage.allows(model,t)))return invalid('storageAuthority');
      liquidModels.push({model,storage:'liquid-ml',types:[...liquidModel.types].sort()});
    }
    modelRows.push(metadata);
    saleModels.push({model,storage:quoteModel.storage,eligibleTypes:[...quoteModel.eligibleTypes].sort()});
  }
  if(liquidModels.length!==raw.liquidPolicy.models.length)return invalid('storageCoverage');
  // All rows projected/copy-owned; no native acceptance inferred from profile.
  const config=freeze({catalog:{stations:stationRows.sort((a,b)=>a.displayNumber-b.displayNumber),models:modelRows},
    locations:points,policy:{version:sale.version,models:saleModels,stations:saleStations},
    liquidPolicy:{version:storage.version,models:liquidModels},assets:[...used.values()],nativeReadAccepted:false});
  return Object.freeze({code:'candidate',nativeReady:false,activationAllowed:false,config});
}
module.exports={validateOperatorFuelProfile};
