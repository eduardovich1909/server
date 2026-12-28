'use strict';
// RAGE resolves client requires from the client_packages root.
// One lock per modal. Defer release until render so consecutive screens share focus.
const modals=new Set();
let locked=false, hudVisibility=()=>{},builderPrompt=null,dealerPrompt=null,refuelPrompt=null,fleecaPrompt=null;
function focusMenu(name,open) {
  if(!open){modals.delete(name);return;}
  modals.add(name);builderPrompt=null;dealerPrompt=null;refuelPrompt=null;fleecaPrompt=null;
  if(locked)return;
  locked=true;
  mp.gui.chat.activate?.(false);
  mp.gui.chat.show?.(false);
  hudVisibility(false);
}
mp.events.add('render',()=>{
  if(!locked)return;
  if(!modals.size){
    locked=false;
    mp.gui.chat.show?.(true);
    mp.gui.chat.activate?.(true);
    hudVisibility(true);
    return;
  }
  const game=mp.game;
  game?.ui?.hideHudAndRadarThisFrame?.();
  game?.controls?.disableAllControlActions?.(0);
  game?.controls?.disableAllControlActions?.(2);
});
require('./regal/auth-client.js')(mp,focusMenu);
const styleController=require('./regal/appearance-client.js')(mp,
  require('./regal/atelier-camera.js'), require('./regal/atelier-preview.js'),focusMenu);
const nearSchool=require('./regal/jobs-client.js')(mp,focusMenu,()=>locked,undefined,undefined,point=>sampleCourier?.canMarkPickup(point)===true);
const nearOffice=require('./regal/delivery-office-client.js')(mp,focusMenu,()=>locked);
const deliveryOrders=require('./regal/delivery-orders-client.js')(mp,focusMenu,()=>locked);
const construction=require('./regal/construction-office-client.js')(mp,focusMenu,()=>locked,Date.now,require('./regal/construction-client.js'));
const backpackVisual=require('./regal/backpack-native-sync.js')(mp);
require('./regal/inventory-client.js')(mp,focusMenu,()=>locked,Date.now,deliveryOrders,backpackVisual);
// Optional passive visualization; never grants material or pays for it.
if(typeof mp.events.addDataHandler==='function')require('./regal/construction-material-client.js')(mp);
const nearWelcome=require('./regal/welcome-client.js')(mp,Date.now,false);
const nearGarage=require('./regal/garage-client.js')(mp,focusMenu,()=>locked);
require('./regal/driving-school-client.js')(mp);
const sampleCourier=require('./regal/courier-client.js')(mp,()=>locked,nearWelcome,nearGarage,Date.now,false);
require('./regal/phone/preview-client.js')(mp,{focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone')});
const dealer=require('./regal/dealer-ui-client.js')(mp,{focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('dealer'),createPreview:(m,o)=>require('./regal/dealer-preview.js')(m,{...o,normalizeScene:require('./regal/dealer-scene.js').normalizeScene}),createSession:(m,o)=>require('./regal/dealer-client.js')(m,{...o,normalizeScene:require('./regal/dealer-scene.js').normalizeScene})});
// Passive until a vetted private server announces actual station points.
let refuel=null;
try{refuel=require('./regal/refuel-rage-client.js').installRefuelRageClient(mp,{clientUiAccepted:true,focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('refuel')});}catch(_err){}
let fleeca=null;
try{fleeca=require('./regal/fleeca-rage-client.js').installFleecaRageClient(mp,{clientUiAccepted:true,focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('fleeca')});}catch(_err){}
const testMoving=require('./regal/test-tools-client.js')(mp,{isMenuOpen:()=>locked});
// One native E binding: preserve arrival/office/school/delivery/construction/trial priority.
if(typeof mp.keys?.bind==='function')mp.keys.bind(0x45,false,()=>{
  if(locked||testMoving())return;
  if(nearWelcome())nearWelcome.claim();else if(!nearGarage()&&nearOffice())nearOffice.interact();else if(!nearGarage()&&nearSchool())nearSchool.interact();else if(!nearGarage()&&deliveryOrders.near())deliveryOrders.interact();
  else if(!nearGarage()&&builderPrompt&&Date.now()-builderPrompt.at<=500&&construction.interaction()===builderPrompt.action){const action=builderPrompt.action;builderPrompt=null;construction.interact(action);}
  else if(sampleCourier.near())sampleCourier.interact();
  else if(!nearGarage()&&dealerPrompt&&Date.now()-dealerPrompt.at<=500&&dealer.interaction()===dealerPrompt.action){const action=dealerPrompt.action;dealerPrompt=null;dealer.interact(action);}
  else if(!nearGarage()&&refuelPrompt&&Date.now()-refuelPrompt.at<=500&&refuel?.interaction()===refuelPrompt.action){const action=refuelPrompt.action;refuelPrompt=null;fleecaPrompt=null;refuel.interact(action);}
  else if(!nearGarage()&&fleecaPrompt&&Date.now()-fleecaPrompt.at<=500&&fleeca?.interaction()===fleecaPrompt.action){const action=fleecaPrompt.action;fleecaPrompt=null;fleeca.interact(action);}
  else sampleCourier.interact();
});
// A single owner of the DB-mode character modal, never opened by playerReady locally.
(function () {
  const P='regal:characters:', U='regal:ui:';
  let browser=null, ready=false, ownsCursor=false, loadTimer=null, creating=null, recommended=null;
  // The HUD is passive. Only a spawn snapshot may create it; it never owns controls.
  let hud=null, hudReady=false, hudTimer=null, snapshot=null;
  const keepGameplayCamera=require('./regal/idle-camera.js')(mp,{active:()=>{
    const p=mp.players?.local;return !!p&&(snapshot!==null||!!browser||modals.has('appearance'))&&mp.game?.ui?.isPauseMenuActive?.()===false;
  }});
  mp.events.add('render',keepGameplayCamera);
  const createTelemetry=require('./regal/hud-telemetry.js');
  const readSeatbelt=require('./regal/seatbelt-client.js')(mp,()=>locked,createTelemetry.driverVehicle);
  const sampleLocal=createTelemetry(mp,Date.now,readSeatbelt);
  const cashModule=require('./regal/cash-hud-client.js');
  const cash=cashModule(mp,{available:()=>!hud||!hudReady||hud.active===false||locked||modals.size||browser?'hud-unavailable':cashModule.nativeGate(mp)});
  hudVisibility=visible=>{
    if(hud)hud.active=visible;
    if(!visible)cash?.suspend();
    if(visible){drawHud();drawContext();}
  };
  let contextTimer=null, lastContext=null,hudSession=null;
  function drawContext() {
    builderPrompt=null;dealerPrompt=null;refuelPrompt=null;fleecaPrompt=null;
    if (modals.size || !hud || !hudReady || typeof sampleLocal!=='function') return;
    const session=hudSession,endpoint=hud;
    try {
      const local=sampleLocal(),welcome=!!nearWelcome(),garage=!!nearGarage(),deliveryOffice=!!nearOffice(),schoolOffice=!!nearSchool();
      construction.resumePresentation();
      const delivery=deliveryOrders(),builder=construction.sample();
      // A correlated office result may have opened a modal during sample().
      if(modals.size||!hud||!hudReady)return;
      const action=!local.paused&&!welcome&&!garage&&!deliveryOffice&&!schoolOffice&&!deliveryOrders.near()&&
        (!delivery||builder?.action==='officeOpen')?builder?.action:undefined;
      const publicBuilder=builder&&['pickup','carrying','building','paid','error','offShift'].includes(builder.kind)?
        {kind:builder.kind,distance:builder.distance,progress:builder.progress,reward:builder.reward,xp:builder.kind==='paid'?builder.xp:undefined,
         completed:builder.completed,nextPickup:builder.nextPickup,code:builder.code,action}:undefined;
      const courier=sampleCourier();
      const dealerAction=!local.paused&&!welcome&&!garage&&!deliveryOffice&&!schoolOffice&&!deliveryOrders.near()&&!action&&!sampleCourier.near()?dealer.interaction():null;
      const refuelAction=!local.paused&&!welcome&&!garage&&!deliveryOffice&&!schoolOffice&&!deliveryOrders.near()&&!action&&!sampleCourier.near()&&!dealerAction?refuel?.interaction():null;
      const fleecaAction=!local.paused&&!welcome&&!garage&&!deliveryOffice&&!schoolOffice&&!deliveryOrders.near()&&!action&&!sampleCourier.near()&&!dealerAction&&!refuelAction?fleeca?.interaction():null;
      const cashBalance=cash?.sample();
      const current=JSON.stringify({...local,cash:cashBalance,welcome:welcome||undefined,garage:garage||undefined,deliveryOffice:deliveryOffice||undefined,schoolOffice:schoolOffice||undefined,
        delivery,courier,construction:publicBuilder,dealer:dealerAction?true:undefined,refuel:refuelAction?true:undefined,fleeca:fleecaAction?true:undefined});
      // Native context getters may overlap a fresh server identity.
      if(hudSession!==session||hud!==endpoint||!hudReady||modals.size)return;
      if (current!==lastContext) {
        endpoint.call('regal:hud:context',current);
        if(hudSession!==session||hud!==endpoint)return;
        lastContext=current;
      }
      if(publicBuilder&&['officeOpen','pickup','build'].includes(action))builderPrompt={action,at:Date.now()};
      if(dealerAction)dealerPrompt={action:dealerAction,at:Date.now()};
      if(refuelAction)refuelPrompt={action:refuelAction,at:Date.now()};
      if(fleecaAction)fleecaPrompt={action:fleecaAction,at:Date.now()};
    } catch (_) { if(hud===endpoint&&hudSession===session)resetHud(); }
  }

  function resetHud() {
    cash?.suspend();
    const b=hud;
    hud=null; hudReady=false; snapshot=null;hudSession=null;builderPrompt=null;dealerPrompt=null;refuelPrompt=null;fleecaPrompt=null;construction.suspendPresentation();
    if (hudTimer!==null) clearTimeout(hudTimer);
    hudTimer=null;
    if (contextTimer!==null) clearInterval(contextTimer);
    contextTimer=null;lastContext=null;
    try { if (b) b.destroy(); } catch (_) { /* browser already disposed */ }
  }
  function drawHud() {
    if (modals.size || browser || snapshot===null) return;
    try {
      if (!hud) {
        hud=mp.browsers.new('http://package/regal/hud/index.html');
        hud.inputEnabled=false;
        hud.mouseInputEnabled=false;
        const instance=hud;
        hudTimer=setTimeout(()=>{if (hud===instance && !hudReady) resetHud();},15000);
      } else if (hudReady) hud.call('regal:hud:draw',snapshot);
    } catch (_) { resetHud(); }
  }
  const vital = n => Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined;
  mp.events.add('regal:hud:identity',raw=>{
    let s;
    try {
      if (typeof raw!=='string' || raw.length>512) throw Error();
      s=JSON.parse(raw);
      if (!s || s.v!==1 || !Number.isSafeInteger(s.sessionId) || s.sessionId<0 ||
          (s.name!==undefined && (typeof s.name!=='string' || !s.name.length || s.name.length>49))) throw Error();
    } catch (_) { resetHud(); return; }
    // Forward only the explicitly public fields; never pass account metadata through to CEF.
    const normalized=JSON.stringify({v:1,sessionId:s.sessionId,name:s.name,health:vital(s.health),armour:vital(s.armour),online:Number.isSafeInteger(s.online)&&s.online>=0?s.online:undefined,thirst:vital(s.thirst)});
    if (normalized===snapshot) return;
    // A different server session cannot inherit the previous vehicle frame;
    // send a fresh sample even if its serialized context is unchanged.
    if(hudSession?.id!==s.sessionId){lastContext=null;hudSession={id:s.sessionId};}
    snapshot=normalized; drawHud();
  });
  mp.events.add('browserDomReady',b=>{
    if (!hud || b!==hud) return;
    if (hudTimer!==null) clearTimeout(hudTimer);
    hudTimer=null; hudReady=true; drawHud(); drawContext();
    if (hud && contextTimer===null && typeof setInterval==='function' && typeof sampleLocal==='function') {
      contextTimer=setInterval(drawContext,100);
    }
  });
  function close() {
    const b=browser;
    browser=null; ready=false; creating=null; recommended=null;
    if (loadTimer!==null) clearTimeout(loadTimer);
    loadTimer=null;
    try { if (b) b.destroy(); } catch (_) { /* Browser may already be gone. */ }
    finally { focusMenu('characters',false); if (ownsCursor) mp.gui.cursor.show(false,false); ownsCursor=false; }
  }
  function failed() {
    close();
    mp.gui.chat.push('Regal: экран персонажей не загрузился. Переподключитесь к тестовому серверу.');
  }
  function deliverState(raw){
    const active=browser;
    if(!active||!ready)return;
    try{active.call(U+'state',raw);}
    catch(_){if(browser===active)failed();}
  }
  // The server also opens the modal on its own playerReady. This one-shot handshake covers reversed event order.
  let greeted=false;
  mp.events.add('playerReady',()=>{ if (!greeted) { greeted=true;mp.events.callRemote(P+'hello'); } });
  mp.events.add(P+'open',createdId=>{
    if (browser) return;
    recommended=typeof createdId==='string' && /^[1-9][0-9]{0,9}$/.test(createdId)?createdId:null;
    resetHud();
    try {
      focusMenu('characters',true);
      browser=mp.browsers.new('http://package/regal/characters/index.html');
      browser.inputEnabled=true; browser.mouseInputEnabled=true;
      if (!mp.gui.cursor.visible) { mp.gui.cursor.show(true,true); ownsCursor=true; }
      // A broken CEF page must not leave the player captured indefinitely.
      loadTimer=setTimeout(()=>{if (browser && !ready) failed();},15000);
    } catch (e) { failed(); }
  });
  mp.events.add('browserLoadingFailed',(which)=>{if (browser && which===browser) failed(); else if (hud && which===hud) resetHud();});
  mp.events.add(U+'ready',()=>{
    if (!browser || ready) return;
    clearTimeout(loadTimer); loadTimer=null;
    ready=true; mp.events.callRemote(P+'list');
  });
  ['list','create','select'].forEach((action)=>{
    mp.events.add(U+action,(...args)=>{
      if (!browser || !ready || !({list:[0],create:[3],select:[2,3]})[action].includes(args.length)) return;
      if (!args.every(v=>typeof v==='string' && v.length>0 && v.length<=64)) return;
      if(action==='create')creating=args[0];
      if(action==='list')creating=null;
      mp.events.callRemote(P+action,...args);
    });
  });
  mp.events.add(P+'state',(raw)=>{
    if (!browser || !ready || typeof raw!=='string' || raw.length>8192) return;
    let state;try {state=JSON.parse(raw);} catch(e){return;}
    if (!state || !['ready','error','selected','draft'].includes(state.status)) return;
    if (state.status==='selected') {close();drawHud();return;}
    if(state.status==='draft'){
      if(!creating || state.requestId!==creating || state.draftId!==creating || typeof styleController?.openCreation!=='function')return;
      close();
      styleController.openCreation(state);
      return;
    }
    if(state.requestId===creating)creating=null;
    if(state.status==='ready' && !state.requestId && recommended!==null){
      const id=recommended;recommended=null;
      if(Array.isArray(state.characters)&&state.characters.some(row=>row?.id===id))
        return deliverState(JSON.stringify({...state,recommendedCharacterId:id}));
    }
    deliverState(raw);
  });
}());
