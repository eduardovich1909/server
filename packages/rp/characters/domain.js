'use strict';

class RuleError extends Error {}
function ownerId(player) {
  // Read only from the server-side RAGE:MP Player. Not a public-server login.
  if (!player || typeof player.rgscId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(player.rgscId))
    throw new RuleError('Не удалось определить тестовый аккаунт. Переподключитесь.');
  return player.rgscId;
}
function personName(value) {
  if (typeof value !== 'string' || value.length > 48) throw new RuleError('Проверьте имя и фамилию.');
  const s = value.trim().normalize('NFC');
  if (s.length < 2 || s.length > 24 || !/^(?:[A-Za-z]+(?:-[A-Za-z]+)?|[А-Яа-яЁё]+(?:-[А-Яа-яЁё]+)?)$/.test(s))
    throw new RuleError('Для каждого имени: 2–24 символа, один алфавит и не более одного дефиса.');
  return s;
}
function requestId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(value))
    throw new RuleError('Обновите список и повторите действие.');
  return value;
}
function characterId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value) || Number(value) > 2147483647)
    throw new RuleError('Неверный номер персонажа.');
  return value;
}
function testConfig(value, config) {
  const err = () => new Error('Для персонажей нужен закрытый локальный сервер и БД regal_test на 127.0.0.1.');
  if (!config || config.bind !== '127.0.0.1' || config.announce !== false) throw err();
  let u; try { u = new URL(value); } catch (_) { throw err(); }
  if (!['postgres:', 'postgresql:'].includes(u.protocol) || u.hostname !== '127.0.0.1' ||
      u.pathname !== '/regal_test' || u.search || u.hash || !u.username) throw err();
  const port = u.port ? Number(u.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw err();
  return { host:'127.0.0.1', port, database:'regal_test', user:decodeURIComponent(u.username),
    password:decodeURIComponent(u.password), max:4, connectionTimeoutMillis:3000,
    statement_timeout:5000, idleTimeoutMillis:15000, application_name:'regal_characters_test' };
}
module.exports = { RuleError, ownerId, personName, requestId, characterId, testConfig };
