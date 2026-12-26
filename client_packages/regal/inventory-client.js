'use strict';
const {createBackpackClientProbe}=require('./backpack-client-probe');
const previewWire=require('./inventory/ground-preview-wire');
module.exports = function installInventory(mp,focusMenu=()=>{},isMenuOpen=()=>false,now=Date.now,delivery=null,backpackVisual=null) {
  const ns='regal:inventory:', ui='regal:inventoryUI:';
  let browser=null, ready=false, ownsCursor=false, seq=0, pending=null, timer=null, loadTimer=null, buffered=null, bufferedThirst=null;
  let selectedGeneration=null,selectedCharacter=null,selectedEpoch=null,openScope=null,pendingProbe=null,pendingVisual=null;
  const backpackProbe=createBackpackClientProbe(mp,{getSelected:()=>selectedGeneration,now});
  mp.events.add('regal:characters:state',raw=>{
    let state;try{state=typeof raw==='string'&&raw.length<=8192?JSON.parse(raw):null;}catch(_){return;}
    // Only an affirmative canonical selected scope changes identity. Errors
    // and registry updates are not a selection, and duplicate acknowledgements
    // must not replace the generation captured by an in-flight read.
    if(state?.status!=='selected')return;
    const id=state.characterId,epoch=state.backpackVisualEpoch;
    if(typeof id!=='string'||!/^[1-9][0-9]{0,9}$/.test(id)||/\s/.test(id)||Number(id)>2147483647||
       epoch!==undefined&&(typeof epoch!=='string'||epoch.length!==32||/[^a-f0-9]/.test(epoch)))return;
    const nextEpoch=epoch??null;
    if(selectedGeneration&&selectedCharacter===id&&selectedEpoch===nextEpoch)return;
    selectedGeneration={};selectedCharacter=id;selectedEpoch=nextEpoch;
    // The open CEF belongs to the selected generation at native open, in
    // every mode, not just Nearby. Never keep another character's snapshot.
    if(browser&&openScope!==selectedGeneration)close();
  });
  let parcels=new Set(), parcelPending=null, expectedParcels=undefined, lastRead=-Infinity;
  let snapshotReady=false, retryAt=null, retryRemaining=0;
  const parcelId=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
  let groundEnabled=false, groundPreview=false, ground=null, queued=null, lastGround=-Infinity;
  function cancel(){if(timer!==null)clearTimeout(timer); timer=null;}
  function cancelLoad(){if(loadTimer!==null)clearTimeout(loadTimer);loadTimer=null;}
  function deliver(raw){
    if(ready){try{browser.call(ui+'state',raw);}catch(_){close();}}
    else {buffered=raw;bufferedThirst=null;}
  }
  function close() {
    cancel();cancelLoad();if(queued!==null)clearTimeout(queued);queued=null;lastGround=-Infinity;const old=browser;browser=null;ready=false;pending=null;pendingProbe=null;pendingVisual=null;buffered=null;bufferedThirst=null;
    parcels.clear();parcelPending=null;expectedParcels=undefined;lastRead=-Infinity;snapshotReady=false;retryAt=null;retryRemaining=0;delivery?.watchInventory?.(null);
    const notify=groundEnabled||groundPreview;groundEnabled=false;groundPreview=false;openScope=null;ground=null;
    try { if(notify)mp.events.callRemote(ns+'close'); } catch (_) { /* Disconnected. */ }
    try { if(old) old.destroy(); } finally { focusMenu('inventory',false);
      if(ownsCursor) mp.gui.cursor.show(false,false);
      ownsCursor=false;
    }
  }
  function failure(key,raw=JSON.stringify({status:'error'})){
    if(!browser||pending!==key)return;
    cancel();pending=null;pendingProbe=null;pendingVisual=null;ground=null;parcels.clear();snapshotReady=false;
    // The operation may have committed even if the reply was lost. Never
    // repeat it. At most two fresh, correlated read-only requests recover.
    retryAt=retryRemaining>0?now()+(retryRemaining===2?1000:2000):null;
    if(groundPreview){
      let error;try{error=JSON.parse(raw);}catch(_){}
      raw=JSON.stringify({...error,status:'error',ground:previewWire.unavailable});
    }
    deliver(raw);
  }
  function transmit(action,args){
    const key='i'+Date.now().toString(36)+'_'+(++seq).toString(36)+'_'+Math.random().toString(36).slice(2,10);
    pending=key;pendingProbe=backpackProbe.capture();pendingVisual=backpackVisual?.capture?.();cancel();if(action==='read')lastRead=now();
    timer=setTimeout(()=>failure(key),8000);
    try {
      if(action==='read'&&snapshotReady&&ready)browser.call(ui+'refreshing','{}');
      mp.events.callRemote(ns+action,key,...args);
    } catch (_) {failure(key);}
  }
  function request(action,...args){
    if(parcelPending || !browser || (!ready && action!=='read') || pending || queued!==null || action!=='read'&&!snapshotReady)return;
    retryAt=null;retryRemaining=2;
    if(action==='read'&&now()-lastRead<150){retryAt=lastRead+150;return;}
    transmit(action,args);
  }
  function read(){request('read');}
  function refreshParcels(){
    if(!browser||!snapshotReady||pending||parcelPending||queued!==null||retryAt!==null||expectedParcels===undefined)return;
    const ids=expectedParcels;
    if(ids!==null&&ids.length===parcels.size&&ids.every(id=>parcels.has(id))){expectedParcels=undefined;return;}
    // Initial snapshot and sync can arrive almost together. Do not have a
    // passive read rejected by the existing 120ms server read cooldown.
    if(now()-lastRead<150)return;
    expectedParcels=undefined;read();
  }
  function watchParcels(ids){
    if(!browser)return;expectedParcels=ids;refreshParcels();
  }
  mp.events.add('render',()=>{
    if(browser&&!pending&&!parcelPending&&queued===null&&retryAt!==null&&now()>=retryAt){
      retryAt=null;if(retryRemaining>0){retryRemaining--;transmit('read',[]);}
    }
    refreshParcels();
  });
  mp.events.add(ui+'move',(v,a,b)=>{
    if(typeof v!=='string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(v) || !Number.isInteger(a) || !Number.isInteger(b) ||
      a<1 || b<1 || a>100 || b>100 || a===b)return;
    request('move',v,a,b);
  });
  mp.events.add(ui+'drink',(v,slot)=>{
    if(typeof v!=='string' || !/^(?:0|[1-9][0-9]{0,18})$/.test(v) || !Number.isInteger(slot) || slot<1 || slot>100)return;
    request('drink',v,slot);
  });
  const revision=v=>typeof v==='string' && /^(?:0|[1-9][0-9]{0,18})$/.test(v);
  const slotIn=(container,n)=>Number.isInteger(n) && n>=1 &&
    (container==='personal'?n<=100:container==='backpack' && n<=30);
  const dropId=v=>typeof v==='string' && /^[1-9][0-9]{0,18}$/.test(v) &&
    (v.length<19 || v<='9223372036854775807');
  for(const action of ['groundDrop','groundPick']){
    mp.events.add(ui+action,(...args)=>{
      if(args.length!==(action==='groundPick'?3:2) || !groundEnabled || !ground)return;
      const [v,slot,id]=args;
      if(v!==ground.version || !slotIn('personal',slot))return;
      if(action==='groundPick' && (!dropId(id) || !ground.ids.has(id)))return;
      if(!browser || !ready || pending || queued!==null)return;
      const send=()=>{queued=null;lastGround=now();request(action,...args);};
      const wait=300-(now()-lastGround);
      if(wait>0)queued=setTimeout(send,wait);else send();
    });
  }
  for(const action of ['wear','stow']){
    mp.events.add(ui+action,(...args)=>{
      if(args.length===2 && revision(args[0]) && slotIn('personal',args[1]))request(action,...args);
    });
  }
  mp.events.add(ui+'bagMove',(...args)=>{
    if(args.length!==5)return;
    const [v,from,a,to,b]=args;
    if(!revision(v) || !slotIn(from,a) || !slotIn(to,b) || (from===to && (a===b || from==='personal')))return;
    request('bagMove',...args);
  });
  mp.events.add(ui+'claimBag',(...args)=>{if(!args.length)request('claimBag');});
  mp.events.add(ui+'parcelCancel',()=>{parcelPending=null;refreshParcels();});
  for(const action of ['parcelInfo','parcelRoute'])mp.events.add(ui+action,(...args)=>{
    const id=args[0];
    if(args.length!==1||!browser||!ready||!parcelId(id)||!parcels.has(id))return;
    if(pending||parcelPending){browser.call(ui+'parcelResult',JSON.stringify({jobId:id,status:'busy'}));return;}
    const owner=browser, token={};parcelPending=token;
    const respond=(info,route)=>{
      if(browser!==owner||parcelPending!==token)return;
      parcelPending=null;
      if(!parcels.has(id)||info?.jobId!==id){browser.call(ui+'parcelResult',JSON.stringify({jobId:id,status:'unavailable'}));refreshParcels();return;}
      if(action==='parcelRoute'){
        if(typeof route==='function'&&route()){close();return;}
        browser.call(ui+'parcelResult',JSON.stringify({jobId:id,status:'unavailable'}));refreshParcels();return;
      }
      browser.call(ui+'parcelResult',JSON.stringify({jobId:id,status:'ready',address:info.address}));refreshParcels();
    };
    if(!delivery?.lookupParcel(id,respond)){parcelPending=null;browser.call(ui+'parcelResult',JSON.stringify({jobId:id,status:'busy'}));}
  });
  let lastOpen=-Infinity;
  if(typeof mp.keys?.bind==='function')mp.keys.bind(0x49,false,()=>{
    try {
      const local=mp.players.local;
      const chat=local?.isTypingInTextChat;
      const typing=typeof chat==='function'?chat.call(local):chat;
      if(typing!==false || mp.game.ui.isPauseMenuActive())return;
      if(browser){close();return;}
      if(isMenuOpen() || mp.gui.cursor.visible)return;
      const t=now();
      if(t-lastOpen<500)return;
      lastOpen=t;mp.events.callRemote(ns+'requestOpen');
    } catch(_) { /* A missing focus API or disconnected client must not open another menu. */ }
  });
  mp.events.add(ns+'open',(...args)=>{
    if(browser || isMenuOpen() || mp.gui.cursor.visible) return;
    groundEnabled=args.length===1&&args[0]===true;
    groundPreview=args.length===1&&args[0]==='preview';
    openScope=selectedGeneration;
    try {
      focusMenu('inventory',true);
      browser=mp.browsers.new('http://package/regal/inventory/index.html');
      browser.inputEnabled=true; browser.mouseInputEnabled=true;
      mp.gui.cursor.show(true,true); ownsCursor=true;
      loadTimer=setTimeout(()=>{if(!ready)close();},10000);
      read(); // Overlap CEF load with the first authorized read.
      delivery?.watchInventory?.(watchParcels);
    } catch { close(); }
  });
  mp.events.add(ui+'ready',()=>{
    if(!browser || ready)return;
    cancelLoad();ready=true;
    if(buffered!==null){
      const raw=buffered,thirst=bufferedThirst,owner=browser,scope=openScope;buffered=null;bufferedThirst=null;deliver(raw);
      if(browser===owner&&openScope===scope&&ready&&thirst!==null)try{browser.call(ui+'thirst',thirst);}catch(_){close();}
      if(browser&&snapshotReady&&pending)try{browser.call(ui+'refreshing','{}');}catch(_){close();}
    }
  });
  mp.events.add(ui+'retry',()=>{if(ready)read();});
  mp.events.add(ui+'close',close);
  mp.events.add(ns+'thirst',value=>{
    if(!browser||!Number.isInteger(value)||value<0||value>100)return;
    if(ready)browser.call(ui+'thirst',value);
    // The snapshot may arrive before DOM-ready. Preserve only a newer
    // observation after that buffered snapshot, never across a new view.
    else if(buffered!==null&&snapshotReady)bufferedThirst=value;
  });
  mp.events.add(ns+'state',raw=>{
    if(!browser || typeof raw!=='string' || raw.length>25000)return;
    let msg;try{msg=JSON.parse(raw);}catch{return;}
    if(!msg || !pending || msg.requestId!==pending || !['ready','error'].includes(msg.status))return;
    const visual=msg.backpackVisual;
    if(Object.prototype.hasOwnProperty.call(msg,'backpackVisual')){delete msg.backpackVisual;raw=JSON.stringify(msg);}
    // Capability is latched at the native open, not inferred from CEF data.
    // A preview frame cannot grant a transfer handle or reveal wrong-mode
    // raw rows, and missing/malformed reads remain explicitly unavailable.
    if(groundPreview){msg.ground=previewWire.validate(msg.ground)||previewWire.unavailable;raw=JSON.stringify(msg);}
    else if(!groundEnabled&&Object.prototype.hasOwnProperty.call(msg,'ground')){delete msg.ground;raw=JSON.stringify(msg);}
    else if(groundEnabled&&msg.ground?.mode!==undefined){msg.ground={status:'unavailable'};raw=JSON.stringify(msg);}
    if(msg.status==='error'){failure(pending,raw);return;}
    if(!Array.isArray(msg.items)||msg.items.length>100)return;
    snapshotReady=true;retryAt=null;retryRemaining=0;
    parcels=new Set(msg.items.filter(i=>i?.item==='delivery_parcel'&&i.quantity===1&&parcelId(i.parcelJobId)).map(i=>i.parcelJobId));
    ground=null;
    if(groundEnabled && msg.ground?.mode===undefined && msg.status==='ready' && revision(msg.version) && msg.ground?.status==='ready' &&
      Array.isArray(msg.ground.items) && msg.ground.items.length<=30 && msg.ground.items.every(item=>dropId(item?.dropId))){
      const ids=new Set(msg.ground.items.map(item=>item.dropId));
      if(ids.size===msg.ground.items.length)ground={version:msg.version,ids};
    }
    if(visual&&msg.canBackpack===true&&revision(msg.version)&&typeof msg.backpack?.equipped==='boolean'&&
      Array.isArray(msg.backpack.items)&&msg.backpack.items.length<=30&&(!visual.show||msg.backpack.equipped))
      try{backpackVisual?.receiveSnapshot?.(pendingVisual,visual);}catch(_){}
    pendingVisual=null;
    backpackProbe.observe(pendingProbe,msg);pendingProbe=null;
    cancel();pending=null;deliver(raw);refreshParcels();
  });
  for (const event of ['regal:auth:open','regal:characters:open','regal:appearance:open']) mp.events.add(event,()=>{selectedGeneration=null;selectedCharacter=null;selectedEpoch=null;pendingProbe=null;pendingVisual=null;close();});
  // Death/respawn does not resend characters:selected. Invalidate the
  // old native inventory window in every mode, without changing durable
  // ownership or granting a new selection. A fresh I requires a server read.
  for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,p=>{
    const local=mp.players?.local;
    // Keep the existing implicit-local callback form as well as explicit
    // native player arguments; a foreign player must not retire our view.
    if(browser&&local&&(p===undefined||p===local))close();
  });
  mp.events.add('browserLoadingFailed',which=>{if(which===browser)close();});
};
