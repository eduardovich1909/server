'use strict';

const {vehicleId}=require('./ownership');
// No default driving policy: caller supplies conservative observation limits
// after calibration. No timer, native mutation, DB write or gameplay event.
const monotonicMs=()=>Number(process.hrtime.bigint()/1000000n);
function createMovementObserver({readDriver,now=monotonicMs,minIntervalMs,maxGapMs,maxDistanceM,maxSpeedMps}){
  if(typeof readDriver!=='function'||typeof now!=='function'||
    !Number.isInteger(minIntervalMs)||minIntervalMs<100||
    !Number.isInteger(maxGapMs)||maxGapMs<minIntervalMs||maxGapMs>5000||
    !Number.isFinite(maxDistanceM)||maxDistanceM<=0||maxDistanceM>1000||
    !Number.isFinite(maxSpeedMps)||maxSpeedMps<=0||maxSpeedMps>300)throw new TypeError('Invalid movement observation policy');
  const baselines=new WeakMap();
  function read(player){
    try{
      const s=readDriver(player),time=now();
      if(!s||!s.identity||typeof s.identity!=='object'||!s.generation||typeof s.generation!=='object'||
        !vehicleId(s.vehicleId)||!/^[1-9][0-9]*(?![\s\S])/.test(s.vehicleId)||
        !Number.isSafeInteger(time)||time<0||!Number.isSafeInteger(s.dimension)||s.dimension<0)return null;
      const {x,y,z}=s.position;
      if(![x,y,z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000))return null;
      return {identity:s.identity,generation:s.generation,vehicleId:s.vehicleId,dimension:s.dimension,x,y,z,time};
    }catch(_err){return null;}
  }
  // The consumer must call reset on exit/enter/death/quit and any known
  // teleport or identity change, including ones between polling samples.
  function reset(p){baselines.delete(p);}
  function sample(p){
    if(!p||typeof p!=='object')return null;
    const s=read(p),before=baselines.get(p);
    if(!s){reset(p);return null;}
    if(!before||before.identity!==s.identity||before.generation!==s.generation||
       before.vehicleId!==s.vehicleId||before.dimension!==s.dimension){
      baselines.set(p,s);return null;
    }
    const elapsedMs=s.time-before.time;
    const distanceM=Math.hypot(s.x-before.x,s.y-before.y,s.z-before.z);
    if(elapsedMs<0||elapsedMs===0&&distanceM>0){reset(p);return null;}
    if(elapsedMs>maxGapMs||distanceM>maxDistanceM||distanceM*1000>maxSpeedMps*elapsedMs){
      baselines.set(p,s);return null;
    }
    if(elapsedMs<minIntervalMs)return null;
    baselines.set(p,s);
    // Straight-line displacement between two observations, not an odometer,
    // a trusted fuel rate, road route, engine status or proof of no cheating.
    return Object.freeze({identity:s.identity,generation:s.generation,vehicleId:s.vehicleId,dimension:s.dimension,elapsedMs,distanceM});
  }
  return {sample,reset};
}
module.exports={createMovementObserver};
