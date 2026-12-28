'use strict';

// HUD decoration is not part of the spawn transaction.
const hudPlayers = new Map();
let hudTimer = null;
let inventory, backpackLook;
function readVital(player, key) {
  try {
    const n = player[key];
    return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : undefined;
  } catch (_) { return undefined; }
}
function readOnline() {
  try {
    const n=mp.players.length;
    return Number.isSafeInteger(n)&&n>=0?n:undefined;
  } catch (_) { return undefined; }
}
function sampleHud(player, previous, online) {
  const health = readVital(player, 'health'), armour = readVital(player, 'armour');
  const thirst=previous.hydration?.value;
  if (previous.sent && health === previous.health && armour === previous.armour &&
      online === previous.online && thirst === previous.thirst) return;
  const snapshot = { v: 1, sessionId: previous.sessionId, name: previous.name, health, armour, online, thirst };
  try { player.call('regal:hud:identity', [JSON.stringify(snapshot)]); }
  catch (_) { return; } // A telemetry failure cannot unlock a second spawn.
  previous.sent = true; previous.health = health; previous.armour = armour; previous.online = online; previous.thirst=thirst;
}
function showIdentity(player, character, context) {
  if (!Number.isSafeInteger(player.id) || player.id < 0 || typeof player.call !== 'function') return;
  const state = { sessionId: player.id, sent: false };
  if (character && [character.firstName, character.lastName].every(n => typeof n === 'string' && n.length > 0 && n.length <= 24)) {
    state.name = character.firstName + ' ' + character.lastName;
  }
  if(thirstEnabled && inventory && character && context) {
    const {tracker,selectedScope}=require('./inventory/hydration-session');
    const current=selectedScope(mp,player,state.sessionId,p=>rawSelectedIdentity(p),context.owner,character.id,{deferInitialPool:true});
    state.hydration=tracker(inventory,rawSelectedContext,player,context.owner,character.id,Date.now,()=>{
      sampleHud(player,state,readOnline());
      try {player.call('regal:inventory:thirst',[state.hydration.value]);} catch (_) { /* Optional display. */ }
    },current);
    if(dehydrationProfile?.allows(context.owner,character.id)){
      const owner=context.owner,id=character.id;
      const damageScope=selectedScope(mp,player,state.sessionId,p=>rawSelectedIdentity(p),owner,id,{deferInitialPool:true});
      state.dehydration=require('./inventory/dehydration-session').createTracker({
        player,readHydration:()=>state.hydration.sample,
        isCurrent:()=>hudPlayers.get(player)===state&&damageScope()===true&&hudPlayers.get(player)===state,
        withEmptyThirst:(revision,active,apply)=>inventory.withEmptyThirst(owner,id,revision,active,apply),
        observeHydration:next=>state.hydration.observe(id,next)
      });
    }
  }
  hudPlayers.get(player)?.hydration?.close();
  hudPlayers.get(player)?.dehydration?.close();
  hudPlayers.set(player, state);
  sampleHud(player, state, readOnline());
  if (hudTimer === null && typeof setInterval === 'function') {
    hudTimer = setInterval(() => {
      const online = readOnline();
      for (const [current, previous] of hudPlayers) {
        sampleHud(current, previous, online);
        if(previous.hydration)void previous.hydration.pulse();
        if(previous.dehydration)void previous.dehydration.pulse();
      }
    }, 500);
  }
}
for(const event of ['playerDeath','playerSpawn'])mp.events.add(event,player=>{const s=hudPlayers.get(player);s?.hydration?.interrupt();s?.dehydration?.interrupt();});
mp.events.add('playerQuit', player => {
  hudPlayers.get(player)?.hydration?.close();
  hudPlayers.get(player)?.dehydration?.close();
  hudPlayers.delete(player);
  backpackLook?.drop(player);
  if (hudPlayers.size === 0 && hudTimer !== null) {
    clearInterval(hudTimer);
    hudTimer = null;
  }
});
let appearance, welcome, garageView, courierView, jobsView, warehouseView, serviceView, schoolView, constructionView, dealerView, trialJobsView, refuelView, fleecaView;
function spawn(player, character, context) {
  const SPAWN=require('./characters/spawns').position(context?.spawnPoint);
  backpackLook?.nativeReset(player);
  player.model=mp.joaat('mp_m_freemode_01');
  player.spawn(new mp.Vector3(SPAWN.x,SPAWN.y,SPAWN.z));
  try { player.outputChatBox('Добро пожаловать на тестовый сервер REGAL RP.'); }
  catch (_) { /* A chat failure must not undo spawn. */ }
  showIdentity(player, character,context);
  if(backpackLook && character)void backpackLook.refresh(player,character.id);
  // Character flow sets selectedContext immediately after spawn returns. Announce
  // only on the next microtask, otherwise every authenticated adapter rejects it.
  if(character && context)void Promise.resolve().then(async()=>{
    const current=selectedContext(player);
    if(!current||current.owner!==context.owner||current.characterId!==character.id)return;
    if(welcome)welcome.showPoint(player);
    if(garageView)garageView.showPoint(player);
    if(courierView)courierView.announce(player);
    if(jobsView)jobsView.announce(player);
    if(trialJobsView)trialJobsView.announce(player);
    if(warehouseView)warehouseView.announce(player);
    if(schoolView)schoolView.announce(player);
    if(constructionView)constructionView.announce(player);
    if(dealerView)dealerView.announce(player);
    if(refuelView)refuelView.announce(player);
    if(fleecaView)fleecaView.sample(player);
    if(appearance)await appearance.selected(player,character,context.owner);
    await jobsView?.refreshUniform?.(player);
    const fresh=selectedContext(player);
    if(fresh)testTools?.announce(player);
    if(fresh?.owner===context.owner&&fresh.characterId===character.id){
      await constructionView?.refreshUniform(player);
      await constructionView?.refreshMaterial(player);
    }
  }).catch(()=>console.error('[Regal] Не удалось применить состояние после выбора персонажа.'));
}
// Bootstrap-only mode never requires pg, touches storage, or opens a modal.
const legacyUrl=typeof process!=='undefined' && process.env.REGAL_TEST_DATABASE_URL;
const qaUrl=typeof process!=='undefined' && process.env.REGAL_QA_DATABASE_URL;
if(legacyUrl && qaUrl)throw new Error('Use exactly one Regal database profile.');
const testUrl=qaUrl || legacyUrl;
// The character menu offers a spawn choice without a separate launch setting.
const spawnFlag=typeof process!=='undefined'?process.env.REGAL_SPAWN_SELECTION:undefined;
const spawnSelection=spawnFlag===undefined || spawnFlag==='' || spawnFlag==='1';
const authFlag=typeof process!=='undefined' && process.env.REGAL_AUTH_ENABLED;
if(authFlag && authFlag!=='0' && authFlag!=='1') throw new Error('REGAL_AUTH_ENABLED must be 0 or 1.');
if(authFlag==='1' && !testUrl) throw new Error('REGAL_AUTH_ENABLED requires REGAL_TEST_DATABASE_URL.');

const accountsEnabled=Boolean(testUrl) && authFlag==='1';
const inventoryEnabled=accountsEnabled && process.env.REGAL_INVENTORY_ENABLED==='1';
const appearanceEnabled=accountsEnabled && process.env.REGAL_APPEARANCE_ENABLED==='1';
const backpackEnabled=inventoryEnabled && process.env.REGAL_BACKPACK_ENABLED==='1';
const backpackVisualFlag=backpackEnabled?process.env.REGAL_BACKPACK_VISUAL_ENABLED:undefined;
const backpackVisualEnabled=backpackEnabled && (backpackVisualFlag===undefined || backpackVisualFlag==='1');
// The separate QA runtime never inherits ordinary feature flags. Only a
// wrapper-identified, explicit profile may opt in to these existing systems.
let qaCash=null,qaPhone=null,qaGround=null,qaGroundPreview=null;
if(qaUrl)try{
  const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
  const qa=require('./qa/features');
  qaCash=qa.options(process.env,config,'cash');qaPhone=qa.options(process.env,config,'phone');qaGround=qa.options(process.env,config,'ground');qaGroundPreview=qa.options(process.env,config,'groundPreview');
}catch(_){ /* Unsupported QA remains disabled; ordinary settings do not substitute. */ }
const groundEnabled=inventoryEnabled && (qaUrl?Boolean(qaGround):process.env.REGAL_GROUND_ENABLED==='1');
// Preview is QA-only, never combines with the ground transfer adapter.
const groundPreviewEnabled=inventoryEnabled&&!groundEnabled&&Boolean(qaGroundPreview)&&
  typeof mp.players?.exists==='function'&&typeof mp.players?.at==='function';
const garageRequested=accountsEnabled && process.env.REGAL_GARAGE_ENABLED==='1';
const courierRequested=accountsEnabled && (qaUrl?process.env.REGAL_QA_COURIER_TRIAL_ENABLED==='1':process.env.REGAL_COURIER_ENABLED==='1');
const jobsRequested=accountsEnabled && process.env.REGAL_DELIVERY_OFFICE_ENABLED==='1';
const schoolRequested=accountsEnabled && process.env.REGAL_DRIVING_SCHOOL_ENABLED==='1';
const constructionRequested=accountsEnabled && process.env.REGAL_CONSTRUCTION_ENABLED==='1';
const thirstEnabled=inventoryEnabled && process.env.REGAL_THIRST_ENABLED==='1';
let dehydrationProfile=null;
if(thirstEnabled&&process.env.REGAL_THIRST_DAMAGE_ENABLED==='1')try{
  const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
  dehydrationProfile=require('./inventory/dehydration-session').options(process.env,config);
}catch(_){ /* No private profile, no native consequence. */ }
// The release manifest is authoritative even when an older launcher still requests the starter grant.
const welcomeEnabled=inventoryEnabled && process.env.REGAL_WELCOME_SUPPLY_ENABLED==='1' && require('./gameplay-flags.json').REGAL_WELCOME_SUPPLY_ENABLED===true;
const chatReplies=new WeakMap();
let selectedContext=()=>null,selectedIdentity=()=>null,rawSelectedContext=()=>null,rawSelectedIdentity=()=>null,testTools=null;
function reply(player,command,...lines) {
  if(typeof player.outputChatBox!=='function')return;
  let previous=chatReplies.get(player);
  if(!previous){previous=Object.create(null);chatReplies.set(player,previous);}
  const now=Date.now();
  if(previous[command]!==undefined && now-previous[command]<1000)return;
  previous[command]=now;
  try { for(const line of lines)player.outputChatBox(line); } catch (_) { /* Player disconnected. */ }
}
const selectFirst='Сначала выберите персонажа.';
function unavailable(command) {
  const title=command==='inv'?'Инвентарь':'Ателье';
  if(!testUrl)return title+': нужен режим персонажей.';
  if(!accountsEnabled)return title+': доступ только в режиме с входом по паролю.';
  return title+(command==='inv'?': не включён на этом сервере.':': не включено на этом сервере.');
}
if(testUrl) {
  let db;
  const getDb=()=>{
    if(!db) db=require('./characters/database').connect(testUrl,undefined,Boolean(qaUrl));
    return db;
  };
  const getStore=()=>getDb().store();
  if(appearanceEnabled) appearance=require('./appearance').install(mp,getStore,{
    onUnavailable:p=>reply(p,'appearance','Regal: сохранённая внешность временно недоступна. Переподключитесь.'),
    onApplied:(p,id,complete)=>{backpackLook?.reconcile(p,id);jobsView?.uniformBaseApplied?.(p,id,complete);constructionView?.uniformBaseApplied(p,id,complete);}
  });
  const {install}=require('./characters/session');
  if(authFlag==='1') {
    // Character commands only see an initialized session after server-side authentication.
    let auth,cashView;
    const flow=install(mp,getStore,spawn,Date.now,player=>auth.owner(player),{spawnSelection,creationEnabled:appearanceEnabled,backpackVisualEnabled,cashHudAvailable:p=>cashView===true&&(!qaUrl||qaCash?.allows(flow.selectedIdentity(p)?.owner)===true)});
    const accounts=require('./accounts/store').loader(getStore);
    auth=require('./accounts/session').installAuth(mp,accounts,player=>flow.ready(player));
    rawSelectedContext=flow.selectedContext;rawSelectedIdentity=flow.selectedIdentity;
    selectedContext=p=>testTools?.blocks(p)?null:flow.selectedContext(p);
    selectedIdentity=typeof flow.selectedIdentity==='function'?p=>testTools?.blocks(p)?null:flow.selectedIdentity(p):flow.selectedIdentity;
    if(!qaUrl&&process.env.REGAL_AUTH_ENABLED==='1')try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      if(config.port===22005&&typeof flow.selectedIdentity==='function'){
        const tools=require('./admin/test-tools'),profile=tools.options(process.env,config);
        if(profile)testTools=tools.install(mp,{profile,getStore,getIdentity:flow.selectedIdentity});
      }
    }catch(_){console.warn('[Regal] Инструменты тестового аккаунта не активированы.');}
    if(qaUrl?Boolean(qaCash):process.env.REGAL_CASH_HUD_ENABLED==='1')try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      cashView=require('./economy/cash-snapshot').install(mp,{env:process.env,config,getStore,getIdentity:selectedIdentity});
      if(!cashView)
        throw new Error('Cash snapshot profile not ready');
    }catch(_){console.warn('[Regal] Баланс HUD выключен: нужен закрытый профиль.');}
    if(qaUrl?Boolean(qaPhone):process.env.REGAL_PHONE_PREVIEW_ENABLED==='1'&&require('./gameplay-flags.json').REGAL_PHONE_PREVIEW_ENABLED===true)try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      require('./phone/preview-session').install(mp,{env:process.env,config,getStore,getIdentity:selectedIdentity});
    }catch(_){console.warn('[Regal] Телефон: чтение недоступно в текущем профиле.');}
    let sharedActivities,walkingConstruction;
    const walkingRequested=process.env.REGAL_WALKING_CONSTRUCTION_ENABLED==='1';
    if(walkingRequested)try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      const settings=require('./jobs/walking-construction-profile').options(process.env,config);
      if(!settings)throw new Error('Walking construction profile not configured');
      walkingConstruction={settings,coordinator:require('./vehicles/shared-activities').createCoordinator({getStore,getContext:selectedContext})};
    }catch(_){console.warn('[Regal] Пешая доставка и стройка выключены: нужен изолированный профиль и раздельные площадки.');}
    if(!walkingRequested&&jobsRequested&&schoolRequested&&process.env.REGAL_SHARED_ACTIVITIES_ENABLED==='1')try{
      const combined=require('./vehicles/shared-activities');
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      const settings=combined.options(process.env,config);
      if(!settings)throw new Error('Shared activity profile not configured');
      sharedActivities=combined.install(mp,{settings,getStore,getContext:selectedContext});
    }catch(_){console.warn('[Regal] Общая работа и автошкола выключены: нужны проверенные раздельные площадки и закрытый профиль.');}
    const customsStageRequested=process.env.REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED==='1';
    const mixedModalRequested=process.env.REGAL_PRIVATE_SHARED_MODAL_ENABLED==='1';
    let mixedModal=null,mixedModalConfig;
    if(mixedModalRequested&&!customsStageRequested)try{
      mixedModalConfig=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      mixedModal=require('./vehicles/private-modal-pilot').createPrivateModalPilot(mp,{env:process.env,config:mixedModalConfig,getIdentity:selectedIdentity});
      if(!mixedModal)throw Error('Private mixed modal profile not ready');
    }catch(_){console.warn('[Regal] Совмещённый профиль АЗС/Fleeca выключен: нужен закрытый согласованный профиль.');}
    if(customsStageRequested)try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      garageView=require('./vehicles/customs-stage-private-boot').install(mp,{env:process.env,config,getStore,getContext:selectedContext,getIdentity:selectedIdentity});
      if(!garageView)throw Error('Private Customs stage not ready');
    }catch(_){console.warn('[Regal] Карантин LS Customs выключен: нужен закрытый согласованный профиль.');}
    // An invalid explicit stage request must never fall back to ordinary live spawn.
    if(!customsStageRequested&&garageRequested&&(!walkingRequested||walkingConstruction)&&(!mixedModalRequested||mixedModal)) {
      try {
        const garage=require('./vehicles/session');
        const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
        const bay=walkingConstruction?.settings.garage||garage.options(process.env,config);
        if(!bay)throw new Error('Garage not configured');
        garageView=garage.install(mp,{bay,getStore,getContext:selectedContext,getIdentity:selectedIdentity,interactionAllowed:mixedModal?.garageAllowed});
      } catch(_) {
        console.warn('[Regal] Гараж отключён: нужна локальная тестовая конфигурация и настроенная площадка.');
      }
    }
    if(!customsStageRequested&&process.env.REGAL_PRIVATE_REFUEL_ENABLED==='1'&&(!mixedModalRequested||mixedModal))try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      refuelView=require('./vehicles/refuel-private-boot').install(mp,{env:process.env,config:mixedModalConfig||config,garage:garageView,getStore,getIdentity:selectedIdentity,shared:mixedModal,schedule:setInterval,cancel:clearInterval});
      if(!refuelView)throw Error('Private refuel not ready');
    }catch(_err){console.warn('[Regal] АЗС выключены: нужен согласованный отдельный тестовый профиль.');}
    if(!customsStageRequested&&process.env.REGAL_FLEECA_READ_ENABLED==='1'&&(!mixedModalRequested||mixedModal))try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      fleecaView=require('./economy/fleeca-private-boot').install(mp,{env:process.env,config:mixedModalConfig||config,getStore,getIdentity:selectedIdentity,shared:mixedModal,schedule:setInterval,cancel:clearInterval});
      if(!fleecaView)throw Error('Private Fleeca not ready');
    }catch(_err){console.warn('[Regal] Fleeca выключен: нужен согласованный отдельный тестовый профиль.');}
    if(mixedModalRequested&&mixedModal&&(!refuelView||!fleecaView||!garageView)){
      try{refuelView?.dispose();}catch(_){}try{fleecaView?.dispose();}catch(_){}mixedModal.dispose();refuelView=null;fleecaView=null;
      console.warn('[Regal] Совмещённый профиль остановлен: один из обязательных участников недоступен.');
    }
    if(courierRequested&&!walkingRequested) {
      try {
        const courier=require('./jobs/session');
        const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
        if(qaUrl){
          const profile=courier.qaOptions(process.env,config);
          if(!profile)throw new Error('QA courier not configured');
          courierView=courier.installQa(mp,{profile,getStore,getIdentity:selectedIdentity});
        }else{
          const route=courier.options(process.env,config);
          if(!route)throw new Error('Courier not configured');
          courierView=courier.install(mp,{route,getStore,getIdentity:selectedIdentity});
        }
      } catch(_) {
        console.warn('[Regal] Доставка отключена: нужна локальная тестовая конфигурация и настроенный маршрут.');
      }
    }
    if(jobsRequested&&(!walkingRequested||walkingConstruction)) {
      try {
        const directory=require('./jobs/directory');
        const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
        const office=walkingConstruction?.settings.office||directory.options(process.env,config);
        if(!office)throw new Error('Office not configured');
        const roadLayer=process.env.REGAL_DELIVERY_ROAD_LAYER_ENABLED==='1'&&process.env.REGAL_DELIVERY_EMBEDDED_MAP_ENABLED==='1'?require('./jobs/road-layer').options(process.env):null;
        jobsView=directory.install(mp,{office,thresholds:require('./jobs/progression').rankOptions(process.env),roadLayer,getStore,getContext:selectedContext,getIdentity:selectedIdentity,ordersAvailable:()=>!!warehouseView,embeddedMap:process.env.REGAL_DELIVERY_EMBEDDED_MAP_ENABLED==='1',getService:()=>serviceView,coordinator:walkingConstruction?.coordinator||sharedActivities?.coordinator,getSchools:p=>schoolView?.directory(p)||[],getConstruction:p=>constructionView?.directory(p)||null,
          uniformKit:process.env.REGAL_DELIVERY_UNIFORM_ENABLED==='1'?require('./jobs/uniform').options(process.env):null});
        if(inventoryEnabled&&process.env.REGAL_DELIVERY_ORDERS_ENABLED==='1'){
          try{
            const warehouse=require('./jobs/warehouse');
            const settings=walkingConstruction?.settings.warehouse||warehouse.options(process.env,config,office);
            if(!settings)throw new Error('Warehouse not configured');
            warehouseView=warehouse.install(mp,{warehouse:settings,roadLayer,getStore,getContext:selectedContext,getIdentity:selectedIdentity,getService:()=>serviceView});
            if(process.env.REGAL_DELIVERY_TRANSPORT_ENABLED==='1')try{
              const transport=require('./jobs/transport-session'),bays=sharedActivities?.settings.service||transport.options(process.env,config,office);
              if(!bays)throw new Error('Service transport not configured');
              serviceView=transport.install(mp,{settings:bays,thresholds:settings.thresholds,office,getStore,getContext:selectedContext,atOffice:jobsView.isNear,shared:sharedActivities});
            }catch(_){console.warn('[Regal] Служебный транспорт выключен: нужен закрытый профиль и проверенные площадки.');}
          }catch(_){console.warn('[Regal] Склад доставки выключен: нужен закрытый профиль и настроенные короткие маршруты.');}
        }
      } catch(_) { console.warn('[Regal] Офис доставки отключён: нужна локальная тестовая конфигурация и точка диспетчера.'); }
    }
    if(schoolRequested&&!walkingRequested) {
      try {
        const school=require('./driving-school/session');
        const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
        const settings=sharedActivities?.settings.school||school.options(process.env,config);
        if(sharedActivities&&!serviceView)throw new Error('Shared delivery not installed');
        if(!settings)throw new Error('School not configured');
        schoolView=school.install(mp,{settings,getStore,getContext:selectedContext,shared:sharedActivities,enableInstructor:process.env.REGAL_DRIVING_SCHOOL_NPC_ENABLED==='1',registerDirectory:!jobsView});
      } catch(_) { console.warn('[Regal] Автошкола выключена: нужен отдельный закрытый профиль и маршруты A/B.'); }
    }
    if(constructionRequested&&(!walkingRequested||walkingConstruction))try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      const profile=require('./jobs/construction-profile');
      const settings=walkingConstruction?.settings.construction||profile.options(process.env,config,sharedActivities?.settings||null);
      // A partially installed mixed profile cannot supply an exclusive work lease.
      if(!settings||walkingConstruction&&(!jobsView||!warehouseView||garageRequested&&!garageView)||sharedActivities&&(!jobsView||!warehouseView||!serviceView||!schoolView))throw new Error('Construction profile not ready');
      const coordinator=walkingConstruction?.coordinator||sharedActivities?.coordinator||require('./vehicles/shared-activities').createCoordinator({getStore,getContext:selectedContext});
      constructionView=require('./jobs/construction-session').install(mp,{settings,getStore,getContext:selectedContext,getIdentity:selectedIdentity,coordinator});
      if(!jobsView)require('./jobs/directory').installListing(mp,{getContext:selectedContext,getJobs:p=>{const job=constructionView.directory(p);return job?[job]:[];}});
    }catch(_){console.warn('[Regal] Строитель выключен: нужен закрытый профиль и раздельные рабочие точки.');}
    if(courierView&&!jobsView&&!schoolView&&!constructionView)trialJobsView=require('./jobs/directory').installTrialListing(mp,{courier:courierView,getContext:selectedContext,embeddedMap:!qaUrl&&process.env.REGAL_DELIVERY_EMBEDDED_MAP_ENABLED==='1'});
    // Closed explicit test profile only. Configuration reservation is not
    // sufficient when an enabled neighbouring adapter failed during boot.
    if(!walkingRequested&&process.env.REGAL_DEALER_ENABLED==='1')try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      const requested=[[garageRequested,garageView],[courierRequested,courierView],[jobsRequested,jobsView],
        [process.env.REGAL_DELIVERY_ORDERS_ENABLED==='1',warehouseView],[process.env.REGAL_DELIVERY_TRANSPORT_ENABLED==='1',serviceView],
        [schoolRequested,schoolView],[constructionRequested,constructionView],[process.env.REGAL_SHARED_ACTIVITIES_ENABLED==='1',sharedActivities]];
      if(requested.some(([on,adapter])=>on&&!adapter))throw new Error('Neighbour profile not installed');
      dealerView=require('./vehicles/dealer-adapter').install(mp,{env:process.env,config,getStore,getContext:selectedContext});
      if(!dealerView)throw new Error('Dealer profile not ready');
    }catch(_){console.warn('[Regal] Автосалон выключен: нужен закрытый профиль и совместимые проверенные точки.');}
    if(qaUrl && process.env.REGAL_QA_DIAGNOSTICS_ENABLED==='1') {
      const qa=require('./qa/diagnostics');
      let config;
      try {config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));} catch (_) {}
      const profile=qa.options(process.env,config);
      if(profile) {
        const reports=qa.createReports();
        qa.install(mp,{...profile,getContext:selectedContext,reports});
        qa.marker(reports,qa.createMarkerStatus(mp,profile));
      }
    }
    if(inventoryEnabled) {
      const inventoryOptions={getStore,getContext:selectedContext};
      inventory=require('./inventory').install(mp,{...inventoryOptions,allowMove:process.env.REGAL_INVENTORY_MOVE_ENABLED==='1',
        allowDrink:thirstEnabled,allowDamage:!!dehydrationProfile,allowBackpack:backpackEnabled,allowGround:groundEnabled,allowGroundPreview:groundPreviewEnabled,canGroundPreview:(p,c)=>qaGroundPreview?.allows(c?.owner)===true,getIdentity:selectedIdentity,canGround:(p,c)=>!qaUrl||qaGround?.allows(c?.owner)===true,
        onBackpack:(p,id,next)=>backpackLook?.observe(p,id,next),
        onThirst:(p,id,next)=>{
          const hydration=hudPlayers.get(p)?.hydration;
          if(hydration){hydration.observe(id,next);return hydration.value;}
        },
        onNotSelected:p=>reply(p,'inv',selectFirst)});
      if(backpackVisualEnabled) {
        backpackLook=require('./inventory/backpack-visual').createBackpackVisual({
          getContext:selectedContext,read:(owner,id)=>inventory.readBackpack(owner,id),modelHash:mp.joaat('mp_m_freemode_01'),mode:'prop',
          diagnostic:status=>console.warn('[Regal backpack visual]',JSON.stringify(status)),
          publish:(p,id,show,reason)=>flow.publishBackpackVisual(p,id,show,reason)
        });
        mp.events.add('playerSpawn',p=>{
          const c=selectedContext(p);
          if(c)void backpackLook.refresh(p,c.characterId);
        });
      }
      if(welcomeEnabled) welcome=require('./inventory/welcome').install(mp,inventoryOptions);
    }
    if(legacyUrl&&!qaUrl&&process.env.REGAL_MONITOR_ENABLED==='1')try{
      const config=JSON.parse(require('fs').readFileSync(require('path').resolve('conf.json'),'utf8').replace(/^\uFEFF/,''));
      const monitor=require('./monitoring/status'),profile=monitor.options(process.env,config);
      if(profile){
        // Explicit supervised Linux mode only: guarded monitor already rechecks
        // current native count synchronously; signal this exact process, never an arbitrary PID.
        const managed=process.env.REGAL_MONITOR_STOP_ENABLED==='1'&&process.env.REGAL_PULSE_MANAGED_RUNTIME==='1'&&process.platform==='linux'&&Number.isSafeInteger(process.pid)&&process.pid>1&&typeof process.kill==='function';
        const requestStop=managed?proof=>proof?.sha===process.env.REGAL_MONITOR_BUILD_SHA&&proof?.bootId===process.env.REGAL_MONITOR_BOOT_ID&&['update','rollback'].includes(proof.reason)&&process.kill(process.pid,'SIGTERM')===true:undefined;
        monitor.startMonitoring(mp,profile,{readDbHealth:()=>getDb().health(),requestStop});
      }
    }catch(_){console.warn('[Regal] Закрытый мониторинг недоступен.');}
    mp.events.add('playerReady',auth.ready);
  } else {
    const flow=install(mp,getStore,spawn,Date.now,undefined,{spawnSelection});
    mp.events.add('playerReady',flow.ready);
  }
} else {
  mp.events.add('playerReady',spawn);
}
if(!inventoryEnabled){
  const invUnavailable=p=>reply(p,'inv',unavailable('inv'));
  mp.events.add('regal:inventory:requestOpen',(p,...args)=>{if(!args.length)invUnavailable(p);});
}
