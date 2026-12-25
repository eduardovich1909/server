'use strict';
const {randomBytes}=require('crypto');
const TTL=8000;
const object=v=>v!==null&&typeof v==='object';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const validVehicle=r=>r&&typeof r.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(r.model)&&!/\s/.test(r.model)&&typeof r.label==='string'&&r.label.length>=1&&r.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(r.registryState)&&r.routeEnabled===false&&r.deliveryEnabled===false;
const dto=r=>Object.freeze({model:r.model,label:r.label,registryState:r.registryState});
// Private bridge per browser/phone lifetime. Trusted owning host supplies
// current() for actual selected identity/focus lease and only local browser
// events. No event registration or network API.
function createGaragePresenter({host,player,current,emit,now=clock}={}){
  if(!object(player)||[current,emit,now].some(f=>typeof f!=='function')||!host||['open','close','openGarage','refreshGarage','leaveGarage','nextGaragePage','inspectGarageRow'].some(k=>typeof host[k]!=='function'))throw TypeError('Invalid phone presenter');
  const generation=randomBytes(16).toString('hex');let active=true,started=false,handle=null,garage=null,page=null,state=null,seq=0,busy=false,last=0,expires=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<last||t>Number.MAX_SAFE_INTEGER-TTL)return null;last=t;return t;}catch(_){return null;}}
  function live(){try{return active&&current()===true&&time()!==null;}catch(_){return false;}}
  function invalidate(){if(!active)return;active=false;page=null;state=null;if(handle){try{host.close(player,handle);}catch(_){}handle=null;}try{emit('hide',generation);}catch(_){}}
  function publish(kind,fields={}){if(!live()){invalidate();return false;}state=Object.freeze({kind,seq:++seq,...fields});try{emit('state',generation,state);return true;}catch(_){invalidate();return false;}}
  async function start(){if(started||!live())return false;started=true;let result;try{result=await host.open(player);}catch(_){invalidate();return false;}
    if(!result||result.code!=='opened'){invalidate();return false;}if(!live()){try{host.close(player,result.handle);}catch(_){}invalidate();return false;}
    handle=result.handle;try{emit('bind',generation);}catch(_){invalidate();return false;}return publish('lock');}
  function error(){page=null;expires=0;return publish('error');}
  function accept(result){if(!live()){invalidate();return false;}if(result?.code!=='garage'||!object(result.garage)||!object(result.snapshot)||!Array.isArray(result.vehicles)||result.vehicles.length>25||typeof result.hasMore!=='boolean'||!result.vehicles.every(r=>object(r.row)&&validVehicle(r)))return error();
    garage=result.garage;page={snapshot:result.snapshot,rows:result.vehicles.map(r=>Object.freeze({row:r.row,model:r.model,label:r.label,registryState:r.registryState})),hasMore:result.hasMore};
    expires=time()+TTL;return publish('list',{vehicles:Object.freeze(page.rows.map(dto)),hasMore:page.hasMore,remainingMs:TTL});}
  function pulse(){if(!live()){invalidate();return false;}if(state&&['list','detail'].includes(state.kind)&&time()>=expires)error();return true;}
  async function action(g,s,name,...args){if(!live()){invalidate();return false;}if(!handle||g!==generation||!state||s!==state.seq||typeof name!=='string')return false;
    if(name==='close'&&!args.length){invalidate();return true;}
    if(busy)return false;
    if(['list','detail'].includes(state.kind)&&time()>=expires&&name!=='refresh'&&name!=='close'){error();return false;}
    if(name==='unlock'&&state.kind==='lock'&&!args.length)return publish('home');
    if((name==='home'||name==='back')&&!args.length&&['list','error','home'].includes(state.kind)){
      if(garage)host.leaveGarage(player,garage);garage=null;page=null;return publish('home');}
    const kind=state.kind;
    if(name==='inspect'&&kind==='list'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&page&&args[0]<page.rows.length){
      const row=page.rows[args[0]],snapshot=page.snapshot;busy=true;publish('loading');
      try{const result=await host.inspectGarageRow(player,garage,snapshot,row.row);if(!live()){invalidate();return false;}
        if(result?.code!=='vehicle'||!validVehicle(result.vehicle)||result.vehicle.model!==row.model)return error();
        expires=time()+TTL;return publish('detail',{vehicle:dto(result.vehicle),remainingMs:TTL});
      }catch(_){return active?error():false;}finally{busy=false;}}
    const open=name==='garage'&&kind==='home',refresh=(name==='refresh'&&['list','detail','error'].includes(kind))||(name==='back'&&kind==='detail'),next=name==='next'&&kind==='list'&&page?.hasMore;
    if(name==='home'&&kind==='detail'&&!args.length){if(garage)host.leaveGarage(player,garage);garage=null;page=null;return publish('home');}
    if(args.length||!open&&!refresh&&!next)return false;
    const snapshot=page?.snapshot;busy=true;publish('loading');
    try{const result=await (open||!garage?host.openGarage(player,handle):next?host.nextGaragePage(player,garage,snapshot):host.refreshGarage(player,garage));return accept(result);}
    catch(_){return active?error():false;}finally{busy=false;}}
  return Object.freeze({start,action,invalidate,pulse});
}
module.exports={createGaragePresenter};
