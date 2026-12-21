'use strict';
const SPAWN=Object.freeze({x:-1037.9,y:-2737.7,z:20.2});
function spawn(player) {
  player.model=mp.joaat('mp_m_freemode_01');
  player.spawn(new mp.Vector3(SPAWN.x,SPAWN.y,SPAWN.z));
  player.outputChatBox('Добро пожаловать! Это тестовый сервер. Команды: /help');
}
// Bootstrap-only mode never requires pg, touches storage, or opens CEF.
const testUrl=typeof process!=='undefined' && process.env.REGAL_TEST_DATABASE_URL;
if(testUrl) {
  let db;
  const getStore=()=>{
    if(!db) db=require('./characters/database').connect(testUrl);
    return db.store();
  };
  const flow=require('./characters/session').install(mp,getStore,spawn);
  mp.events.add('playerReady',flow.ready);
} else {
  mp.events.add('playerReady',spawn);
}
mp.events.addCommand('help',player=>player.outputChatBox('/help — список команд тестового сервера.'));
