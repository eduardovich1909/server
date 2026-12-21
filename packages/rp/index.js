'use strict';

const SPAWN = Object.freeze({ x: -1037.9, y: -2737.7, z: 20.2 });

mp.events.add('playerReady', (player) => {
  player.model = mp.joaat('mp_m_freemode_01');
  player.spawn(new mp.Vector3(SPAWN.x, SPAWN.y, SPAWN.z));
  player.outputChatBox('Добро пожаловать! Это тестовый сервер. Команды: /help');
});

mp.events.addCommand('help', (player) => {
  player.outputChatBox('/help — список команд тестового сервера.');
});
