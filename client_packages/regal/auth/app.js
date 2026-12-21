'use strict';
// This page only collects an intent. Only the server can authenticate the player.
(function () {
  const ui = 'regal:authUi:', api = window.mp;
  const $ = id => document.getElementById(id);
  const login = $('login'), password = $('password'), confirm = $('confirm');
  let mode = 'login', stage = 'connecting', timer = null;
  const errors = {
    INVALID: 'Не удалось войти или создать аккаунт. Проверьте данные.',
    RATE: 'Слишком много попыток. Попробуйте позже.',
    INPUT: 'Проверьте логин и пароль.',
    UNAVAILABLE: 'Сервис аккаунтов временно недоступен. Попробуйте позже.'
  };
  function say(message, error = false) {
    $('notice').textContent = message;
    $('notice').setAttribute('data-error', String(error));
  }
  function clearSecret() { password.value = ''; confirm.value = ''; }
  function resetFields() { for (const el of [login, password, confirm]) el.removeAttribute('aria-invalid'); }
  function refresh() {
    const reg = mode === 'register', locked = stage !== 'ready';
    $('loginMode').setAttribute('aria-pressed', String(!reg));
    $('registerMode').setAttribute('aria-pressed', String(reg));
    $('heading').textContent = reg ? 'Новый аккаунт' : 'С возвращением';
    $('lead').textContent = reg ? 'Создайте аккаунт, затем выберите персонажа.' : 'Войдите, чтобы выбрать персонажа.';
    password.placeholder = reg ? 'Минимум 12 символов' : 'Ваш пароль';
    $('hint').textContent = reg ? 'Логин: 3–24 латинские буквы, цифры или знак _. Пароль: от 12 до 128 символов.' : '';
    $('action').textContent = stage === 'pending' ? 'Проверяем…' : reg ? 'Создать аккаунт' : 'Войти';
    $('confirmRow').hidden = !reg;
    for (const el of [login, password, $('loginMode'), $('registerMode'), $('submit')]) el.disabled = locked;
    confirm.disabled = locked || !reg; confirm.required = reg;
    $('form').setAttribute('aria-busy', String(stage === 'pending'));
  }
  function choose(next) {
    if (stage !== 'ready' || next === mode) return;
    clearSecret(); resetFields(); mode = next; say(''); refresh(); login.focus();
  }
  $('loginMode').addEventListener('click', () => choose('login'));
  $('registerMode').addEventListener('click', () => choose('register'));
  function showError(field, msg) { field.setAttribute('aria-invalid', 'true'); say(msg, true); field.focus(); }
  $('form').addEventListener('submit', event => {
    event.preventDefault();
    if (stage !== 'ready') return;
    resetFields();
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(login.value)) {
      showError(login, 'Введите логин: 3–24 латинские буквы, цифры или знак _.'); return;
    }
    const value = password.value, size = Array.from(value).length;
    if (size < 12 || size > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
      showError(password, 'Введите пароль от 12 до 128 символов без управляющих знаков.'); return;
    }
    if (mode === 'register' && value !== confirm.value) { showError(confirm, 'Введённые пароли не совпадают.'); return; }
    clearSecret(); stage = 'pending'; refresh(); say('Ждём ответ сервера…');
    timer = setTimeout(() => {
      timer = null; stage = 'uncertain'; refresh();
      say('Сервер не ответил. Чтобы продолжить, переподключитесь к игре.', true);
    }, 20000);
    try { api.trigger(ui + 'submit', mode, login.value, value); }
    catch (_) { clearTimeout(timer); timer = null; stage = 'unavailable'; refresh(); say('Связь с игровым клиентом потеряна. Переподключитесь к игре.', true); }
  });
  function receive(raw) {
    if (typeof raw !== 'string' || raw.length > 256) return;
    let data; try { data = JSON.parse(raw); } catch (_) { return; }
    if (!data || !['ready','error'].includes(data.status)) return;
    if (data.status === 'ready') {
      if (stage !== 'connecting') return;
      stage = 'ready'; refresh(); say(''); login.focus(); return;
    }
    if (!['pending','uncertain'].includes(stage)) return;
    clearTimeout(timer); timer = null; stage = 'ready'; clearSecret(); refresh();
    say(Object.prototype.hasOwnProperty.call(errors, data.code) ? errors[data.code] : errors.INVALID, true); password.focus();
  }
  refresh();
  if (api && typeof api.trigger === 'function' && api.events && typeof api.events.add === 'function') {
    api.events.add(ui + 'state', receive); api.trigger(ui + 'ready');
  } else {
    stage = 'unavailable'; refresh(); say('Откройте экран в игровом клиенте Regal RP.', true);
  }
}());
