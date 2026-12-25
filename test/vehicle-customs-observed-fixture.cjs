'use strict';
// Deliberately synthetic native IDs and locations, never runtime operator data.
const {customsDigest}=require('../packages/rp/vehicles/customs');
const {createCustomsObservationStore}=require('../packages/rp/vehicles/customs-observed');
const raw=()=>({version:'fixture-v1',locations:[{id:'fixture',point:{x:1,y:2,z:3,dimension:0},radius:4}],models:[{model:'sultan',slots:[
  {key:'engine',category:'performance',label:'Fixture engine',nativeSlot:700,kind:'index',options:[{key:'stock',label:'Fixture stock',nativeValue:71,price:'0'},{key:'level1',label:'Fixture level',nativeValue:72,price:'25'}]},
  {key:'turbo',category:'performance',label:'Fixture turbo',nativeSlot:701,kind:'toggle',options:[{key:'off',label:'Fixture off',nativeValue:false,price:'0'},{key:'on',label:'Fixture on',nativeValue:true,price:'10'}]}
]}]});
function fixtureStore(db,owner,characterId,vehicleId,options={}){
  const p={},identity=Object.freeze({owner,characterId}),generation={},original={identity,generation,vehicleId,position:{x:1,y:2,z:3},dimension:0};
  let d=original,selected=identity,allowed=true,permanent=true,time=100,obs={kind:'confirmed',revision:'native-a',values:[{slot:'engine',nativeValue:71},{slot:'turbo',nativeValue:false}]};
  const catalog=raw(),config={catalog,approved:{version:catalog.version,digest:customsDigest(catalog),registeredModels:['sultan']},nativeReadAccepted:true,
    garage:{observeDriver:()=>d},getIdentity:()=>selected,canTune:()=>allowed,observeInstalled:()=>obs,verifyPermanent:()=>permanent,now:()=>time,db,...options};
  return {p,identity,original,config,store:createCustomsObservationStore(config),driver:v=>d=v,selected:v=>selected=v,allowed:v=>allowed=v,permanent:v=>permanent=v,time:v=>time=v,obs:v=>obs=v};
}
const observation=(revision,engine=71,turbo=false,kind='confirmed')=>({kind,revision,values:[{slot:'engine',nativeValue:engine},{slot:'turbo',nativeValue:turbo}]});
module.exports={raw,fixtureStore,observation};
