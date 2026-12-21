'use strict';

// HUD decoration is not part of the spawn transaction.
const hudPlayers = new Map();
let hudTimer = null;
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
  if (previous.sent && health === previous.health && armour === previous.armour && online === previous.online) return;
  const snapshot = { v: 1, sessionId: previous.sessionId, name: previous.name, health, armour, online };
  try { player.call('regal:hud:identity', [JSON.stringify(snapshot)]); }
  catch (_) { return; } // A telemetry failure cannot unlock a second spawn.
  previous.sent = true; previous.health = health; previous.armour = armour; previous.online = online;
}
function showIdentity(player, character) {
  if (!Number.isSafeInteger(player.id) || player.id < 0 || typeof player.call !== 'function') return;
  const state = { sessionId: player.id, sent: false };
  if (character && [character.firstName, character.lastName].every(n => typeof n === 'string' && n.length > 0 && n.length <= 24)) {
    state.name = character.firstName + ' ' + character.lastName;
  }
  hudPlayers.set(player, state);
  sampleHud(player, state, readOnline());
  if (hudTimer === null && typeof setInterval === 'function') {
    hudTimer = setInterval(() => {
      const online = readOnline();
      for (const [current, previous] of hudPlayers) sampleHud(current, previous, online);
    }, 500);
  }
}
mp.events.add('playerQuit', player => {
  hudPlayers.delete(player);
  if (hudPlayers.size === 0 && hudTimer !== null) {
    clearInterval(hudTimer);
    hudTimer = null;
  }
});
let appearance, welcome;
function spawn(player, character, context) {
  const SPAWN=require('./characters/spawns').position(context?.spawnPoint);
  player.model=mp.joaat('mp_m_freemode_01');
  player.spawn(new mp.Vector3(SPAWN.x,SPAWN.y,SPAWN.z));
  try { player.outputChatBox('Добро пожаловать! Это тестовый сервер. Команды: /help'); }
  catch (_) { /* A chat failure must not undo spawn. */ }
  showIdentity(player, character);
  if(welcome && character)welcome.showPoint(player);
  if(appearance && character && context) void appearance.selected(player,character,context.owner)
    .catch(()=>console.error('[Regal] Не удалось загрузить сохранённую внешность.'));
}
// Bootstrap-only mode never requires pg, touches storage, or opens a modal.
const testUrl=typeof process!=='undefined' && process.env.REGAL_TEST_DATABASE_URL;
// The character menu offers a spawn choice without a separate launch setting.
const spawnFlag=typeof process!=='undefined'?process.env.REGAL_SPAWN_SELECTION:undefined;
const spawnSelection=spawnFlag===undefined || spawnFlag==='' || spawnFlag==='1';
const authFlag=typeof process!=='undefined' && process.env.REGAL_AUTH_ENABLED;
if(authFlag && authFlag!=='0' && authFlag!=='1') throw new Error('REGAL_AUTH_ENABLED must be 0 or 1.');
if(authFlag==='1' && !testUrl) throw new Error('REGAL_AUTH_ENABLED requires REGAL_TEST_DATABASE_URL.');
if(testUrl) {
  let db;
  const getStore=()=>{
    if(!db) db=require('./characters/database').connect(testUrl);
    return db.store();
  };
  if(process.env.REGAL_APPEARANCE_ENABLED==='1' && authFlag==='1') appearance=require('./appearance').install(mp,getStore);
  const {install}=require('./characters/session');
  if(authFlag==='1') {
    // Character commands only see an initialized session after server-side authentication.
    let auth;
    const flow=install(mp,getStore,spawn,Date.now,player=>auth.owner(player),{spawnSelection});
    const accounts=require('./accounts/store').loader(getStore);
    auth=require('./accounts/session').installAuth(mp,accounts,player=>flow.ready(player));
    if(process.env.REGAL_INVENTORY_ENABLED==='1') {
      const inventoryOptions={getStore,getContext:player=>flow.selectedContext(player)};
      require('./inventory').install(mp,{...inventoryOptions,allowMove:process.env.REGAL_INVENTORY_MOVE_ENABLED==='1'});
      if(process.env.REGAL_WELCOME_SUPPLY_ENABLED==='1') welcome=require('./inventory/welcome').install(mp,inventoryOptions);
    }
    mp.events.add('playerReady',auth.ready);
  } else {
    const flow=install(mp,getStore,spawn,Date.now,undefined,{spawnSelection});
    mp.events.add('playerReady',flow.ready);
  }
} else {
  mp.events.add('playerReady',spawn);
}
mp.events.addCommand('help',player=>player.outputChatBox('/help — список команд тестового сервера.'));
