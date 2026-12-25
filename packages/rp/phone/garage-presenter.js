'use strict';
const {randomBytes}=require('crypto');
const TTL=8000;
const object=v=>v!==null&&typeof v==='object';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const validVehicle=r=>r&&typeof r.model==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(r.model)&&!/\s/.test(r.model)&&typeof r.label==='string'&&r.label.length>=1&&r.label.length<=96&&['unknown','stored','active','busy','unavailable'].includes(r.registryState)&&r.routeEnabled===false&&r.deliveryEnabled===false;
const validNickname=n=>typeof n==='string'&&n.length>0&&n.length<=96;
const validMessage=m=>m&&typeof m.text==='string'&&m.text.length>0&&m.text.length<=2048&&typeof m.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.timestamp)&&['incoming','outgoing'].includes(m.direction);
const messageDto=m=>Object.freeze({text:m.text,timestamp:m.timestamp,direction:m.direction});
const dto=r=>Object.freeze({model:r.model,label:r.label,registryState:r.registryState});
// Private bridge per browser/phone lifetime. Trusted owning host supplies
// current() for actual selected identity/focus lease and only local browser
// events. No event registration or network API.
function createGaragePresenter({host,player,current,emit,now=clock}={}){
  if(!object(player)||[current,emit,now].some(f=>typeof f!=='function')||!host||['open','close','openGarage','refreshGarage','leaveGarage','nextGaragePage','inspectGarageRow'].some(k=>typeof host[k]!=='function'))throw TypeError('Invalid phone presenter');
  const messagesEnabled=['openMessageThreads','olderThreads','leaveThreads','targetFromThread','select','read','older','leave'].every(k=>typeof host[k]==='function');let threads=null,threadPage=null,conversation=null,ticket=null,nickname=null,hasOlder=false;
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
  function home(){return publish('home',messagesEnabled?{messagesEnabled:true}:{});}
  function clearMessages(){if(conversation)host.leave(player,conversation);else if(threads)host.leaveThreads(player,threads);threads=null;threadPage=null;conversation=null;ticket=null;nickname=null;hasOlder=false;}
  function messageError(){clearMessages();expires=0;return publish('messagesError');}
  function acceptThreads(r){if(!live()){invalidate();return false;}if(r?.code!=='threads'||!object(r.list)||!object(r.snapshot)||!Array.isArray(r.conversations)||r.conversations.length>25||typeof r.hasOlder!=='boolean'||!r.conversations.every(c=>object(c.row)&&validNickname(c.nickname)&&validMessage(c.message)&&[true,false,null].includes(c.unread)))return messageError();
    threads=r.list;threadPage={snapshot:r.snapshot,rows:r.conversations.map(c=>({row:c.row,nickname:c.nickname})),hasOlder:r.hasOlder};expires=time()+TTL;return publish('threads',{threads:Object.freeze(r.conversations.map(c=>Object.freeze({nickname:c.nickname,...messageDto(c.message),unread:c.unread}))),hasOlder:r.hasOlder,remainingMs:TTL});}
  function acceptDialogue(r){if(!live()){invalidate();return false;}if(r?.code!=='view'||!object(r.ticket)||!Array.isArray(r.messages)||r.messages.length>25||!r.messages.every(validMessage)||typeof r.hasOlder!=='boolean')return messageError();ticket=r.ticket;hasOlder=r.hasOlder;expires=time()+TTL;return publish('dialogue',{nickname,messages:Object.freeze(r.messages.map(messageDto)),hasOlder,remainingMs:TTL});}
  async function messageAction(name,args,kind){
    if((name==='home'||name==='back')&&!args.length&&['threads','messagesError'].includes(kind)){clearMessages();return home();}
    if(name==='home'&&kind==='dialogue'&&!args.length){clearMessages();return home();}
    const open=(name==='messages'&&kind==='home'||name==='messagesRefresh'&&['threads','messagesError'].includes(kind)||name==='back'&&kind==='dialogue')&&!args.length;
    const next=name==='olderThreads'&&kind==='threads'&&!args.length&&threadPage?.hasOlder;
    const select=name==='thread'&&kind==='threads'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<threadPage?.rows.length;
    const older=name==='olderMessages'&&kind==='dialogue'&&!args.length&&hasOlder;
    if(!open&&!next&&!select&&!older)return false;
    busy=true;publish('messagesLoading');
    try{if(open){clearMessages();return acceptThreads(await host.openMessageThreads(player,handle));}
      if(next)return acceptThreads(await host.olderThreads(player,threads,threadPage.snapshot));
      if(older)return acceptDialogue(await host.older(player,conversation,ticket));
      const row=threadPage.rows[args[0]],cap=host.targetFromThread(player,threads,threadPage.snapshot,row.row);if(cap?.code!=='target'||!live())return messageError();
      const selected=await host.select(player,handle,cap.target);if(!live()){invalidate();return false;}if(selected?.code!=='selected'||!object(selected.conversation)||!validNickname(selected.contact?.nickname))return messageError();
      threads=null;threadPage=null;conversation=selected.conversation;nickname=selected.contact.nickname;return acceptDialogue(await host.read(player,conversation));
    }catch(_){return active?messageError():false;}finally{busy=false;}
  }
  function pulse(){if(!live()){invalidate();return false;}if(state&&['list','detail'].includes(state.kind)&&time()>=expires)error();if(state&&['threads','dialogue'].includes(state.kind)&&time()>=expires)messageError();return true;}
  async function action(g,s,name,...args){if(!live()){invalidate();return false;}if(!handle||g!==generation||!state||s!==state.seq||typeof name!=='string')return false;
    if(name==='close'&&!args.length){invalidate();return true;}
    if(busy)return false;
    if(['list','detail'].includes(state.kind)&&time()>=expires&&name!=='refresh'&&name!=='close'){error();return false;}
    if(name==='unlock'&&state.kind==='lock'&&!args.length)return home();
    if(messagesEnabled&&(name==='messages'&&state.kind==='home'||['threads','dialogue','messagesError','messagesLoading'].includes(state.kind))){if(['threads','dialogue'].includes(state.kind)&&time()>=expires){messageError();return false;}return messageAction(name,args,state.kind);}
    if((name==='home'||name==='back')&&!args.length&&['list','error','home'].includes(state.kind)){
      if(garage)host.leaveGarage(player,garage);garage=null;page=null;return home();}
    const kind=state.kind;
    if(name==='inspect'&&kind==='list'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&page&&args[0]<page.rows.length){
      const row=page.rows[args[0]],snapshot=page.snapshot;busy=true;publish('loading');
      try{const result=await host.inspectGarageRow(player,garage,snapshot,row.row);if(!live()){invalidate();return false;}
        if(result?.code!=='vehicle'||!validVehicle(result.vehicle)||result.vehicle.model!==row.model)return error();
        expires=time()+TTL;return publish('detail',{vehicle:dto(result.vehicle),remainingMs:TTL});
      }catch(_){return active?error():false;}finally{busy=false;}}
    const open=name==='garage'&&kind==='home',refresh=(name==='refresh'&&['list','detail','error'].includes(kind))||(name==='back'&&kind==='detail'),next=name==='next'&&kind==='list'&&page?.hasMore;
    if(name==='home'&&kind==='detail'&&!args.length){if(garage)host.leaveGarage(player,garage);garage=null;page=null;return home();}
    if(args.length||!open&&!refresh&&!next)return false;
    const snapshot=page?.snapshot;busy=true;publish('loading');
    try{const result=await (open||!garage?host.openGarage(player,handle):next?host.nextGaragePage(player,garage,snapshot):host.refreshGarage(player,garage));return accept(result);}
    catch(_){return active?error():false;}finally{busy=false;}}
  return Object.freeze({start,action,invalidate,pulse});
}
module.exports={createGaragePresenter};
