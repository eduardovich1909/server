'use strict';
const {randomBytes}=require('crypto');
const {isMessageText,isMessageKey}=require('./messages');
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
  const presentationEnabled=messagesEnabled&&host.messagePresentationEnabled===true&&typeof host.acknowledgePresentedAt==='function'&&typeof host.recoverView==='function';let presentation=null;
  const senderEnabled=messagesEnabled&&['issueMessage','sendMessage','recoverMessage'].every(k=>typeof host[k]==='function');let dialogueRows=[],latestDialogue=false,sendAttempt=null,refreshDialogue=false,sendRejected=false;
  const durableDiscovery=messagesEnabled&&host.messageRecoveryDiscoveryEnabled===true&&['openMessageRecovery','leaveMessageRecovery','recoverMessageRow','resumeMessageRecovery'].every(k=>typeof host[k]==='function');let discovery=null;
  const routeEnabled=host.garageRouteEnabled===true&&typeof host.requestGarageRoute==='function';let routeSelection=null,routeUncertain=false;
  const contactsEnabled=['openContacts','leaveContacts','refreshContacts','offerRemove','offerAdd','applyContact'].every(k=>typeof host[k]==='function');let book=null,bookPage=null,contactIntent=null;
  const contactKinds=['contacts','contactsLoading','contactsError','contactConfirm','contactPending','contactRecovery','contactUnavailable','contactNoTarget'];
  const generation=randomBytes(16).toString('hex');let active=true,started=false,handle=null,garage=null,page=null,state=null,seq=0,busy=false,last=0,expires=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<last||t>Number.MAX_SAFE_INTEGER-TTL)return null;last=t;return t;}catch(_){return null;}}
  function live(){try{return active&&current()===true&&time()!==null;}catch(_){return false;}}
  function invalidate(){if(!active)return;active=false;page=null;state=null;presentation=null;routeSelection=null;dialogueRows=[];sendAttempt=null;discovery=null;if(handle){try{host.close(player,handle);}catch(_){}handle=null;}try{emit('hide',generation);}catch(_){}}
  function publish(kind,fields={}){presentation=null;if(!live()){invalidate();return false;}state=Object.freeze({kind,seq:++seq,...fields});try{emit('state',generation,state);return true;}catch(_){invalidate();return false;}}
  async function start(){if(started||!live())return false;started=true;let result;try{result=await host.open(player);}catch(_){invalidate();return false;}
    if(!result||result.code!=='opened'){invalidate();return false;}if(!live()){try{host.close(player,result.handle);}catch(_){}invalidate();return false;}
    handle=result.handle;try{emit('bind',generation);}catch(_){invalidate();return false;}return publish('lock');}
  function error(){routeSelection=null;page=null;expires=0;return publish('error');}
  function accept(result){routeSelection=null;if(!live()){invalidate();return false;}if(result?.code!=='garage'||!object(result.garage)||!object(result.snapshot)||!Array.isArray(result.vehicles)||result.vehicles.length>25||typeof result.hasMore!=='boolean'||!result.vehicles.every(r=>object(r.row)&&validVehicle(r)))return error();
    garage=result.garage;page={snapshot:result.snapshot,rows:result.vehicles.map(r=>Object.freeze({row:r.row,model:r.model,label:r.label,registryState:r.registryState})),hasMore:result.hasMore};
    expires=time()+TTL;return publish('list',{vehicles:Object.freeze(page.rows.map(dto)),hasMore:page.hasMore,remainingMs:TTL});}
  function home(){return publish('home',{...(messagesEnabled?{messagesEnabled:true}:{}),...(contactsEnabled?{contactsEnabled:true}:{})});}
  function clearMessages(){if(discovery)host.leaveMessageRecovery(player,discovery.handle);discovery=null;if(conversation)host.leave(player,conversation);else if(threads)host.leaveThreads(player,threads);threads=null;threadPage=null;conversation=null;ticket=null;nickname=null;hasOlder=false;dialogueRows=[];latestDialogue=false;sendAttempt=null;refreshDialogue=false;sendRejected=false;}
  function messageError(){clearMessages();expires=0;return publish('messagesError');}
  function acceptThreads(r){if(!live()){invalidate();return false;}if(r?.code!=='threads'||!object(r.list)||!object(r.snapshot)||!Array.isArray(r.conversations)||r.conversations.length>25||typeof r.hasOlder!=='boolean'||!r.conversations.every(c=>object(c.row)&&validNickname(c.nickname)&&validMessage(c.message)&&[true,false,null].includes(c.unread)))return messageError();
    threads=r.list;threadPage={snapshot:r.snapshot,rows:r.conversations.map(c=>({row:c.row,nickname:c.nickname})),hasOlder:r.hasOlder};expires=time()+TTL;return publish('threads',{threads:Object.freeze(r.conversations.map(c=>Object.freeze({nickname:c.nickname,...messageDto(c.message),unread:c.unread}))),hasOlder:r.hasOlder,remainingMs:TTL,...(senderEnabled?{composeEnabled:true}:{})});}
  function dialogueDto(){return Object.freeze(dialogueRows.map(messageDto));}
  function publishDialogue(){return publish('dialogue',{nickname,messages:dialogueDto(),hasOlder,remainingMs:Math.max(1,expires-time()),...(senderEnabled&&latestDialogue?{sendEnabled:true}:{}),...(refreshDialogue?{refreshEnabled:true}:{}),...(sendRejected?{sendRejected:true}:{})});}
  function acceptDialogue(r,latest=true,compose=false){if(!live()){invalidate();return false;}if(r?.code!=='view'||!object(r.ticket)||!Array.isArray(r.messages)||r.messages.length>25||!r.messages.every(validMessage)||typeof r.hasOlder!=='boolean')return messageError();
    ticket=r.ticket;hasOlder=r.hasOlder;dialogueRows=r.messages.map(m=>Object.freeze({id:m.id,...messageDto(m)}));latestDialogue=latest;refreshDialogue=!latest;sendRejected=false;expires=time()+TTL;
    if(compose)return publish('compose',{nickname,sendEnabled:senderEnabled,remainingMs:TTL});
    const shown=publishDialogue();
    // Only a real exact history read, not a pending draft, a receipt-only
    // projection, compose screen or arbitrary browser-supplied messages.
    if(shown&&presentationEnabled&&live()&&state?.kind==='dialogue'){
      presentation={seq:state.seq,ticket,conversation,expiresAt:expires,status:'ready',display:Object.freeze([...state.messages].reverse()),nickname:state.nickname,hasOlder:state.hasOlder};
    }
    return shown;}
  function presentationLive(p){if(!p||presentation!==p||!live())return false;const t=time();return t!==null&&t<p.expiresAt&&state?.kind==='dialogue'&&state.seq===p.seq&&conversation===p.conversation&&ticket===p.ticket;}
  // Host-only capture tells the owning verified display system what exact
  // page was supplied. It is NOT evidence that any part was actually seen.
  function captureDialoguePresentation(g,s,...extra){
    const p=presentation;
    if(extra.length||!presentationEnabled||busy||g!==generation||s!==p?.seq||!presentationLive(p))return {code:'denied'};
    return Object.freeze({code:'presentation',ticket:p.ticket,generation,seq:p.seq,nickname:p.nickname,messages:p.display,hasOlder:p.hasOlder});
  }
  async function acknowledgeDialogue(g,s,t,...extra){
    const p=presentation;
    if(extra.length||!presentationEnabled||busy||g!==generation||!p||s!==p.seq||t!==p.ticket||!presentationLive(p))return {code:'denied'};
    if(p.status!=='ready')return {code:p.status==='unknown'?'unknown':'denied'};
    busy=true;
    try{const result=await host.acknowledgePresentedAt(player,p.conversation,p.ticket,()=>presentationLive(p));
      if(!live()){invalidate();return {code:'unknown'};}
      if(!presentationLive(p))return {code:'unknown'};
      const code=result?.code;if(code==='notPresented')return {code:'denied'};if(['rate','busy'].includes(code))return {code};if(code==='denied'){p.status='finished';return {code};}
      if(['advanced','unchanged','gap','no-incoming','unavailable'].includes(code)){p.status='finished';return {code};}
      p.status='unknown';return {code:'unknown'};
    }catch(_){p.status='unknown';if(!live())invalidate();return {code:'unknown'};}finally{busy=false;}
  }
  async function recoverDialogueAcknowledgement(g,s,t,...extra){
    const p=presentation;
    if(extra.length||!presentationEnabled||busy||g!==generation||!p||s!==p.seq||t!==p.ticket||p.status!=='unknown'||!presentationLive(p))return {code:'denied'};
    busy=true;
    try{const result=await host.recoverView(player,p.conversation,p.ticket);
      if(!live()){invalidate();return {code:'unknown'};}
      if(!presentationLive(p))return {code:'unknown'};
      if(result?.code==='settled'){p.status='finished';return {code:'settled'};}
      return {code:['denied','rate','busy'].includes(result?.code)?result.code:'unknown'};
    }catch(_){if(!live())invalidate();return {code:'unknown'};}finally{busy=false;}
  }
  function attemptState(kind,checking=false){if(!live()){invalidate();return false;}if(time()>=expires)dialogueRows=[];return publish(kind,{nickname,messages:dialogueDto(),draft:sendAttempt.text,remainingMs:Math.max(1,expires-time()),...(checking?{checking:true}:{})});}
  function acceptReceipt(result,expected){if(!live()){invalidate();return false;}
    const r=result?.receipt,record={id:r?.id,text:sendAttempt.text,timestamp:r?.timestamp,direction:'outgoing'};
    if(!expected.includes(result?.code)||typeof record.id!=='string'||!/^[1-9][0-9]{0,18}$/.test(record.id)||!validMessage(record))return false;
    if(time()>=expires)dialogueRows=[];
    dialogueRows=[Object.freeze(record),...dialogueRows.filter(m=>m.id!==record.id)].slice(0,25);
    // Receipt confirms this message only, never delivery/read or a complete
    // latest list. A separate read refresh replaces the bounded projection.
    sendAttempt=null;ticket=null;hasOlder=false;latestDialogue=true;refreshDialogue=true;sendRejected=false;expires=time()+TTL;return publishDialogue();
  }
  // Same approved existing recovery UI: exact server-owned discovered row,
  // never a raw key/text from the browser. No resend or artificial ACK.
  async function resumeDiscovered(){
    if(!discovery?.proved)return false;
    const selected=await host.resumeMessageRecovery(player,discovery.handle,discovery.row);
    if(!live()){invalidate();return false;}
    if(selected?.code!=='selected'||!object(selected.conversation)||!validNickname(selected.contact?.nickname))return messageError();
    discovery=null;conversation=selected.conversation;nickname=selected.contact.nickname;
    return acceptDialogue(await host.read(player,conversation));
  }
  async function checkDiscovered(){
    if(!discovery||!live())return false;
    if(sendAttempt&&!attemptState('dialoguePending',true))return false;
    const result=await host.recoverMessageRow(player,discovery.handle,discovery.row);
    if(!live()){invalidate();return false;}
    if(['rate','busy'].includes(result?.code)&&sendAttempt)return attemptState('dialogueUnknown');
    if(result?.code==='unknown'&&isMessageText(result.text)){
      sendAttempt=Object.freeze({text:result.text});dialogueRows=[];latestDialogue=false;refreshDialogue=false;expires=time()+TTL;
      return attemptState('dialogueUnknown');
    }
    if(result?.code==='settled'&&result.historical===true&&isMessageText(result.text)&&validMessage({text:result.text,timestamp:result.receipt?.timestamp,direction:'outgoing'})){
      discovery.proved=true;sendAttempt=null;
      // Resume and read actual full current related history, never fabricate
      // a conversation or claim an old historical receipt is the latest.
      return resumeDiscovered();
    }
    // Missing proof or original relation invalidation is not an empty
    // conversation. Drop stale displayed draft instead of claiming current.
    return messageError();
  }
  // Explicitly opt-in host only. Automatically checks pending on Messages
  // open; older settled history never replaces the normal list unsolicited.
  async function openMessages(discoverHistory=false){
    clearMessages();
    if(durableDiscovery){
      const found=await host.openMessageRecovery(player,handle);if(!live()){invalidate();return false;}
      if(found?.code==='discovered'){
        if(!object(found.discovery)||!object(found.row)||!validNickname(found.nickname)||typeof found.pending!=='boolean')return messageError();
        discovery={handle:found.discovery,row:found.row,proved:false,expiresAt:time()+30000};nickname=found.nickname;
        if(found.pending||discoverHistory)return checkDiscovered();
        clearMessages();
      }else if(found?.code!=='none'&&(found?.code!=='historicalUnavailable'||discoverHistory))return messageError();
    }
    return acceptThreads(await host.openMessageThreads(player,handle));
  }
  async function showMessageRecovery(g,s){if(!live()){invalidate();return false;}
    if(!durableDiscovery||!handle||busy||g!==generation||state?.seq!==s||!['home','threads'].includes(state.kind)||state.kind==='threads'&&time()>=expires)return false;
    busy=true;if(!publish('messagesLoading')){busy=false;return false;}
    try{return await openMessages(true);}catch(_){return active?messageError():false;}finally{busy=false;}
  }
  async function sendAction(text){if(!senderEnabled||!conversation||!latestDialogue||sendAttempt||!isMessageText(text)||time()>=expires)return false;
    busy=true;try{const issued=host.issueMessage(player,conversation,text);if(!live()){invalidate();return false;}if(issued?.code!=='issued'||!isMessageKey(issued.operationKey)){refreshDialogue=true;latestDialogue=false;sendRejected=true;return publishDialogue();}
      sendAttempt=Object.freeze({key:issued.operationKey,text});
      if(!attemptState('dialoguePending')||!live())return false;
      const result=await host.sendMessage(player,conversation,sendAttempt.key);if(!live()){invalidate();return false;}
      if(result?.code==='recoveryRequired'&&durableDiscovery)return await openMessages(true);
      if(['persisted','replayed'].includes(result?.code)){if(acceptReceipt(result,['persisted','replayed']))return true;return active?attemptState('dialogueUnknown'):false;}
      if(!['denied','invalid','unavailable','conflict','rate','busy'].includes(result?.code))return attemptState('dialogueUnknown');
      // Definite refusal is not an invitation to replay; read again before a
      // new explicitly entered text. Do not present a green unconfirmed bubble.
      sendAttempt=null;latestDialogue=false;refreshDialogue=true;sendRejected=true;return publishDialogue();
    }catch(_){return active?(sendAttempt?attemptState('dialogueUnknown'):messageError()):false;}finally{busy=false;}}
  async function recoverAction(){if(!sendAttempt||!conversation&&!discovery)return false;busy=true;
    if(discovery){try{return await checkDiscovered();}catch(_){return active?messageError():false;}finally{busy=false;}}
    try{if(!attemptState('dialoguePending',true)||!live())return false;
      const result=await host.recoverMessage(player,conversation,sendAttempt.key,sendAttempt.text);if(!live()){invalidate();return false;}
      if(result?.code==='settled'&&acceptReceipt(result,['settled']))return true;
      return active?attemptState('dialogueUnknown'):false;
    }catch(_){return active?attemptState('dialogueUnknown'):false;}finally{busy=false;}}
  async function messageAction(name,args,kind,compose=false){
    if(kind==='dialogueUnknown'||kind==='dialoguePending')return kind==='dialogueUnknown'&&name==='recoverMessage'&&!args.length?recoverAction():false;
    if(name==='sendMessage'&&['dialogue','compose'].includes(kind)&&args.length===1)return sendAction(args[0]);
    if(name==='compose'&&kind==='threads'&&!args.length&&senderEnabled){clearMessages();expires=time()+TTL;return publish('compose',{nickname:null,sendEnabled:false,remainingMs:TTL});}
    if((name==='home'||name==='back')&&!args.length&&['threads','messagesError'].includes(kind)){clearMessages();return home();}
    if(name==='home'&&['dialogue','compose'].includes(kind)&&!args.length){clearMessages();return home();}
    const open=(name==='messages'&&kind==='home'||name==='messagesRefresh'&&['threads','messagesError'].includes(kind)||name==='back'&&['dialogue','compose'].includes(kind))&&!args.length;
    const next=name==='olderThreads'&&kind==='threads'&&!args.length&&threadPage?.hasOlder;
    const select=name==='thread'&&kind==='threads'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<threadPage?.rows.length;
    const older=name==='olderMessages'&&kind==='dialogue'&&!args.length&&hasOlder;
    const refresh=name==='dialogueRefresh'&&kind==='dialogue'&&!args.length&&conversation&&refreshDialogue;
    if(!open&&!next&&!select&&!older&&!refresh)return false;
    busy=true;if(!publish('messagesLoading')){busy=false;return false;}
    try{if(open)return await openMessages();
      if(next)return acceptThreads(await host.olderThreads(player,threads,threadPage.snapshot));
      if(older)return acceptDialogue(await host.older(player,conversation,ticket),false);
      if(refresh)return acceptDialogue(await host.read(player,conversation));
      const row=threadPage.rows[args[0]],cap=host.targetFromThread(player,threads,threadPage.snapshot,row.row);if(cap?.code!=='target'||!live())return messageError();
      const selected=await host.select(player,handle,cap.target);if(!live()){invalidate();return false;}if(selected?.code!=='selected'||!object(selected.conversation)||!validNickname(selected.contact?.nickname))return messageError();
      threads=null;threadPage=null;conversation=selected.conversation;nickname=selected.contact.nickname;return acceptDialogue(await host.read(player,conversation),true,compose);
    }catch(_){return active?messageError():false;}finally{busy=false;}
  }
  // Exact server-owned observed thread handoff only; not a browser action.
  async function composeFromThread(g,s,index){if(!live()){invalidate();return false;}
    if(!senderEnabled||!handle||busy||g!==generation||state?.seq!==s||state.kind!=='threads'||time()>=expires||!Number.isInteger(index)||index<0||index>=threadPage.rows.length)return false;
    return messageAction('thread',[index],'threads',true);
  }
  function clearContacts(){if(book)host.leaveContacts(player,book);book=null;bookPage=null;contactIntent=null;}
  function contactError(kind='contactsError'){bookPage=null;contactIntent=null;expires=0;return publish(kind);}
  function recovery(reason,names){expires=time()+TTL;return publish('contactRecovery',{reason,contacts:names,remainingMs:TTL});}
  function contactNames(){return Object.freeze(bookPage.rows.map(r=>r.nickname));}
  function acceptBook(r){if(!live()){invalidate();return false;}if(r?.code!=='book'||!object(r.book)||!object(r.snapshot)||!Array.isArray(r.contacts)||r.contacts.length>100||!r.contacts.every(c=>object(c.row)&&validNickname(c.nickname))){contactError();return false;}
    book=r.book;bookPage={snapshot:r.snapshot,rows:r.contacts.map(c=>Object.freeze({row:c.row,nickname:c.nickname})),addProof:r.addProof};contactIntent=null;expires=time()+TTL;return true;}
  function publishBook(){return publish('contacts',{contacts:contactNames(),remainingMs:Math.max(1,expires-time())});}
  function confirmContact(r,operation,expected){if(!live()){invalidate();return false;}if(r?.code!=='offered'||!object(r.ticket)||!validNickname(r.contact?.nickname)||(expected!==undefined&&r.contact.nickname!==expected)||time()>=expires)return contactError('contactUnavailable');
    contactIntent={ticket:r.ticket,operation};return publish('contactConfirm',{contacts:contactNames(),nickname:r.contact.nickname,operation,remainingMs:Math.max(1,expires-time())});}
  // Owning trusted host can explicitly hand off an observed thread row.
  // Not routed by browser action and never accepts a peer ID / public search.
  async function offerContactFromThread(g,s,index){if(!live()){invalidate();return false;}
    if(!contactsEnabled||!messagesEnabled||!handle||busy||g!==generation||state?.seq!==s||state.kind!=='threads'||time()>=expires||!Number.isInteger(index)||index<0||index>=threadPage.rows.length)return false;
    const source=threadPage.rows[index];busy=true;if(!publish('contactsLoading')){busy=false;return false;}
    try{const cap=host.targetFromThread(player,threads,threadPage.snapshot,source.row);if(cap?.code!=='target'||!object(cap.target)||!live())return contactError('contactUnavailable');
      const result=await host.openContacts(player,handle,cap.target);if(!live()){invalidate();return false;}threads=null;threadPage=null;
      if(!acceptBook(result))return false;if(!object(bookPage.addProof))return contactError('contactUnavailable');
      const offer=await host.offerAdd(player,book,bookPage.snapshot,bookPage.addProof);return confirmContact(offer,'add',source.nickname);
    }catch(_){return active?contactError('contactUnavailable'):false;}finally{busy=false;}}
  async function contactAction(name,args,kind){
    if((name==='home'||name==='back')&&!args.length&&kind!=='contactPending'&&kind!=='contactsLoading'){clearContacts();return home();}
    if(name==='contactNoTarget'&&kind==='contacts'&&!args.length){contactIntent=null;return publish('contactNoTarget');}
    if(name==='contactDone'&&kind==='contactNoTarget'&&!args.length){if(!bookPage||time()>=expires)return contactError('contactUnavailable');return publishBook();}
    if(name==='contactCancel'&&kind==='contactConfirm'&&!args.length){contactIntent=null;if(time()>=expires)return contactError('contactUnavailable');return publishBook();}
    if(name==='contactCancel'&&kind==='contactRecovery'&&!args.length){clearContacts();return home();}
    const read=(name==='contacts'&&kind==='home'||name==='contactRefresh'&&contactKinds.includes(kind)&&kind!=='contactPending'&&kind!=='contactsLoading')&&!args.length;
    const remove=name==='contactRemove'&&kind==='contacts'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&args[0]<bookPage?.rows.length;
    const apply=name==='contactApply'&&kind==='contactConfirm'&&!args.length&&contactIntent;
    if(!read&&!remove&&!apply)return false;
    if(!read&&time()>=expires)return contactError('contactUnavailable');
    busy=true;
    try{if(read){contactIntent=null;bookPage=null;if(!publish('contactsLoading'))return false;const r=await (book?host.refreshContacts(player,book):host.openContacts(player,handle));if(!acceptBook(r)){if(live())book=null;return false;}return publishBook();}
      if(remove){const row=bookPage.rows[args[0]];return confirmContact(host.offerRemove(player,book,bookPage.snapshot,row.row),'remove',row.nickname);}
      const intent=contactIntent;contactIntent=null;const oldNames=contactNames();bookPage=null;if(!publish('contactPending')||!live())return false;
      const result=await host.applyContact(player,book,intent.ticket);if(!live()){invalidate();return false;}
      if(result?.code==='stale'||result?.code==='unknown')return recovery(result.code,oldNames);
      if(result?.code!==(intent.operation==='add'?'added':'removed'))return contactError('contactUnavailable');
      // Success does not fabricate a list; only a fresh own snapshot may
      // be displayed. A rate-limited or failed read remains unavailable.
      if(!publish('contactsLoading'))return false;if(!acceptBook(await host.refreshContacts(player,book)))return false;return publishBook();
    }catch(_){if(!active)return false;return apply?recovery('unknown',Object.freeze([])):contactError();}finally{busy=false;}
  }
  // Trusted owning host only; a browser cannot invoke this by action name.
  // The exact inspection already binds real ownership and the host's actual
  // presentation/consent proof. No arbitrary target, coordinates or ACK.
  function routeStatus(kind,vehicle){const t=time();return publish(kind,{vehicle:t!==null&&t<expires?vehicle:null,remainingMs:Math.max(1,expires-(t??expires))});}
  async function requestCurrentGarageRoute(g,s,...extra){
    if(!live()){invalidate();return {code:'denied'};}
    if(extra.length||!routeEnabled||routeUncertain||busy||g!==generation||s!==state?.seq||state.kind!=='detail'||!routeSelection||time()>=expires)return {code:'denied'};
    const exact=routeSelection,vehicle=state.vehicle;routeSelection=null;busy=true;
    try{
      if(!routeStatus('routePending',vehicle))return {code:'denied'};
      const result=await host.requestGarageRoute(player,garage,exact.snapshot,exact.row,exact.inspection);
      if(!live()){invalidate();return {code:'unknown'};}
      if(result?.code==='routed'){
        // Close only the exact still-current focus/phone handle after the
        // trusted transport confirms. No invented success notification.
        let closed=false;try{closed=host.close(player,handle)===true;}catch(_){}
        if(!closed){invalidate();return {code:'unknown'};}
        handle=null;invalidate();return {code:'routed'};
      }
      if(!['denied','unavailable','busy','rate','routed'].includes(result?.code)){routeUncertain=true;routeStatus('routeUnknown',vehicle);return {code:'unknown'};}
      if(time()>=expires)error();else publish('detail',{vehicle,remainingMs:Math.max(1,expires-time())});
      return {code:['denied','unavailable','busy','rate'].includes(result.code)?result.code:'denied'};
    }catch(_){routeUncertain=true;if(active&&live())routeStatus('routeUnknown',vehicle);else invalidate();return {code:'unknown'};}
    finally{busy=false;}
  }
  function pulse(){if(!live()){invalidate();return false;}if(discovery&&time()>=discovery.expiresAt)messageError();if(state&&['list','detail'].includes(state.kind)&&time()>=expires)error();if(state&&['routePending','routeUnknown'].includes(state.kind)&&state.vehicle&&time()>=expires)routeStatus(state.kind,null);if(state&&['threads','dialogue','compose'].includes(state.kind)&&time()>=expires)messageError();if(state?.kind==='dialogueUnknown'&&dialogueRows.length&&time()>=expires){dialogueRows=[];attemptState('dialogueUnknown');}if(state&&['contacts','contactConfirm'].includes(state.kind)&&time()>=expires)contactError('contactUnavailable');if(state?.kind==='contactRecovery'&&state.contacts.length&&time()>=expires)recovery(state.reason,Object.freeze([]));return true;}
  async function action(g,s,name,...args){if(!live()){invalidate();return false;}if(!handle||g!==generation||!state||s!==state.seq||typeof name!=='string')return false;
    if(name==='close'&&!args.length){invalidate();return true;}
    if(busy)return false;
    if(['list','detail'].includes(state.kind)&&time()>=expires&&name!=='refresh'&&name!=='close'){error();return false;}
    if(name==='unlock'&&state.kind==='lock'&&!args.length)return home();
    if(contactsEnabled&&(name==='contacts'&&state.kind==='home'||contactKinds.includes(state.kind)))return contactAction(name,args,state.kind);
    if(messagesEnabled&&(name==='messages'&&state.kind==='home'||['threads','dialogue','compose','dialoguePending','dialogueUnknown','messagesError','messagesLoading'].includes(state.kind))){if(['threads','dialogue','compose'].includes(state.kind)&&time()>=expires){messageError();return false;}return messageAction(name,args,state.kind);}
    if((name==='home'||name==='back')&&!args.length&&['list','error','home'].includes(state.kind)){
      if(garage)host.leaveGarage(player,garage);garage=null;page=null;routeSelection=null;return home();}
    const kind=state.kind;
    if(name==='inspect'&&kind==='list'&&args.length===1&&Number.isInteger(args[0])&&args[0]>=0&&page&&args[0]<page.rows.length){
      const row=page.rows[args[0]],snapshot=page.snapshot;routeSelection=null;busy=true;publish('loading');
      try{const result=await host.inspectGarageRow(player,garage,snapshot,row.row);if(!live()){invalidate();return false;}
        if(result?.code!=='vehicle'||!validVehicle(result.vehicle)||result.vehicle.model!==row.model)return error();
        expires=time()+TTL;
        if(routeEnabled&&(result.routeLocked===true||routeUncertain)){routeUncertain=true;return routeStatus('routeUnknown',dto(result.vehicle));}
        if(routeEnabled&&object(result.routeInspection))routeSelection={row:row.row,snapshot,inspection:result.routeInspection};
        return publish('detail',{vehicle:dto(result.vehicle),remainingMs:TTL});
      }catch(_){return active?error():false;}finally{busy=false;}}
    const open=name==='garage'&&kind==='home',refresh=(name==='refresh'&&['list','detail','error','routeUnknown'].includes(kind))||(name==='back'&&['detail','routeUnknown'].includes(kind)),next=name==='next'&&kind==='list'&&page?.hasMore;
    if(name==='home'&&['detail','routeUnknown'].includes(kind)&&!args.length){if(garage)host.leaveGarage(player,garage);garage=null;page=null;routeSelection=null;return home();}
    if(args.length||!open&&!refresh&&!next)return false;
    const snapshot=page?.snapshot;busy=true;publish('loading');
    try{const result=await (open||!garage?host.openGarage(player,handle):next?host.nextGaragePage(player,garage,snapshot):host.refreshGarage(player,garage));return accept(result);}
    catch(_){return active?error():false;}finally{busy=false;}}
  return Object.freeze({start,action,invalidate,pulse,offerContactFromThread,composeFromThread,showMessageRecovery,requestCurrentGarageRoute,captureDialoguePresentation,acknowledgeDialogue,recoverDialogueAcknowledgement});
}
module.exports={createGaragePresenter};
