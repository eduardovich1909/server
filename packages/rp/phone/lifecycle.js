'use strict';
const {isScope,isPhoneId,readIdentity}=require('./identity');
const {createMessageSession}=require('./message-session');
const {createMessageIntents}=require('./message-intents');
const {createConversationView}=require('./conversation-view');
const {listContacts,mutateContactAt}=require('./contacts');
const {listConversations}=require('./messages');
const {listUnreadConversations}=require('./message-read');
const {readRelatedTarget}=require('./related-target');
const {readGaragePage,readGarageVehicle}=require('./garage-read');
const {createOwnedVehicleRoute}=require('../vehicles/owned-route');
const MAX_PENDING=4,MAX_RATE=256,COOLDOWN=1000,READ_TTL=8000,BOOK_TTL=30000;
const object=p=>p!==null&&typeof p==='object';
const clock=()=>Number(process.hrtime.bigint()/1000000n);
const opaque=()=>Object.freeze({});
// Private host contract only, no event registration. All callbacks must read
// actual server/native-owned state; hasPresented must be trusted evidence of
// exact whole-page presentation + explicit acceptance, never a remote flag.
function createPhoneLifecycle({db,getSelectedIdentity,getPlayerGeneration,isPhoneAllowed,hasPresented,readGarageRegistryState,now=clock,durableMessages=false,messageRecoveryDiscovery=false,messagePresentationAccepted=false,garageRoute}={}){
  if(!db||typeof db.query!=='function'||typeof db.tx!=='function'||[getSelectedIdentity,getPlayerGeneration,isPhoneAllowed,hasPresented,now].some(f=>typeof f!=='function'))throw TypeError('Invalid phone lifecycle configuration');
  const routeBindings=new WeakMap(),routeUnknown=garageRoute?.unresolvedRoutes instanceof WeakSet?garageRoute.unresolvedRoutes:new WeakSet(),routePending=garageRoute?.pendingRoutes instanceof WeakSet?garageRoute.pendingRoutes:new WeakSet(),routeSpent=new WeakSet();
  const roots=new WeakMap(),pendingPlayers=new WeakSet(),pendingOwners=new Set(),rates=new Map();let lastTime=0;
  function time(){try{const t=now();if(!Number.isSafeInteger(t)||t<lastTime||t>Number.MAX_SAFE_INTEGER-BOOK_TTL)return null;lastTime=t;return t;}catch(_){return null;}}
  function observe(p){try{if(!object(p)||isPhoneAllowed(p)!==true)return null;
    const identity=getSelectedIdentity(p),generation=getPlayerGeneration(p);
    if(!isScope(identity)||!object(generation))return null;
    return {identity,generation,owner:identity.owner,characterId:identity.characterId};
  }catch(_){return null;}}
  function clear(p,s){if(roots.get(p)!==s)return;if(route){route.invalidate(p);routeBindings.delete(p);} s.conversation=null;s.selection=null;s.book=null;s.threads=null;s.target=null;s.garage=null;s.recovery=null;messages.invalidate(p);views.invalidate(p);}
  function drop(p,s){if(roots.get(p)!==s)return false;clear(p,s);roots.delete(p);return true;}
  function live(p,s){
    if(!s||roots.get(p)!==s)return false;
    const a=observe(p);if(!a||a.identity!==s.identity||a.generation!==s.generation||a.owner!==s.owner||a.characterId!==s.characterId){drop(p,s);return false;}return true;
  }
  function scenario(p){const s=roots.get(p);return live(p,s)&&s.ready&&s.conversation?s.conversation.scenario:null;}
  const common={db,getSelectedIdentity,getScenario:scenario,now,durableMessages};
  const messages=createMessageSession(common),views=createConversationView(common);
  const recovery=durableMessages===true&&messageRecoveryDiscovery===true?createMessageIntents(db):null;
  // This adapter is explicitly installed by an owning native host only.
  // Transport continues to own actual location proof and native ACK matching.
  const route=garageRoute?createOwnedVehicleRoute({
    garage:garageRoute.garage,now,nativeWaypointAccepted:garageRoute.nativeWaypointAccepted,placeWaypoint:garageRoute.placeWaypoint,
    getIdentity:p=>observe(p)?.identity,
    canUseRoute:(p,i,row)=>{const a=routeBindings.get(p);return !!a&&a.identity===i&&a.row===row&&routeCurrent(p,a);},
    resolveObservedRow:(p,i,row)=>{const a=routeBindings.get(p);return a&&a.identity===i&&a.row===row&&routeCurrent(p,a)?{vehicleId:a.found.id,model:a.found.model,lease:a.lease}:null;}
  }):null;
  function busy(p,o){return pendingPlayers.has(p)||pendingOwners.has(o)||pendingOwners.size>=MAX_PENDING;}
  function enter(p,o){pendingPlayers.add(p);pendingOwners.add(o);}function leavePending(p,o){pendingPlayers.delete(p);pendingOwners.delete(o);}
  function rate(o,k,t){for(const [key,r] of rates)if(t-r.last>=COOLDOWN)rates.delete(key);let r=rates.get(o);
    if(!r){if(rates.size>=MAX_RATE)return false;r={last:t};rates.set(o,r);}if(r[k]!==undefined&&t-r[k]<COOLDOWN)return false;r[k]=t;r.last=t;return true;}
  function phone(p,h){const s=roots.get(p);return s&&s.handle===h&&s.ready&&live(p,s)?s:null;}
  function conversation(p,h){const s=roots.get(p);return s&&s.ready&&s.conversation&&s.conversation.handle===h&&live(p,s)?{s,c:s.conversation}:null;}
  function active(p,x){return live(p,x.s)&&x.s.conversation===x.c;}
  async function open(p,...extra){
    if(extra.length||!object(p))return {code:'invalid'};
    const a=observe(p),t=time();if(!a||t===null)return {code:'denied'};
    if(busy(p,a.owner))return {code:'busy'};if(!rate(a.owner,'open',t))return {code:'rate'};
    const old=roots.get(p);if(old)drop(p,old);
    const s={...a,handle:opaque(),ready:false,conversation:null};roots.set(p,s);enter(p,s.owner);
    try{const own=await readIdentity(db,s),end=time();
      if(!live(p,s)||end===null||end>=t+READ_TTL)return {code:'denied'};
      if(!own||own.kind!=='identity')return {code:'unavailable'};
      s.phoneId=own.phoneId;s.ready=true;return {code:'opened',handle:s.handle};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,s.owner);if(!s.ready)drop(p,s);}
  }
  function close(p,h){const s=roots.get(p);return !!s&&s.handle===h&&drop(p,s);}
  function leave(p,h){const x=conversation(p,h);if(!x)return false;clear(p,x.s);return true;}
  async function select(p,h,target,...extra){
    if(extra.length||!object(p)||!object(target))return {code:'invalid'};
    const s=phone(p,h);if(!s)return {code:'denied'};
    const cap=targetFromHandle(p,s,target);if(!cap)return {code:'denied'};
    const peer=cap.peer;
    // Explicit switch cancels previous conversation even if earlier IO is
    // still in-flight; no completion from that IO may affect the new one.
    clear(p,s);
    const t=time();if(t===null)return {code:'denied'};
    if(busy(p,s.owner))return {code:'busy'};if(!rate(s.owner,'select',t))return {code:'rate'};
    const selection=opaque();s.selection=selection;enter(p,s.owner);
    try{const found=await readRelatedTarget(db,s,peer,cap.source),end=time();
      if(!live(p,s)||s.selection!==selection||end===null||end>=t+READ_TTL||end>=cap.expiresAt)return {code:'denied'};
      if(!found)return {code:'unavailable'};
      const c={handle:opaque(),scenario:Object.freeze({peerPhoneId:peer,source:cap.source}),page:null};s.conversation=c;
      return {code:'selected',conversation:c.handle,contact:found};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,s.owner);}
  }
  async function run(p,x,fn,mutation=false){
    if(!active(p,x))return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};
    enter(p,x.s.owner);
    try{const out=await fn();return active(p,x)?out:mutation&&out.code!=='denied'?{code:'unknown'}:{code:'denied'};}
    catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  async function readPage(p,h,older,ticket){
    const x=conversation(p,h);if(!x)return {code:'denied'};
    const old=x.c.page;if(older&&(!old||old.ticket!==ticket))return {code:'denied'};
    return run(p,x,async()=>{
      const page=older?await views.older(p,old.viewId):await views.open(p,x.c.scenario.peerPhoneId);
      if(!active(p,x))return {code:'denied'};
      if(page.code!=='view'){if(!['rate','busy','end'].includes(page.code))x.c.page=null;return page;}
      const proof=Object.freeze({messages:Object.freeze(page.messages.map(m=>Object.freeze({...m}))),peerPhoneId:x.c.scenario.peerPhoneId});
      // Opaque ticket is a server object reference, never a serializable event
      // ID. The trusted presentation verifier receives exact frozen contents.
      const next={ticket:opaque(),viewId:page.viewId,proof,claimed:false};x.c.page=next;
      return {code:'view',ticket:next.ticket,messages:page.messages.map(m=>({...m})),hasOlder:page.hasOlder,unread:{...page.unread}};
    });
  }
  async function read(p,h,...extra){if(extra.length)return {code:'invalid'};return readPage(p,h,false,null);}
  async function older(p,h,ticket,...extra){if(extra.length)return {code:'invalid'};return readPage(p,h,true,ticket);}
  async function acknowledgePresented(p,h,ticket,...extra){
    if(extra.length)return {code:'invalid'};
    const result=await acknowledgePresentedAt(p,h,ticket,()=>true);return result.code==='notPresented'?{code:'denied'}:result;
  }
  // Presenter owns the current published page/sequence lifetime. This
  // callback is trusted server code, never a client event or proof flag.
  async function acknowledgePresentedAt(p,h,ticket,renderCurrent,...extra){
    if(extra.length||typeof renderCurrent!=='function')return {code:'invalid'};
    const x=conversation(p,h);if(!x||!x.c.page||x.c.page.ticket!==ticket)return {code:'denied'};
    const page=x.c.page;
    const proofCurrent=()=>{try{return active(p,x)&&x.c.page===page&&renderCurrent()===true&&hasPresented(p,page.ticket,page.proof,x.s.identity,x.s.generation)===true&&active(p,x)&&x.c.page===page&&renderCurrent()===true;}catch(_){return false;}};
    return run(p,x,async()=>{
      if(page.claimed)return {code:'unknown'};
      if(!proofCurrent())return {code:'notPresented'};
      const out=await views.acknowledgeAt(p,page.viewId,proofCurrent);if(!['rate','busy'].includes(out.code))page.claimed=true;return out;
    },true);
  }
  async function recoverView(p,h,ticket,...extra){
    if(extra.length)return {code:'invalid'};const x=conversation(p,h);
    if(!x||!x.c.page||x.c.page.ticket!==ticket)return {code:'denied'};
    return run(p,x,()=>views.recover(p,x.c.page.viewId));
  }
  function issueMessage(p,h,text,...extra){
    if(extra.length)return {code:'invalid'};const x=conversation(p,h);if(!x)return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};return messages.issue(p,x.c.scenario.peerPhoneId,text);
  }
  async function sendMessage(p,h,key,...extra){if(extra.length)return {code:'invalid'};const x=conversation(p,h);return x?run(p,x,()=>messages.send(p,key),true):{code:'denied'};}
  async function recoverMessage(p,h,key,text,...extra){if(extra.length)return {code:'invalid'};const x=conversation(p,h);return x?run(p,x,()=>messages.recover(p,key,x.c.scenario.peerPhoneId,text)):{code:'denied'};}

  // Current exact conversation selected from a real observed own relation.
  // Only the trusted host may request this scoped historical reconciliation.
  async function recoverPendingMessage(p,h,...extra){if(extra.length)return {code:'invalid'};const x=conversation(p,h);return x?run(p,x,()=>messages.recoverPending(p)):{code:'denied'};}

  // Fresh durable owner discovery is a mutually exclusive mode. The exact
  // original relation and immutable row stay inside the server closure.
  function recoveryContext(p,h){const s=roots.get(p);return s&&s.ready&&s.recovery&&s.recovery.handle===h&&live(p,s)?{s,d:s.recovery}:null;}
  function recoveryLive(p,x){const t=time();return t!==null&&t<x.d.expiresAt&&live(p,x.s)&&x.s.recovery===x.d;}
  async function openMessageRecovery(p,h,...extra){
    if(extra.length)return {code:'invalid'};if(!recovery)return {code:'unavailable'};
    const s=phone(p,h);if(!s)return {code:'denied'};clear(p,s);if(busy(p,s.owner))return {code:'busy'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(s.owner,'messageDiscovery',t))return {code:'rate'};
    const d={handle:opaque(),row:null,expiresAt:t+READ_TTL,settledPeer:null};s.recovery=d;const x={s,d};
    enter(p,s.owner);
    try{const found=await recovery.discover(s,()=>recoveryLive(p,x));if(!recoveryLive(p,x))return {code:'denied'};
      if(found.code!=='discovered'){s.recovery=null;return found;}
      const end=time();if(end===null||end>=d.expiresAt)return {code:'denied'};d.row=found.row;d.expiresAt=end+BOOK_TTL;
      return {code:'discovered',discovery:d.handle,row:d.row,nickname:found.nickname,pending:found.pending};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,s.owner);if(!d.row&&s.recovery===d)s.recovery=null;}
  }
  function leaveMessageRecovery(p,h){const x=recoveryContext(p,h);if(!x)return false;clear(p,x.s);return true;}
  async function recoverMessageRow(p,h,row,...extra){
    if(extra.length||!object(row))return {code:'invalid'};const x=recoveryContext(p,h);
    if(!x||x.d.row!==row||!recoveryLive(p,x))return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'messageRowRecovery',t))return {code:'rate'};
    enter(p,x.s.owner);x.d.settledPeer=null;
    try{const current=()=>{const now=time();return now!==null&&now<t+READ_TTL&&recoveryLive(p,x);};
      const out=await recovery.recoverDiscovered(x.s,row,current);if(!current())return {code:'denied'};
      if(out.code!=='settled')return out;
      if(!isPhoneId(out.peer?.phoneId)||!['thread','contact'].includes(out.peer?.source))return {code:'unknown'};
      x.d.settledPeer=out.peer;
      return {code:'settled',historical:true,text:out.text,receipt:out.receipt};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  // After exact positive receipt only, continue into the real conversation,
  // not a reconstructed UI history. Recheck the original relation at use.
  async function resumeMessageRecovery(p,h,row,...extra){
    if(extra.length||!object(row))return {code:'invalid'};const x=recoveryContext(p,h),peer=x?.d.settledPeer;
    if(!x||x.d.row!==row||!peer||!recoveryLive(p,x))return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'select',t))return {code:'rate'};
    enter(p,x.s.owner);
    try{const found=await readRelatedTarget(db,x.s,peer.phoneId,peer.source),end=time();
      if(!recoveryLive(p,x)||end===null||end>=t+READ_TTL||x.d.settledPeer!==peer)return {code:'denied'};
      if(!found)return {code:'unavailable'};clear(p,x.s);
      const c={handle:opaque(),scenario:Object.freeze({peerPhoneId:peer.phoneId,source:peer.source}),page:null};x.s.conversation=c;
      return {code:'selected',conversation:c.handle,contact:{nickname:found.nickname}};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }

  // Contacts B has its own mutually exclusive private mode. Opaque handles
  // stay server-side; a host must never reconstruct them from client fields.
  function bookContext(p,h){const s=roots.get(p);return s&&s.ready&&s.book&&s.book.handle===h&&live(p,s)?{s,b:s.book}:null;}
  function bookLive(p,x){return live(p,x.s)&&x.s.book===x.b;}
  function snapLive(p,x,snap){if(snap.revoked||!bookLive(p,x)||x.b.snapshot!==snap)return false;const t=time();if(t===null||t>=snap.expiresAt){snap.revoked=true;return false;}return true;}
  async function readBook(p,x){
    if(!bookLive(p,x))return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'bookRead',t))return {code:'rate'};
    x.b.snapshot=null;enter(p,x.s.owner);
    try{
      const data=await listContacts(db,x.s),end=time();
      if(!bookLive(p,x)||end===null||end>=t+READ_TTL)return {code:'denied'};
      if(!data)return {code:'unavailable'};
      const rows=data.contacts.map(contact=>Object.freeze({row:opaque(),phoneId:contact.phoneId,nickname:contact.nickname}));
      const snap={handle:opaque(),revision:data.revision,rows:Object.freeze(rows),expiresAt:end+BOOK_TTL,intent:null,spent:false};x.b.snapshot=snap;
      const add=x.b.addTarget;if(add&&end<add.expiresAt)snap.addProof=opaque();
      return {code:'book',book:x.b.handle,snapshot:snap.handle,revision:snap.revision,contacts:rows.map(r=>({...r})),addProof:snap.addProof||null};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  async function openContacts(p,h,target,...extra){
    if(extra.length||!object(p)||(target!==undefined&&!object(target)))return {code:'invalid'};const s=phone(p,h);if(!s)return {code:'denied'};
    const cap=target===undefined?null:targetFromHandle(p,s,target);if(target!==undefined&&(!cap||cap.source!=='thread'))return {code:'denied'};
    clear(p,s);if(busy(p,s.owner))return {code:'busy'};
    const b={handle:opaque(),snapshot:null,addTarget:cap};s.book=b;
    const result=await readBook(p,{s,b});if(!bookLive(p,{s,b}))return {code:'denied'};if(result.code!=='book'&&s.book===b)s.book=null;return result;
  }
  function leaveContacts(p,h){const x=bookContext(p,h);if(!x)return false;clear(p,x.s);return true;}
  async function refreshContacts(p,h,...extra){if(extra.length)return {code:'invalid'};const x=bookContext(p,h);if(!x)return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};x.b.addTarget=null;return readBook(p,x);}
  function fromSnapshot(p,x,h){const snap=x.b.snapshot;return snap&&snap.handle===h&&!snap.spent&&snapLive(p,x,snap)?snap:null;}
  // Only a transferred, exact own thread target can be added. Native
  // interaction acquisition has not been verified and stays disabled.
  function resolve(p,x,snap,proof){const t=time(),cap=x.b.addTarget;
    if(!cap||cap.revoked||snap.addProof!==proof)return null;if(t===null||t>=cap.expiresAt){cap.revoked=true;return null;}return snapLive(p,x,snap)?cap.peer:null;}
  function offer(snap,kind,contact,proof){
    const intent={ticket:opaque(),kind,contact:Object.freeze({phoneId:contact.phoneId,nickname:contact.nickname}),proof};snap.intent=intent;
    return {code:'offered',ticket:intent.ticket,contact:{...intent.contact}};
  }
  async function offerAdd(p,h,snapshot,proof,...extra){
    if(extra.length||!object(proof))return {code:'invalid'};const x=bookContext(p,h);if(!x)return {code:'denied'};
    const snap=fromSnapshot(p,x,snapshot);if(!snap)return {code:'denied'};
    const target=resolve(p,x,snap,proof);if(!target)return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'bookOffer',t))return {code:'rate'};
    snap.intent=null;enter(p,x.s.owner);
    try{const found=await readRelatedTarget(db,x.s,target,'thread'),end=time();
      if(!snapLive(p,x,snap)||snap.spent||end===null||end>=t+READ_TTL||resolve(p,x,snap,proof)!==target)return {code:'denied'};
      return found?offer(snap,'add',found,proof):{code:'unavailable'};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  function offerRemove(p,h,snapshot,row,...extra){
    if(extra.length||!object(row))return {code:'invalid'};const x=bookContext(p,h);if(!x)return {code:'denied'};
    const snap=fromSnapshot(p,x,snapshot);if(!snap)return {code:'denied'};
    const found=snap.rows.find(r=>r.row===row);if(!found)return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'bookOffer',t))return {code:'rate'};
    return offer(snap,'remove',found,null);
  }
  async function applyContact(p,h,ticket,...extra){
    if(extra.length||!object(ticket))return {code:'invalid'};const x=bookContext(p,h);if(!x)return {code:'denied'};
    const snap=x.b.snapshot,intent=snap&&snap.intent;
    if(!intent||intent.ticket!==ticket||!snapLive(p,x,snap))return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};if(snap.spent)return {code:'unknown'};
    const current=()=>snapLive(p,x,snap)&&snap.intent===intent&&(intent.kind==='remove'||resolve(p,x,snap,intent.proof)===intent.contact.phoneId);
    if(!current())return {code:'denied'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'bookApply',t))return {code:'rate'};
    snap.spent=true;enter(p,x.s.owner);
    try{const out=await mutateContactAt(db,{owner:x.s.owner,characterId:x.s.characterId,targetPhoneId:intent.contact.phoneId,revision:snap.revision},intent.kind,current);return current()||out.code==='denied'?out:{code:'unknown'};}
    catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  // Own conversation list only, paged by server cursor. A row capability is
  // minted from a real observed row and never from an arbitrary peer string.
  function threadContext(p,h){const s=roots.get(p);return s&&s.ready&&s.threads&&s.threads.handle===h&&live(p,s)?{s,l:s.threads}:null;}
  function threadLive(p,x){return live(p,x.s)&&x.s.threads===x.l;}
  function threadSnapLive(p,x,snap){if(snap.revoked||!threadLive(p,x)||x.l.snapshot!==snap)return false;const t=time();if(t===null||t>=snap.expiresAt){snap.revoked=true;return false;}return true;}
  async function readThreads(p,x,before){
    if(!threadLive(p,x))return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'threadRead',t))return {code:'rate'};
    x.l.snapshot=null;x.s.target=null;enter(p,x.s.owner);
    try{const data=await listConversations(db,x.s,before);
      const middle=time();if(!threadLive(p,x)||middle===null||middle>=t+READ_TTL)return {code:'denied'};if(!data)return {code:'unavailable'};
      const unread=x.l.withUnread?await listUnreadConversations(db,x.s,before):null,end=time();
      if(!threadLive(p,x)||end===null||end>=t+READ_TTL)return {code:'denied'};if(!data)return {code:'unavailable'};
      const rows=data.conversations.map(r=>{
        const marker=unread?.conversations.find(u=>u.phoneId===r.phoneId&&u.lastMessageId===r.message.id);
        return Object.freeze({row:opaque(),phoneId:r.phoneId,nickname:r.nickname,message:Object.freeze({...r.message}),...(x.l.withUnread?{unread:marker&&Number.isSafeInteger(marker.unreadCount)&&marker.unreadCount>=0?marker.unreadCount>0:null}:{})});
      });
      const snap={handle:opaque(),rows:Object.freeze(rows),nextCursor:data.nextCursor,expiresAt:end+BOOK_TTL};x.l.snapshot=snap;
      return {code:'threads',list:x.l.handle,snapshot:snap.handle,conversations:rows.map(r=>({...r,message:{...r.message}})),hasOlder:snap.nextCursor!==null};
    }catch(_){return {code:'unknown'};}finally{leavePending(p,x.s.owner);}
  }
  async function openThreads(p,h,...extra){if(extra.length)return {code:'invalid'};return openThreadMode(p,h,false);}
  async function openMessageThreads(p,h,...extra){if(extra.length)return {code:'invalid'};return openThreadMode(p,h,true);}
  async function openThreadMode(p,h,withUnread){const s=phone(p,h);if(!s)return {code:'denied'};clear(p,s);if(busy(p,s.owner))return {code:'busy'};const l={handle:opaque(),snapshot:null,withUnread};s.threads=l;const result=await readThreads(p,{s,l},null);if(!threadLive(p,{s,l}))return {code:'denied'};if(result.code!=='threads')s.threads=null;return result;}
  async function olderThreads(p,h,snapshot,...extra){if(extra.length)return {code:'invalid'};const x=threadContext(p,h),snap=x&&x.l.snapshot;if(!snap||snap.handle!==snapshot||!threadSnapLive(p,x,snap))return {code:'denied'};return snap.nextCursor===null?{code:'end'}:readThreads(p,x,snap.nextCursor);}
  function leaveThreads(p,h){const x=threadContext(p,h);if(!x)return false;clear(p,x.s);return true;}
  function mintTarget(p,s,snap,row,source,liveSource){
    if(!liveSource())return {code:'denied'};const found=snap.rows.find(r=>r.row===row);if(!found)return {code:'denied'};
    if(busy(p,s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(s.owner,'target',t))return {code:'rate'};
    const cap={handle:opaque(),peer:found.phoneId,source,expiresAt:snap.expiresAt,liveSource};s.target=cap;return {code:'target',target:cap.handle};
  }
  function targetFromHandle(p,s,h){const cap=s.target;if(!cap||cap.handle!==h||cap.revoked)return null;const t=time();if(t===null||t>=cap.expiresAt){cap.revoked=true;return null;}return live(p,s)&&cap.liveSource()?cap:null;}
  function targetFromContact(p,h,snapshot,row,...extra){if(extra.length||!object(row))return {code:'invalid'};const x=bookContext(p,h),snap=x&&x.b.snapshot;if(!snap||snap.handle!==snapshot)return {code:'denied'};return mintTarget(p,x.s,snap,row,'contact',()=>!snap.spent&&snapLive(p,x,snap));}
  function targetFromThread(p,h,snapshot,row,...extra){if(extra.length||!object(row))return {code:'invalid'};const x=threadContext(p,h),snap=x&&x.l.snapshot;if(!snap||snap.handle!==snapshot)return {code:'denied'};return mintTarget(p,x.s,snap,row,'thread',()=>threadSnapLive(p,x,snap));}

  // Garage A is an exclusive private read mode. Only the existing personal
  // ownership domain and optional same-world registry projection are read.
  function garageContext(p,h){const s=roots.get(p);return s&&s.ready&&s.garage&&s.garage.handle===h&&live(p,s)?{s,g:s.garage}:null;}
  function garageLive(p,x){return live(p,x.s)&&x.s.garage===x.g;}
  function garageSnapLive(p,x,snap){if(snap.revoked||!garageLive(p,x)||x.g.snapshot!==snap)return false;const t=time();if(t===null||t>=snap.expiresAt){snap.revoked=true;return false;}return true;}
  async function readGarage(p,x,after){
    if(!garageLive(p,x))return {code:'denied'};if(busy(p,x.s.owner))return {code:'busy'};
    const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'garageRead',t))return {code:'rate'};
    x.g.snapshot=null;x.g.inspection=null;enter(p,x.s.owner);
    const current=()=>{const end=time();return end!==null&&end<t+READ_TTL&&garageLive(p,x);};
    try{const result=await readGaragePage(db,x.s,after,current,typeof readGarageRegistryState==='function'?(o,ch,id)=>readGarageRegistryState(o,ch,id,p,x.s.identity):undefined);
      if(!current())return {code:'denied'};if(result.code!=='ready')return result;
      const end=time();if(end===null)return {code:'denied'};
      const rows=result.rows.map(r=>Object.freeze({...r,row:opaque()}));
      const snap={handle:opaque(),rows:Object.freeze(rows),nextCursor:result.nextCursor,expiresAt:end+BOOK_TTL};x.g.snapshot=snap;
      return {code:'garage',garage:x.g.handle,snapshot:snap.handle,vehicles:rows.map(({id,...r})=>({...r})),hasMore:snap.nextCursor!==null};
    }catch(_){return current()?{code:'unknown'}:{code:'denied'};}finally{leavePending(p,x.s.owner);}
  }
  async function openGarage(p,h,...extra){
    if(extra.length||!object(p))return {code:'invalid'};const s=phone(p,h);if(!s)return {code:'denied'};
    clear(p,s);if(busy(p,s.owner))return {code:'busy'};const g={handle:opaque(),snapshot:null};s.garage=g;
    const result=await readGarage(p,{s,g},'0');if(!garageLive(p,{s,g}))return {code:'denied'};if(result.code!=='garage')s.garage=null;return result;
  }
  function leaveGarage(p,h){const x=garageContext(p,h);if(!x)return false;clear(p,x.s);return true;}
  async function refreshGarage(p,h,...extra){if(extra.length)return {code:'invalid'};const x=garageContext(p,h);return x?readGarage(p,x,'0'):{code:'denied'};}
  async function nextGaragePage(p,h,snapshot,...extra){
    if(extra.length)return {code:'invalid'};const x=garageContext(p,h),snap=x&&x.g.snapshot;
    if(!snap||snap.handle!==snapshot||!garageSnapLive(p,x,snap))return {code:'denied'};
    return snap.nextCursor===null?{code:'end'}:readGarage(p,x,snap.nextCursor);
  }
  function routeProofLive(p,a){
    try{
      const t=time();if(t===null||t>=a.expiresAt||!garageSnapLive(p,a.x,a.snap)||a.x.g.inspection!==a.inspection||a.x.s.identity!==a.identity||
        garageRoute.getLease(p,a.identity,a.x.s.generation)!==a.lease)return false;
      if(garageRoute.hasGaragePresented(p,a.inspection.ticket,a.inspection.proof,a.identity,a.x.s.generation,a.lease)!==true||
        garageRoute.hasRouteConsent(p,a.inspection.ticket,a.inspection.proof,a.identity,a.x.s.generation,a.lease)!==true)return false;
      const end=time();return end!==null&&end<a.expiresAt&&garageSnapLive(p,a.x,a.snap)&&garageRoute.getLease(p,a.identity,a.x.s.generation)===a.lease;
    }catch(_){return false;}
  }
  function routeCurrent(p,a){
    if(a.revoked||routeBindings.get(p)!==a||!routeProofLive(p,a)){a.revoked=true;return false;}return true;
  }
  // Exact current inspected row only, not a public action dispatcher.
  async function requestGarageRoute(p,h,snapshot,row,inspection,...extra){
    if(extra.length||!object(row)||!object(inspection))return {code:'invalid'};
    if(!route)return {code:'unavailable'};
    const x=garageContext(p,h),snap=x&&x.g.snapshot,detail=x?.g.inspection;
    if(!snap||snap.handle!==snapshot||!detail||detail.ticket!==inspection||detail.row!==row||detail.snapshot!==snap||!garageSnapLive(p,x,snap)||routeSpent.has(row)||routeUnknown.has(p))return {code:'denied'};
    if(busy(p,x.s.owner)||routePending.has(p))return {code:'busy'};const t=time();if(t===null||t>=detail.expiresAt)return {code:'denied'};
    let lease;try{lease=garageRoute.getLease(p,x.s.identity,x.s.generation);}catch(_){}
    if(!object(lease))return {code:'denied'};
    const a={x,snap,inspection:detail,row,found:detail.found,identity:x.s.identity,lease,expiresAt:Math.min(detail.expiresAt,t+READ_TTL),revoked:false};
    if(!routeProofLive(p,a))return {code:'denied'};
    if(!rate(x.s.owner,'garageRoute',t))return {code:'rate'};
    routeSpent.add(row);routePending.add(p);routeBindings.set(p,a);enter(p,x.s.owner);
    try{
      const out=await route.request(p,row);
      if(out?.code==='unknown'||out?.code==='routed'&&!routeCurrent(p,a)){routeUnknown.add(p);return {code:'unknown'};}
      return out?.code==='routed'?{code:'routed'}:routeCurrent(p,a)&&['unavailable','denied','busy','rate'].includes(out?.code)?{code:out.code}:{code:'denied'};
    }catch(_){routeUnknown.add(p);return {code:'unknown'};}
    finally{if(routeBindings.get(p)===a)routeBindings.delete(p);route.invalidate(p);routePending.delete(p);leavePending(p,x.s.owner);}
  }
  async function inspectGarageRow(p,h,snapshot,row,...extra){
    if(extra.length||!object(row))return {code:'invalid'};const x=garageContext(p,h),snap=x&&x.g.snapshot;
    if(!snap||snap.handle!==snapshot||!garageSnapLive(p,x,snap))return {code:'denied'};
    const found=snap.rows.find(r=>r.row===row);if(!found)return {code:'denied'};
    if(busy(p,x.s.owner))return {code:'busy'};const t=time();if(t===null)return {code:'denied'};if(!rate(x.s.owner,'garageInspect',t))return {code:'rate'};
    x.g.inspection=null;enter(p,x.s.owner);const current=()=>{const end=time();return end!==null&&end<t+READ_TTL&&garageSnapLive(p,x,snap);};
    try{const out=await readGarageVehicle(db,x.s,found,current,typeof readGarageRegistryState==='function'?(o,ch,id)=>readGarageRegistryState(o,ch,id,p,x.s.identity):undefined);if(!current())return {code:'denied'};
      if(out.code!=='vehicle'||!route)return out;
      if(routeUnknown.has(p))return {...out,routeLocked:true};
      if(routeSpent.has(row)||routePending.has(p))return out;
      const ticket=opaque(),proof=Object.freeze({vehicle:Object.freeze({...out.vehicle}),row,snapshot:snap.handle});
      x.g.inspection={ticket,proof,row,snapshot:snap,found,expiresAt:Math.min(snap.expiresAt,time()+READ_TTL)};
      return {...out,routeInspection:ticket};}
    catch(_){return current()?{code:'unknown'}:{code:'denied'};}finally{leavePending(p,x.s.owner);}
  }
  return Object.freeze({messagePresentationEnabled:messagePresentationAccepted===true,acknowledgePresentedAt,garageRouteEnabled:!!route,requestGarageRoute,invalidateGarageRoute:p=>{if(route){route.invalidate(p);routeBindings.delete(p);}},messageRecoveryDiscoveryEnabled:!!recovery,openMessageRecovery,leaveMessageRecovery,recoverMessageRow,resumeMessageRecovery,open,close,select,leave,read,older,acknowledgePresented,recoverView,issueMessage,sendMessage,recoverMessage,recoverPendingMessage,openContacts,leaveContacts,refreshContacts,offerAdd,offerRemove,applyContact,openThreads,openMessageThreads,olderThreads,leaveThreads,targetFromContact,targetFromThread,openGarage,leaveGarage,refreshGarage,nextGaragePage,inspectGarageRow});
}
module.exports={createPhoneLifecycle};
